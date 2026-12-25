"""Root-only product snapshots using the existing encrypted off-instance transport.

No restore, live SQL mutation, account change or application restart. The transport
expires old Farmer and Security archives; AI and Robot archives are never deleted.
The files people upload are copied one by one instead; see file_snapshots.py.
"""

import argparse
import base64
import datetime
import fcntl
import hashlib
import json
import os
import re
import select
import signal
import ssl
import subprocess
import time
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

import backup
import database_target
import file_snapshots

STATE = Path("/var/lib/onesa/operations")
CONFIG = Path("/etc/onesa/database-backups.json")
TARGETS = {
    "ai": Path("/etc/onesa/backends/ai-production.env"),
    "robot": Path("/etc/onesa/backends/robot-production.env"),
}
# PostgreSQL containers without TLS. Each is read over its own local socket, so no
# database credential is read, copied or placed on a command line.
CONTAINERS = {
    "farmer": {
        "container": "smart-farmer-onesa-db-1",
        "project": "smart-farmer-onesa",
        "service": "db",
        "volume": "smart-farmer-onesa_farmer_postgres",
        "user": "smart_farmer",
        "database": "smart_farmer",
    },
    "security": {
        "container": "onesa-security-db",
        "project": "onesa-security-production",
        "service": "db",
        "volume": "onesa-security-production_pgdata",
        "user": "postgres",
        "database": "onesa_security",
    },
}
PRODUCTS = (*TARGETS, *CONTAINERS, *file_snapshots.SOURCES)
POSTGRES_DATA = "/var/lib/postgresql/data"
# A stuck reader must never hold a production lock or transaction open.
READ_ONLY = (
    "-c default_transaction_read_only=on -c lock_timeout=5000 "
    "-c statement_timeout=90000 -c idle_in_transaction_session_timeout=120000"
)
MAX = 64 * 1024 * 1024
MAX_TABLES = 500
TABLES = ("robot_simulation_tasks_v1", "robot_simulation_lease_v1")
ROBOT_CONTAINER = "onesa-robot-oracle-api-production-1"
ROBOT_VOLUME = "onesa-robot-oracle-api_production_storage"
ROBOT_STORAGE = "/app/storage"
ROBOT_SQLITE = ROBOT_STORAGE + "/robot.sqlite3"
ROBOT_SQL = """SELECT
 (SELECT count(*) FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%') AS schema_count,
 (SELECT sql FROM sqlite_schema WHERE type='table' AND name='robot_simulation_tasks_v1') AS tasks_schema,
 (SELECT json_group_array(json_object('id',id,'owner',owner,'proposal',proposal,'state',state,'reason',reason,'created',created,'position',position)) FROM (SELECT * FROM robot_simulation_tasks_v1 ORDER BY id)) AS tasks_rows,
 (SELECT sql FROM sqlite_schema WHERE type='table' AND name='robot_simulation_lease_v1') AS lease_schema,
 (SELECT json_group_array(json_object('id',id,'owner',owner,'expires',expires)) FROM (SELECT * FROM robot_simulation_lease_v1 ORDER BY id)) AS lease_rows"""


def private_json(path):
    info = path.lstat()
    if (
        not path.is_file()
        or path.is_symlink()
        or info.st_uid != 0
        or info.st_mode & 0o077
    ):
        raise ValueError("Private root-owned configuration required")
    return json.loads(path.read_text())


