#!/usr/bin/env python3
"""Create the private PostgreSQL container used by the Portal staging checks.

Run once as root on the VM. It refuses if any part already exists, changes no other
container, and prints no credential. The database publishes no port, joins only its
own internal network and holds no application data, so it is not backed up.
"""

import os
import secrets
import subprocess
import tempfile
import time
from pathlib import Path

IMAGE = "postgres@sha256:1018733457011bf88d81db98cf43aac6d5150afc18787dbe204771fedf80ff95"
NAME = VOLUME = "onesa-portal-postgres-staging"
HOST = "portal-postgres-staging"
NETWORK = "onesa-portal-database-staging"
# Docker's automatic address pools on the VM are used up; this range is reserved here.
SUBNET = "10.245.251.64/28"
FOLDER = Path("/etc/onesa/staging-databases/portal")
ADMIN, OWNER, DATABASE = "onesa_portal_staging_admin", "onesa_portal_staging_owner", "onesa_portal_staging"
POSTGRES_UID = 70
HBA = "local all all trust\nhostssl all all 0.0.0.0/0 scram-sha-256\nhostssl all all ::/0 scram-sha-256\n"


def docker(*arguments, data=None, timeout=60):
    result = subprocess.run(["docker", *arguments], input=data, capture_output=True, check=False, timeout=timeout)
    if result.returncode:
        # Only the step that sets the owner password has input; its error text stays hidden.
        reason = "the output is hidden" if data else result.stderr.decode(errors="replace").strip()[-400:]
        raise SystemExit(f"REFUSED docker {arguments[0]}: {reason}. Inspect what was created; do not repeat")
    return result.stdout


def exists(*arguments):
    return subprocess.run(["docker", *arguments], capture_output=True, check=False, timeout=30).returncode == 0


def write(path, text, mode, uid=0):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode), "w") as file:
        file.write(text)
    os.chown(path, uid, uid)
    path.chmod(mode)


def certificate(folder):
    """A self-signed certificate that names only this private host."""
    with tempfile.TemporaryDirectory() as scratch:
        key, cert = Path(scratch, "key"), Path(scratch, "cert")
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "825",
                        "-subj", "/CN=" + HOST, "-addext", "subjectAltName=DNS:" + HOST,
                        "-keyout", str(key), "-out", str(cert)], capture_output=True, check=True, timeout=30)
        write(folder / "server.key", key.read_text(), 0o600, POSTGRES_UID)
        write(folder / "server.crt", cert.read_text(), 0o444)


def container():
    return ["run", "-d", "--pull=never", "--name", NAME, "--restart", "unless-stopped",
            "--network", NETWORK, "--network-alias", HOST, "--read-only",
            "--memory", "512m", "--cpus", "0.5", "--pids-limit", "128", "--security-opt", "no-new-privileges:true",
            "--tmpfs", "/tmp:rw,nosuid,noexec,size=32m", "--tmpfs", "/var/run/postgresql:rw,nosuid,noexec,size=16m",
            "--log-opt", "max-size=5m", "--log-opt", "max-file=2",
            "-e", "POSTGRES_USER=" + ADMIN, "-e", "POSTGRES_DB=" + DATABASE, "-e", "POSTGRES_PASSWORD_FILE=/run/secrets/bootstrap",
            "-v", VOLUME + ":/var/lib/postgresql",
            *[part for source, target in [("server.crt", "/run/tls/server.crt"), ("server.key", "/run/tls/server.key"),
                                          ("pg_hba.conf", "/etc/postgresql/pg_hba.conf"), ("bootstrap", "/run/secrets/bootstrap")]
              for part in ["-v", f"{FOLDER / source}:{target}:ro"]],
            "--health-cmd", f"pg_isready -h 127.0.0.1 -U {ADMIN} -d {DATABASE}", "--health-interval", "15s", "--health-timeout", "5s",
            "--health-start-period", "30s", "--health-retries", "8",
            IMAGE, "-c", "ssl=on", "-c", "ssl_min_protocol_version=TLSv1.2", "-c", "ssl_cert_file=/run/tls/server.crt",
            "-c", "ssl_key_file=/run/tls/server.key", "-c", "hba_file=/etc/postgresql/pg_hba.conf",
            "-c", "password_encryption=scram-sha-256", "-c", "max_connections=32"]


def ready(limit=90):
    """The first start prepares the data folder without a TCP port, so a TCP check waits for the real server."""
    end = time.monotonic() + limit
    while time.monotonic() < end:
        if docker("inspect", "--format", "{{.State.Health.Status}}", NAME).strip() == b"healthy":
            return
        time.sleep(1)
    raise SystemExit("REFUSED the database did not become healthy; inspect it, do not repeat")


def main():
    if os.geteuid() != 0:
        raise SystemExit("REFUSED run as root on the VM")
    if FOLDER.exists() or any(exists(kind, "inspect", name) for kind, name in
                              [("container", NAME), ("volume", VOLUME), ("network", NETWORK)]):
        raise SystemExit("REFUSED part of the staging database already exists; nothing was changed")
    if not exists("image", "inspect", IMAGE):
        raise SystemExit("REFUSED the pinned PostgreSQL image is not on this server")
    os.umask(0o077)
    FOLDER.mkdir(parents=True, mode=0o700)
    certificate(FOLDER)
    write(FOLDER / "pg_hba.conf", HBA, 0o444)
    write(FOLDER / "bootstrap", secrets.token_hex(32), 0o600)
    docker("network", "create", "--driver", "bridge", "--internal", "--subnet", SUBNET, NETWORK)
    docker("volume", "create", VOLUME)
    docker(*container())
    ready()
    password = secrets.token_hex(32)
    # The checks log in as an ordinary owner. It may create databases and roles
    # for one disposable fixture, but is never a superuser.
    docker("exec", "-i", NAME, "psql", "-U", ADMIN, "-d", DATABASE, "--no-psqlrc", "-q", "-v", "ON_ERROR_STOP=1",
           data=(f"CREATE ROLE {OWNER} LOGIN NOSUPERUSER CREATEDB CREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '{password}';\n"
                 f"ALTER DATABASE {DATABASE} OWNER TO {OWNER};\nREVOKE CONNECT ON DATABASE {DATABASE} FROM PUBLIC;\n").encode())
    write(FOLDER / "owner.uri", f"postgresql://{OWNER}:{password}@{HOST}/{DATABASE}?sslmode=verify-full", 0o600)
    print("CREATED", NAME, "healthy; private network only; owner login saved for root")


if __name__ == "__main__":
    main()