def settings_for(product, config):
    if product not in TARGETS or config.get("schema") != 1:
        raise ValueError("Unsupported snapshot profile")
    profile = config["products"][product]
    path = TARGETS[product]
    info = path.lstat()
    if (
        path.is_symlink()
        or not path.is_file()
        or info.st_uid != 0
        or info.st_mode & 0o077
    ):
        raise ValueError("Private runtime configuration required")
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != profile["runtime_sha256"]:
        raise ValueError("Runtime configuration changed; review binding before backup")
    values = dict(
        line.split("=", 1) for line in raw.decode().splitlines() if "=" in line
    )
    environment_key = (
        "ONESA_ENVIRONMENT" if product == "ai" else "ROBOT_DEPLOYMENT_ENVIRONMENT"
    )
    if values.get(environment_key) != "production":
        raise ValueError("Production binding mismatch")
    if product == "robot" and values.get("ROBOT_STORAGE_MODE") == "persistent":
        if (
            values.get("ROBOT_DATABASE_PATH") != ROBOT_SQLITE
            or values.get("ROBOT_ACTUATION_ENABLED") != "false"
            or values.get("ROBOT_TURSO_DATABASE_URL")
            or values.get("ROBOT_TURSO_AUTH_TOKEN")
        ):
            raise ValueError("Invalid local Robot runtime configuration")
        container_id, target_sha256 = robot_sqlite_binding()
        if target_sha256 != profile["target_sha256"]:
            raise ValueError("Database target mismatch")
        return values, container_id
    uri = urllib.parse.urlsplit(
        values["ONESA_DATABASE_URL" if product == "ai" else "ROBOT_TURSO_DATABASE_URL"]
    )
    identity = f"{uri.scheme}|{uri.hostname}|{uri.port or (5432 if product == 'ai' else 443)}|{uri.username or ''}|{uri.path}"
    if hashlib.sha256(identity.encode()).hexdigest() != profile["target_sha256"]:
        raise ValueError("Database target mismatch")
    return values, uri


def robot_sqlite_binding():
    container = database_target.inspect("container", ROBOT_CONTAINER)
    volume = database_target.inspect("volume", ROBOT_VOLUME)
    labels = container["Config"].get("Labels") or {}
    mounts = [m for m in container["Mounts"] if m["Destination"] == ROBOT_STORAGE]
    if (
        not database_target.pin(container["Id"])
        or container["Name"] != "/" + ROBOT_CONTAINER
        or container["Config"]["User"] != "onesa"
        or labels.get("com.docker.compose.project") != "onesa-robot-oracle-api"
        or labels.get("com.docker.compose.service") != "production"
        or not container["State"]["Running"]
        or len(mounts) != 1
    ):
        raise ValueError("Robot production container binding changed")
    mount = mounts[0]
    if (
        mount["Type"] != "volume"
        or mount["Name"] != ROBOT_VOLUME
        or mount["Source"] != volume["Mountpoint"]
        or not mount["RW"]
        or volume["Name"] != ROBOT_VOLUME
        or volume["Driver"] != "local"
        or volume["Scope"] != "local"
        or volume.get("Options")
        or not Path(volume["Mountpoint"]).is_absolute()
    ):
        raise ValueError("Robot production volume binding changed")
    target = {
        "type": "robot-local-sqlite-v1",
        "volume": database_target.volume_identity(volume),
        "path": ROBOT_SQLITE,
    }
    return container["Id"], database_target.digest(target)


def robot_local_snapshot(container_id):
    reader = Path(__file__).with_name("robot_sqlite_snapshot.py")
    result = subprocess.run(
        [*database_target.DOCKER, "exec", "-i", container_id, "python", "-", ROBOT_SQLITE],
        input=reader.read_bytes(), capture_output=True, timeout=30, check=False,
        env=database_target.PROCESS_ENV,
    )
    if result.returncode or not 0 < len(result.stdout) <= MAX:
        raise ValueError("Local Robot snapshot failed")
    data = json.loads(result.stdout)
    if data.get("format") != "onesa-robot-local-snapshot-v1" or len(data.get("tables", [])) != 1:
        raise ValueError("Invalid local Robot snapshot")
    table = data["tables"][0]
    rows = json.loads(table["rows_json"])
    if table["name"] != "tasks" or not isinstance(rows, list) or len(rows) > 10000:
        raise ValueError("Invalid local Robot task snapshot")
    return result.stdout, [{
        "table": table["name"],
        "count": len(rows),
        "sha256": hashlib.sha256(table["rows_json"].encode()).hexdigest(),
    }]


def remaining(deadline, maximum):
    value = min(maximum, deadline - time.monotonic())
    if value <= 0:
        raise ValueError("Snapshot observation deadline")
    return value


def checked(command, timeout, env):
    result = subprocess.run(command, capture_output=True, timeout=timeout, check=False, env=env)
    if result.returncode:
        raise ValueError("Snapshot command failed")
    return result.stdout


def consistent_dump(docker, target, login, env, deadline):
    """Dump and count every public table inside one exported read-only snapshot.

    `target` ends with the container to enter; options for `docker exec` precede it.
    """
    pipe = None
    try:
        pipe = subprocess.Popen(
            [*docker, "exec", "-i", *target, "psql", *login, "-XqAt", "-v", "ON_ERROR_STOP=1"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=0,
            env=env,
        )
        buffered = bytearray()

        def line():
            while b"\n" not in buffered:
                if not select.select([pipe.stdout], [], [], remaining(deadline, 30))[0]:
                    raise ValueError("Snapshot read deadline")
                chunk = os.read(pipe.stdout.fileno(), 65536)
                if not chunk or len(buffered) + len(chunk) > MAX:
                    raise ValueError("Snapshot read bound")
                buffered.extend(chunk)
            index = buffered.index(b"\n")
            value = bytes(buffered[:index])
            del buffered[: index + 1]
            if not value:
                raise ValueError("Empty snapshot response")
            return value.decode().strip()

        pipe.stdin.write(
            b"BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n"
        )
        pipe.stdin.flush()
        snapshot = line()
        if not re.fullmatch("[A-Fa-f0-9-]{3,100}", snapshot):
            raise ValueError("Invalid snapshot identity")
        sql = "SELECT format('SELECT json_build_object(''table'',%L,''count'',count(*),''sha256'',encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,E''\\n'' ORDER BY to_jsonb(t)::text),''''),''UTF8'')),''hex'')) FROM public.%I t;',tablename,tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename\n\\gexec\nSELECT 'END';\n"
        pipe.stdin.write(sql.encode())
        pipe.stdin.flush()
        manifest = []
        while True:
            value = line()
            if value == "END":
                break
            manifest.append(json.loads(value))
            if len(manifest) > MAX_TABLES:
                raise ValueError("Table bound exceeded")
        dump = checked(
            [
                *docker,
                "exec",
                *target,
                "pg_dump",
                *login,
                "-Fc",
                "--no-owner",
                "--no-acl",
                "--snapshot=" + snapshot,
            ],
            remaining(deadline, 90),
            env,
        )
        if not dump.startswith(b"PGDMP") or len(dump) > MAX:
            raise ValueError("Invalid bounded PostgreSQL snapshot")
        pipe.stdin.write(b"ROLLBACK;\n")
        pipe.stdin.close()
        pipe.wait(timeout=15)
        if pipe.returncode:
            raise ValueError("Snapshot transaction failed")
        return dump, manifest
    finally:
        if pipe and pipe.poll() is None:
            pipe.kill()
            pipe.wait(timeout=15)


def volume_binding(source, destination):
    """Confirm the expected container still serves the expected named volume."""
    container = database_target.inspect("container", source["container"])
    volume = database_target.inspect("volume", source["volume"])
    labels = container["Config"].get("Labels") or {}
    mounts = [m for m in container["Mounts"] if m["Destination"] == destination]
    if (
        not database_target.pin(container["Id"])
        or container["Name"] != "/" + source["container"]
        or labels.get("com.docker.compose.project") != source["project"]
        or labels.get("com.docker.compose.service") != source["service"]
        or not container["State"]["Running"]
        or len(mounts) != 1
    ):
        raise ValueError("Product container binding changed")
    mount = mounts[0]
    if (
        mount["Type"] != "volume"
        or mount["Name"] != source["volume"]
        or mount["Source"] != volume["Mountpoint"]
        or volume["Name"] != source["volume"]
        or volume["Driver"] != "local"
        or volume["Scope"] != "local"
        or volume.get("Options")
    ):
        raise ValueError("Product volume binding changed")
    return container, volume


def container_binding(product):
    source = CONTAINERS[product]
    container, volume = volume_binding(source, POSTGRES_DATA)
    return container["Id"], database_target.digest({
        "type": "container-postgresql-v1",
        "volume": database_target.volume_identity(volume),
        "user": source["user"],
        "database": source["database"],
    })


def container_target(product, config):
    if config.get("schema") != 1:
        raise ValueError("Unsupported snapshot profile")
    container_id, target_sha256 = container_binding(product)
    if target_sha256 != config["products"][product]["target_sha256"]:
        raise ValueError("Database target mismatch")
    return container_id


def files_binding(product):
    """The folder holding the uploaded files, and the digest that enrolls it."""
    source = file_snapshots.SOURCES[product]
    container, volume = volume_binding(source, source["destination"])
    environment = dict(
        entry.split("=", 1) for entry in container["Config"].get("Env") or [] if "=" in entry)
    if (
        environment.get("MEDIA_ROOT") != source["destination"]
        or environment.get("MEDIA_PROVIDER", "file") != "file"
    ):
        raise ValueError("Uploaded files moved to another store")
    return Path(volume["Mountpoint"]), database_target.digest({
        "type": "container-files-v1",
        "volume": database_target.volume_identity(volume),
        "destination": source["destination"],
    })


def files_target(product, config):
    database = container_target(file_snapshots.SOURCES[product]["database"], config)
    root, target_sha256 = files_binding(product)
    if target_sha256 != config["products"][product]["target_sha256"]:
        raise ValueError("Uploaded files target mismatch")
    return database, root


def container_query(product, container_id, sql):
    source = CONTAINERS[product]
    return checked(
        [
            *database_target.DOCKER, "exec", "-e", "PGOPTIONS=" + READ_ONLY, container_id,
            "psql", "-U", source["user"], "-d", source["database"],
            "-XqAt", "-v", "ON_ERROR_STOP=1", "-c", sql,
        ],
        60,
        database_target.PROCESS_ENV,
    ).decode()


def container_snapshot(product, container_id):
    source = CONTAINERS[product]
    return consistent_dump(
        database_target.DOCKER,
        ["-e", "PGOPTIONS=" + READ_ONLY, container_id],
        ["-U", source["user"], "-d", source["database"]],
        database_target.PROCESS_ENV,
        time.monotonic() + 120,
    )


def private_postgres_binding(profile):
    if not isinstance(profile, dict) or set(profile) != {"network_id", "ca_path", "ca_sha256"}:
        raise ValueError("Invalid private PostgreSQL binding")
    network_id = profile["network_id"]
    if not database_target.pin(network_id) or not database_target.pin(profile["ca_sha256"]):
        raise ValueError("Invalid private PostgreSQL identity")
    ca_path = profile["ca_path"]
    if (
        not isinstance(ca_path, str)
        or not Path(ca_path).is_relative_to("/etc/onesa")
        or any(character in ca_path for character in "\r\n\x00,:")
    ):
        raise ValueError("Invalid private PostgreSQL CA path")
    ca = database_target.private_bytes(ca_path, limit=16384)
    if hashlib.sha256(ca).hexdigest() != profile["ca_sha256"]:
        raise ValueError("Private PostgreSQL CA changed")
    try:
        ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT).load_verify_locations(cadata=ca.decode("ascii"))
    except (ValueError, ssl.SSLError):
        raise ValueError("Invalid private PostgreSQL CA") from None
    network = database_target.inspect("network", network_id)
    if network.get("Id") != network_id or network.get("Driver") != "bridge" or network.get("Scope") != "local":
        raise ValueError("Private PostgreSQL network changed")
    return {"network_id": network_id, "ca": ca}


def pg_snapshot(uri, *, binding=None):
    database = uri.path.removeprefix("/")
    if binding is None and uri.path != "/neondb":
        raise ValueError("Unsupported PostgreSQL target")
    if (
        uri.scheme not in ("postgresql", "postgresql+psycopg")
        or not uri.hostname
        or not uri.username
        or uri.password is None
        or not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]{0,62}", database)
        or uri.fragment
    ):
        raise ValueError("Invalid PostgreSQL target")
    if binding and urllib.parse.parse_qs(uri.query).get("sslmode") != ["verify-full"]:
        raise ValueError("Private PostgreSQL requires verify-full TLS")
    uid = uuid.uuid4().hex
    service = STATE / ("snapshot-pg-" + uid + ".conf")
    certificate = service.with_suffix(".crt") if binding else None
    docker = database_target.DOCKER if binding else ["docker"]
    process_env = database_target.PROCESS_ENV if binding else None
    fields = {
        "host": uri.hostname,
        "port": str(uri.port or 5432),
        "user": urllib.parse.unquote(uri.username),
        "password": urllib.parse.unquote(uri.password),
        "dbname": database,
        "sslmode": "verify-full",
        "sslrootcert": "/secrets/database-ca.crt" if binding else "/etc/ssl/certs/ca-certificates.crt",
        "channel_binding": "require",
        "options": "-c default_transaction_read_only=on",
    }
    if any(any(c in value for c in "\r\n\x00") for value in fields.values()):
        raise ValueError("Invalid connection configuration")
    with os.fdopen(
        os.open(service, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600),
        "w",
    ) as stream:
        stream.write(
            "[snapshot]\n" + "\n".join(k + "=" + v for k, v in fields.items()) + "\n"
        )
    client = "onesa-ai-snapshot-" + uid
    deadline = time.monotonic() + 120

    try:
        network_arguments = []
        if binding:
            with os.fdopen(
                os.open(certificate, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600),
                "wb",
            ) as stream:
                stream.write(binding["ca"])
            network_arguments = [
                "--network", binding["network_id"],
                "-v", str(certificate) + ":/secrets/database-ca.crt:ro",
            ]
        checked(
            [
                *docker,
                "run",
                "-d",
                "--rm",
                "--pull=never",
                "--name",
                client,
                "--memory",
                "256m",
                "--cpus",
                "0.1",
                "--cap-drop",
                "ALL",
                "--security-opt",
                "no-new-privileges",
                *network_arguments,
                "-v",
                str(service) + ":/secrets/pg.conf:ro",
                "-e",
                "PGSERVICEFILE=/secrets/pg.conf",
                "-e",
                "PGSERVICE=snapshot",
                "--entrypoint",
                "sleep",
                backup.PG,
                "180",
            ],
            remaining(deadline, 15),
            process_env,
        )
        return consistent_dump(docker, [client], [], process_env, deadline)
    finally:
        try:
            subprocess.run(
                [*docker, "rm", "-f", "--volumes", client],
                capture_output=True,
                timeout=20,
                check=False,
                env=process_env,
            )
        finally:
            service.unlink(missing_ok=True)
            if certificate is not None:
                certificate.unlink(missing_ok=True)


def robot_snapshot(values, uri):
    if (
        uri.scheme != "libsql"
        or uri.hostname != "onesa-ai-robot-backend-druhustle.aws-eu-west-1.turso.io"
        or uri.path not in ("", "/")
    ):
        raise ValueError("Unsupported Robot production target")

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *_args, **_kwargs):
            return None

    request = urllib.request.Request(
        "https://" + uri.hostname + "/v2/pipeline",
        data=json.dumps(
            {
                "requests": [
                    {"type": "execute", "stmt": {"sql": ROBOT_SQL}},
                    {"type": "close"},
                ]
            }
        ).encode(),
        headers={
            "Authorization": "Bearer " + values["ROBOT_TURSO_AUTH_TOKEN"],
            "Content-Type": "application/json",
            "User-Agent": "OnesaReadOnlySnapshot/1.0",
        },
    )
    with urllib.request.build_opener(NoRedirect()).open(
        request, timeout=25
    ) as response:
        raw = response.read(MAX + 1)
    if len(raw) > MAX:
        raise ValueError("Robot snapshot exceeds bound")
    results = json.loads(raw)["results"]
    if not all(r["type"] == "ok" for r in results):
        raise ValueError("Robot snapshot read failed")
    result = results[0]["response"]["result"]
    if len(result["rows"]) != 1:
        raise ValueError("Unexpected Robot snapshot shape")
    row = dict(
        zip(
            [x["name"] for x in result["cols"]],
            [c.get("value") for c in result["rows"][0]],
            strict=True,
        )
    )
    if int(row["schema_count"]) != 2:
        raise ValueError(
            "Robot schema changed; explicit backup coverage review required"
        )
    tables, manifest = [], []
    for prefix, name in zip(("tasks", "lease"), TABLES, strict=True):
        text = row[prefix + "_rows"]
        rows = json.loads(text)
        schema = row[prefix + "_schema"]
        if (
            not isinstance(rows, list)
            or not schema.startswith("CREATE TABLE ")
            or len(rows) > 10000
        ):
            raise ValueError("Invalid Robot table snapshot")
        tables.append({"name": name, "schema": schema, "rows_json": text})
        manifest.append(
            {
                "table": name,
                "count": len(rows),
                "sha256": hashlib.sha256(text.encode()).hexdigest(),
            }
        )
    return json.dumps(
        {"format": "onesa-robot-snapshot-v1", "tables": tables}, separators=(",", ":")
    ).encode(), manifest


def send(payload, *, cpus="0.1"):
    """Hand one request to the encrypting transport and return its evidence."""
    backup.checked_env()
    transport = private_json(Path("/etc/onesa/operations.json"))["image"]
    if not re.fullmatch(r"onesa-portal-worker:[a-f0-9]{40}", transport):
        raise ValueError("Unreviewed backup transport image")
    scripts = Path(__file__).parents[3] / "scripts"
    result = subprocess.run(
        [
            "docker", "run", "--rm", "-i", "--pull=never", "--read-only", "--tmpfs", "/tmp",
            "--memory", "256m", "--cpus", cpus, "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges", "--env-file", str(backup.ENV),
            "-v", "/etc/onesa/recovery-public.pem:/recovery/public.pem:ro",
            "-v", str(scripts / "oracle_backup_store.mjs") + ":/app/backup.mjs:ro",
            "-v", str(scripts / "oracle_backup_payload.mjs")
            + ":/app/oracle_backup_payload.mjs:ro",
            "--entrypoint", "node", transport, "backup.mjs",
        ],
        input=json.dumps(payload).encode(),
        capture_output=True,
        timeout=90,
        check=False,
    )
    if result.returncode:
        raise ValueError("Encrypted transport failed")
    return json.loads(result.stdout)


def record_success(product, receipt):
    temp = STATE / ("database-backup-" + product + "-success.tmp")
    temp.write_text(json.dumps(receipt, indent=2))
    temp.chmod(0o600)
    temp.replace(STATE / ("database-backup-" + product + "-success.json"))
    (STATE / ("database-backup-" + product + "-failure.json")).unlink(missing_ok=True)
    print(json.dumps(
        {"event": "database_backup_success", "product": product, "id": receipt["id"]}))


def back_up_files(product):
    if os.geteuid() != 0:
        raise ValueError("Root-only backup")
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    config = private_json(CONFIG)
    source = file_snapshots.SOURCES[product]
    database, root = files_target(product, config)
    with (STATE / ("database-backup-" + product + ".lock")).open("w") as lock:
        os.chmod(lock.name, 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)

        def listed_files():
            return file_snapshots.references(
                source, lambda sql: container_query(source["database"], database, sql))

        receipt = file_snapshots.back_up(
            product, listed_files, root, lambda payload: send(payload, cpus="0.5"),
            STATE / ("file-backup-" + product + "-removed.json"),
            datetime.datetime.now(datetime.timezone.utc),
        )
        if private_json(CONFIG) != config or files_target(product, config) != (database, root):
            raise ValueError("Uploaded files profile changed")
        receipt.update(
            verified_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            # Every file the product database lists now has a verified copy.
            consistent_snapshot=True,
            automatic_deletion=True,
        )
        record_success(product, receipt)


def main(product):
    if product in file_snapshots.SOURCES:
        return back_up_files(product)
    if os.geteuid() != 0:
        raise ValueError("Root-only backup")
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    config = private_json(CONFIG)
    contained = product in CONTAINERS

    def settings(current):
        return ({}, container_target(product, current)) if contained else settings_for(product, current)

    values, target = settings(config)
    profile = config["products"][product]
    private_postgres = "private_postgres" in profile
    local_robot = product == "robot" and values.get("ROBOT_STORAGE_MODE") == "persistent"
    if private_postgres and product != "ai":
        raise ValueError("Private PostgreSQL binding only applies to AI")
    with (STATE / ("database-backup-" + product + ".lock")).open("w") as lock:
        os.chmod(lock.name, 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        binding = (
            private_postgres_binding(profile["private_postgres"]) if private_postgres else None
        )

        def verify_current_binding():
            if binding is not None or local_robot or contained:
                if private_json(CONFIG) != config or settings(config)[1] != target:
                    resource = "Local Robot" if local_robot else (
                        "Product container" if contained else "Private PostgreSQL")
                    raise ValueError(resource + " snapshot profile changed")
            if binding is not None and private_postgres_binding(profile["private_postgres"]) != binding:
                raise ValueError("Private PostgreSQL snapshot resources changed")

        if contained:
            dump, manifest = container_snapshot(product, target)
        elif local_robot:
            dump, manifest = robot_local_snapshot(target)
        elif product == "ai":
            dump, manifest = pg_snapshot(target, binding=binding)
        else:
            dump, manifest = robot_snapshot(values, target)
        verify_current_binding()
        payload = {
            "action": "database-backup",
            "product": product,
            "id": uuid.uuid4().hex,
            "snapshot": base64.b64encode(dump).decode(),
            "manifest": manifest,
        }
        receipt = send(payload)
        if (
            not receipt["passed"]
            or receipt["product"] != product
            or receipt["id"] != payload["id"]
        ):
            raise ValueError("Backup verification failed")
        # A cutover can occur during upload and readback. Retain the prior receipt.
        verify_current_binding()
        receipt.update(
            verified_at=datetime.datetime.now(datetime.timezone.utc).isoformat(),
            consistent_snapshot=True,
            schedule_verified=False,
            automatic_deletion=contained,
        )
        record_success(product, receipt)


if __name__ == "__main__":

    def terminated(_signum, _frame):
        raise TimeoutError("Snapshot service stopped")

    signal.signal(signal.SIGTERM, terminated)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--product", required=True, choices=PRODUCTS)
    args = parser.parse_args()
    try:
        main(args.product)
    except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError):
        STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
        failure = STATE / ("database-backup-" + args.product + "-failure.json")
        failure.write_text(
            json.dumps(
                {
                    "at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                    "event": "database_backup_failed",
                    "product": args.product,
                }
            )
        )
        failure.chmod(0o600)
        print(
            "database_backup_failed; restricted diagnostics required",
            file=__import__("sys").stderr,
        )
        raise SystemExit(1) from None
