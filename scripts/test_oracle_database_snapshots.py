"""Isolated snapshot target, Robot consistency and stale-backup alarm regressions."""

import datetime
import hashlib
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "infra/oracle/operations"))
import database_snapshots as snapshots
import monitor
import robot_sqlite_snapshot


class SnapshotSafety(unittest.TestCase):
    def test_local_robot_snapshot_preserves_wal_history_without_sessions(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "robot.sqlite3"
            with sqlite3.connect(path) as writer:
                writer.execute("PRAGMA journal_mode=WAL")
                writer.executescript("""
                    CREATE TABLE tasks (id TEXT PRIMARY KEY, owner TEXT, proposal TEXT,
                        state TEXT, reason TEXT, created REAL, position REAL DEFAULT 0);
                    CREATE TABLE sessions (token TEXT PRIMARY KEY);
                    CREATE TABLE safety (id INTEGER PRIMARY KEY);
                    INSERT INTO sessions VALUES ('synthetic-private-session');
                """)
                writer.execute("INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?)",
                               ("id", "fixture", "{}", "completed", "", 1.23456789012345, 0.125))
                writer.commit()
                snapshot = robot_sqlite_snapshot.snapshot(path)
                self.assertNotIn("synthetic-private-session", snapshot)
                payload = json.loads(snapshot)
                self.assertEqual(payload["format"], "onesa-robot-local-snapshot-v1")
                table, = payload["tables"]
                self.assertEqual(table["name"], "tasks")
                task, = json.loads(table["rows_json"])
                self.assertEqual((task["created"], task["position"]), (1.23456789012345, 0.125))
                writer.execute("CREATE TABLE additional_data (id TEXT PRIMARY KEY)")
                writer.commit()
                with self.assertRaisesRegex(ValueError, "schema changed"):
                    robot_sqlite_snapshot.snapshot(path)

    def test_local_robot_binding_rejects_replaced_mount_and_nonproduction_service(self):
        mountpoint = "/var/lib/docker/volumes/robot/_data"
        container = {
            "Id": "a" * 64,
            "Name": "/" + snapshots.ROBOT_CONTAINER,
            "Config": {"User": "onesa", "Labels": {
                "com.docker.compose.project": "onesa-robot-oracle-api",
                "com.docker.compose.service": "production",
            }},
            "State": {"Running": True},
            "Mounts": [{"Destination": "/app/storage", "Type": "volume", "RW": True,
                        "Name": snapshots.ROBOT_VOLUME, "Source": mountpoint}],
        }
        volume = {"Name": snapshots.ROBOT_VOLUME, "Driver": "local", "Scope": "local",
                  "Mountpoint": mountpoint, "CreatedAt": "2026-01-01T00:00:00Z"}
        with patch.object(snapshots.database_target, "inspect", side_effect=lambda kind, _: (
            container if kind == "container" else volume
        )):
            actual, pin = snapshots.robot_sqlite_binding()
            self.assertEqual(actual, container["Id"])
            volume["CreatedAt"] = "2026-01-02T00:00:00Z"
            self.assertNotEqual(snapshots.robot_sqlite_binding()[1], pin)
            volume["Mountpoint"] = "/var/lib/docker/volumes/another/_data"
            with self.assertRaisesRegex(ValueError, "volume binding changed"):
                snapshots.robot_sqlite_binding()
            container["Config"]["Labels"]["com.docker.compose.service"] = "staging"
            with self.assertRaisesRegex(ValueError, "container binding changed"):
                snapshots.robot_sqlite_binding()

    def test_private_postgres_declines_hosted_defaults_and_weak_tls(self):
        uri = urlsplit("postgresql://reader:fixture@private.invalid/production")
        with patch.object(snapshots.subprocess, "run") as run:
            with self.assertRaisesRegex(ValueError, "Unsupported PostgreSQL target"):
                snapshots.pg_snapshot(uri)
            with self.assertRaisesRegex(ValueError, "requires verify-full TLS"):
                snapshots.pg_snapshot(uri, binding={"network_id": "a" * 64, "ca": b"test"})
            run.assert_not_called()

    def test_private_postgres_declines_changed_ca_or_network(self):
        ca = b"synthetic CA"
        profile = {
            "network_id": "a" * 64,
            "ca_path": "/etc/onesa/test.crt",
            "ca_sha256": hashlib.sha256(ca).hexdigest(),
        }
        with (
            patch.object(snapshots.database_target, "private_bytes", return_value=ca) as read,
            patch.object(snapshots.database_target, "inspect") as inspect,
            patch.object(snapshots.ssl, "SSLContext") as context,
        ):
            with self.assertRaisesRegex(ValueError, "CA changed"):
                snapshots.private_postgres_binding(dict(profile, ca_sha256="b" * 64))
            inspect.assert_not_called()
            inspect.return_value = {"Id": "b" * 64, "Driver": "bridge", "Scope": "local"}
            with self.assertRaisesRegex(ValueError, "network changed"):
                snapshots.private_postgres_binding(profile)
            inspect.return_value["Id"] = profile["network_id"]
            self.assertEqual(
                snapshots.private_postgres_binding(profile),
                {"network_id": profile["network_id"], "ca": ca},
            )
            read.assert_called_with(profile["ca_path"], limit=16384)
            context.return_value.load_verify_locations.assert_called_with(cadata=ca.decode("ascii"))

    def test_private_postgres_uses_pinned_network_and_cleans_tls_files_on_failure(self):
        uri = urlsplit("postgresql://reader:fixture@private.invalid/production?sslmode=verify-full")
        binding = {"network_id": "a" * 64, "ca": b"synthetic CA"}
        commands = []

        def docker(command, **kwargs):
            self.assertEqual(kwargs["env"], snapshots.database_target.PROCESS_ENV)
            self.assertEqual(command[:len(snapshots.database_target.DOCKER)], snapshots.database_target.DOCKER)
            action = command[len(snapshots.database_target.DOCKER)]
            commands.append(action)
            if action == "run":
                network = command.index("--network")
                self.assertEqual(command[network + 1], binding["network_id"])
                mounts = {argument.split(":", 1)[1]: Path(argument.split(":", 1)[0])
                          for argument in command if argument.startswith(str(state) + "/")}
                self.assertEqual(mounts["/secrets/database-ca.crt:ro"].read_bytes(), binding["ca"])
                config = mounts["/secrets/pg.conf:ro"].read_text()
                self.assertIn("\ndbname=production\n", config)
                self.assertIn("\nsslmode=verify-full\n", config)
                self.assertIn("\nsslrootcert=/secrets/database-ca.crt\n", config)
                self.assertIn("\noptions=-c default_transaction_read_only=on\n", config)
                self.assertNotIn("fixture", " ".join(command))
                return subprocess.CompletedProcess(command, 1, b"", b"")
            return subprocess.CompletedProcess(command, 0, b"", b"")

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            with (
                patch.object(snapshots, "STATE", state),
                patch.object(snapshots.subprocess, "run", side_effect=docker),
            ):
                with self.assertRaisesRegex(ValueError, "Snapshot command failed"):
                    snapshots.pg_snapshot(uri, binding=binding)
            self.assertEqual(commands, ["run", "rm"])
            self.assertEqual(list(state.iterdir()), [])

    def test_private_postgres_profile_change_during_upload_preserves_receipt(self):
        config = {"schema": 1, "products": {"ai": {"private_postgres": {}}}}
        active_config = config
        uri = urlsplit("postgresql://reader:fixture@private.invalid/production?sslmode=verify-full")
        binding = {"network_id": "a" * 64, "ca": b"synthetic CA"}

        def read_profile(path):
            if path == snapshots.CONFIG:
                return active_config
            return {"image": "onesa-portal-worker:" + "a" * 40}

        def upload(command, **kwargs):
            nonlocal active_config
            active_config = {"schema": 1, "products": {"ai": {}}}
            payload = json.loads(kwargs["input"])
            receipt = {"passed": True, "product": "ai", "id": payload["id"]}
            return subprocess.CompletedProcess(command, 0, json.dumps(receipt).encode(), b"")

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            success = state / "database-backup-ai-success.json"
            previous_receipt = '{"id":"prior-snapshot"}\n'
            success.write_text(previous_receipt)
            with (
                patch.object(snapshots.os, "geteuid", return_value=0),
                patch.object(snapshots, "STATE", state),
                patch.object(snapshots, "private_json", side_effect=read_profile),
                patch.object(snapshots, "settings_for", return_value=({}, uri)),
                patch.object(snapshots, "private_postgres_binding", return_value=binding),
                patch.object(snapshots, "pg_snapshot", return_value=(b"synthetic dump", [])),
                patch.object(snapshots.backup, "checked_env"),
                patch.object(snapshots.subprocess, "run", side_effect=upload) as transport,
            ):
                with self.assertRaisesRegex(ValueError, "Private PostgreSQL snapshot profile changed"):
                    snapshots.main("ai")
            transport.assert_called_once()
            self.assertEqual(success.read_text(), previous_receipt)

    def test_robot_rejects_other_environment_before_network(self):
        from urllib.parse import urlsplit

        with patch("urllib.request.build_opener") as opener:
            with self.assertRaises(ValueError):
                snapshots.robot_snapshot({}, urlsplit("libsql://staging.example"))
            opener.assert_not_called()

    def test_private_configuration_rejects_symlink_and_open_permissions(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory) / "config"
            p.write_text("{}")
            p.chmod(0o644)
            with self.assertRaises(ValueError):
                snapshots.private_json(p)
            link = Path(directory) / "link"
            link.symlink_to(p)
            with self.assertRaises(ValueError):
                snapshots.private_json(link)

    def test_one_statement_snapshot_and_exact_schema_coverage(self):
        import urllib.parse

        row = {
            "schema_count": "2",
            "tasks_schema": "CREATE TABLE robot_simulation_tasks_v1 (id TEXT)",
            "tasks_rows": '[{"id":"synthetic"}]',
            "lease_schema": "CREATE TABLE robot_simulation_lease_v1 (id INTEGER)",
            "lease_rows": "[]",
        }

        class Response:
            def __enter__(self):
                return self

            def __exit__(self, *_):
                return None

            def read(self, _limit):
                result = {
                    "cols": [{"name": k} for k in row],
                    "rows": [[{"type": "text", "value": v} for v in row.values()]],
                }
                return json.dumps(
                    {
                        "results": [
                            {"type": "ok", "response": {"result": result}},
                            {"type": "ok"},
                        ]
                    }
                ).encode()

        class Opener:
            def open(self, request, **_):
                statements = json.loads(request.data)["requests"]
                assert len(statements) == 2 and statements[0]["stmt"]["sql"].startswith(
                    "SELECT"
                )
                assert statements[1] == {"type": "close"}
                return Response()

        uri = urllib.parse.urlsplit(
            "libsql://onesa-ai-robot-backend-druhustle.aws-eu-west-1.turso.io"
        )
        with patch("urllib.request.build_opener", return_value=Opener()):
            payload, manifest = snapshots.robot_snapshot(
                {"ROBOT_TURSO_AUTH_TOKEN": "synthetic-only"}, uri
            )
            self.assertEqual(len(json.loads(payload)["tables"]), 2)
            self.assertEqual(
                manifest[0]["sha256"],
                hashlib.sha256(row["tasks_rows"].encode()).hexdigest(),
            )
            row["schema_count"] = "3"
            with self.assertRaises(ValueError):
                snapshots.robot_snapshot(
                    {"ROBOT_TURSO_AUTH_TOKEN": "synthetic-only"}, uri
                )

    def test_missing_stale_future_failed_or_wrong_product_receipt_alerts(self):
        now = datetime.datetime.now(datetime.timezone.utc)
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            p = state / "database-backup-ai-success.json"
            self.assertTrue(
                monitor.database_backup_health(["ai"], state, now.timestamp())[
                    "database_backup_failed"
                ]
            )
            receipt = {
                "verified_at": now.isoformat(),
                "product": "ai",
                "passed": True,
                "off_instance_storage_verified": True,
                "consistent_snapshot": True,
            }
            p.write_text(json.dumps(receipt))
            self.assertFalse(
                monitor.database_backup_health(["ai"], state, now.timestamp())[
                    "database_backup_failed"
                ]
            )
            self.assertTrue(
                monitor.database_backup_health(["ai"], state, now.timestamp() + 7201)[
                    "database_backup_failed"
                ]
            )
            self.assertTrue(
                monitor.database_backup_health(["ai"], state, now.timestamp() - 1)[
                    "database_backup_failed"
                ]
            )
            receipt["product"] = "robot"
            p.write_text(json.dumps(receipt))
            self.assertTrue(
                monitor.database_backup_health(["ai"], state, now.timestamp())[
                    "database_backup_failed"
                ]
            )
            receipt["product"] = "ai"
            p.write_text(json.dumps(receipt))
            (state / "database-backup-ai-failure.json").write_text("{}")
            self.assertTrue(
                monitor.database_backup_health(["ai"], state, now.timestamp())[
                    "database_backup_failed"
                ]
            )




def product_container(product):
    """Docker inspection rows for one enrolled container; Docker itself is not used."""
    source = snapshots.CONTAINERS[product]
    mountpoint = "/var/lib/docker/volumes/" + source["volume"] + "/_data"
    container = {
        "Id": "c" * 64,
        "Name": "/" + source["container"],
        "Config": {"Labels": {
            "com.docker.compose.project": source["project"],
            "com.docker.compose.service": source["service"],
        }},
        "State": {"Running": True},
        "Mounts": [{"Destination": snapshots.POSTGRES_DATA, "Type": "volume", "RW": True,
                    "Name": source["volume"], "Source": mountpoint}],
    }
    volume = {"Name": source["volume"], "Driver": "local", "Scope": "local",
              "Mountpoint": mountpoint, "CreatedAt": "2026-01-01T00:00:00Z"}
    return container, volume


# Stands in for `docker`: records each command, answers psql and returns a dump.
FAKE_DOCKER = """
import json, os, sys
log = os.environ["FAKE_DOCKER_LOG"]
with open(log, "a") as stream:
    stream.write(json.dumps(sys.argv[1:]) + "\\n")
if "pg_dump" in sys.argv:
    sys.stdout.write("PGDMPsynthetic")
    sys.exit(int(os.environ.get("FAKE_DUMP_EXIT", "0")))
for line in sys.stdin:
    if "pg_export_snapshot" in line:
        print("00000003-0000001B-1", flush=True)
    elif "'END'" in line:
        for index in range(int(os.environ["FAKE_TABLES"])):
            print(json.dumps({"table": "t%d" % index, "count": 1, "sha256": "a" * 64}))
        print("END", flush=True)
"""


class ProductContainerSafety(unittest.TestCase):
    def capture(self, product, tables=120, dump_exit=0):
        with tempfile.TemporaryDirectory() as directory:
            fake, log = Path(directory) / "docker.py", Path(directory) / "log"
            fake.write_text(FAKE_DOCKER)
            env = {"FAKE_DOCKER_LOG": str(log), "FAKE_TABLES": str(tables),
                   "FAKE_DUMP_EXIT": str(dump_exit)}
            with (
                patch.object(snapshots.database_target, "DOCKER", [sys.executable, str(fake)]),
                patch.object(snapshots.database_target, "PROCESS_ENV", env),
            ):
                try:
                    return snapshots.container_snapshot(product, "c" * 64), None
                except ValueError as error:
                    return None, str(error)
                finally:
                    self.commands = [json.loads(x) for x in log.read_text().splitlines()]

    def test_dump_and_manifest_share_one_read_only_snapshot(self):
        for product, source in snapshots.CONTAINERS.items():
            (dump, manifest), error = self.capture(product)
            self.assertIsNone(error)
            self.assertEqual(dump, b"PGDMPsynthetic")
            self.assertEqual(len(manifest), 120)
            reader, dumper = self.commands
            self.assertIn("--snapshot=00000003-0000001B-1", dumper)
            for command in (reader, dumper):
                self.assertIn("c" * 64, command)
                self.assertEqual(command[command.index("-U") + 1], source["user"])
                self.assertEqual(command[command.index("-d") + 1], source["database"])
                options = command[command.index("-e") + 1]
                self.assertTrue(options.startswith("PGOPTIONS=-c default_transaction_read_only=on"))
                self.assertIn("lock_timeout=5000", options)
                self.assertNotIn("password", " ".join(command).lower())

    def test_failed_dump_and_unbounded_schema_are_refused(self):
        self.assertEqual(self.capture("farmer", dump_exit=1), (None, "Snapshot command failed"))
        self.assertEqual(
            self.capture("farmer", tables=snapshots.MAX_TABLES + 1), (None, "Table bound exceeded"))

    def test_binding_survives_a_release_but_not_another_volume_or_project(self):
        container, volume = product_container("farmer")
        with patch.object(snapshots.database_target, "inspect", side_effect=lambda kind, _: (
            container if kind == "container" else volume
        )):
            _, pin = snapshots.container_binding("farmer")
            config = {"schema": 1, "products": {"farmer": {"target_sha256": pin}}}
            # An application release replaces the container and keeps the volume.
            container["Id"] = "d" * 64
            self.assertEqual(snapshots.container_target("farmer", config), "d" * 64)
            volume["CreatedAt"] = "2026-01-02T00:00:00Z"
            with self.assertRaisesRegex(ValueError, "target mismatch"):
                snapshots.container_target("farmer", config)
            volume["Mountpoint"] = "/var/lib/docker/volumes/another/_data"
            with self.assertRaisesRegex(ValueError, "volume binding changed"):
                snapshots.container_binding("farmer")
            container["State"]["Running"] = False
            with self.assertRaisesRegex(ValueError, "container binding changed"):
                snapshots.container_binding("farmer")
            container["State"]["Running"] = True
            container["Config"]["Labels"]["com.docker.compose.project"] = "another"
            with self.assertRaisesRegex(ValueError, "container binding changed"):
                snapshots.container_binding("farmer")

    def test_container_replaced_during_upload_preserves_receipt(self):
        container, volume = product_container("security")
        config = {"schema": 1, "products": {"security": {}}}

        def upload(command, **kwargs):
            container["Id"] = "d" * 64
            payload = json.loads(kwargs["input"])
            receipt = {"passed": True, "product": "security", "id": payload["id"]}
            return subprocess.CompletedProcess(command, 0, json.dumps(receipt).encode(), b"")

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            success = state / "database-backup-security-success.json"
            success.write_text("prior")
            with (
                patch.object(snapshots.os, "geteuid", return_value=0),
                patch.object(snapshots, "STATE", state),
                patch.object(snapshots, "private_json", side_effect=lambda path: (
                    config if path == snapshots.CONFIG
                    else {"image": "onesa-portal-worker:" + "a" * 40})),
                patch.object(snapshots.database_target, "inspect", side_effect=lambda kind, _: (
                    container if kind == "container" else volume)),
                patch.object(snapshots, "container_snapshot", return_value=(b"PGDMP", [])),
                patch.object(snapshots.backup, "checked_env"),
                patch.object(snapshots.subprocess, "run", side_effect=upload) as transport,
            ):
                config["products"]["security"]["target_sha256"] = (
                    snapshots.container_binding("security")[1])
                with self.assertRaisesRegex(ValueError, "Product container snapshot profile changed"):
                    snapshots.main("security")
                transport.assert_called_once()
                self.assertEqual(success.read_text(), "prior")
                container["Id"] = "c" * 64
                transport.side_effect = lambda command, **kwargs: subprocess.CompletedProcess(
                    command, 0, json.dumps({"passed": True, "product": "security",
                                            "id": json.loads(kwargs["input"])["id"]}).encode(), b"")
                snapshots.main("security")
            receipt = json.loads(success.read_text())
            self.assertTrue(receipt["consistent_snapshot"])
            self.assertTrue(receipt["automatic_deletion"])

    def test_every_enrollable_product_is_monitored_and_named_in_mail(self):
        products = set(snapshots.PRODUCTS)
        self.assertEqual(products | set(monitor.SERVER_COPIES), set(monitor.BACKUP_PRODUCTS))
        now = datetime.datetime.now(datetime.timezone.utc)
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            for product in products:
                (state / f"database-backup-{product}-success.json").write_text(json.dumps({
                    "verified_at": now.isoformat(), "product": product, "passed": True,
                    "off_instance_storage_verified": True, "consistent_snapshot": True,
                }))
            health = monitor.database_backup_health(products, state, now.timestamp())
            self.assertFalse(health["database_backup_failed"])
            self.assertEqual(health["database_backup_failures"], [])
            (state / "database-backup-farmer-failure.json").write_text("{}")
            health = monitor.database_backup_health(products, state, now.timestamp())
            self.assertTrue(health["database_backup_failed"])
            fresh = {**health, "backup_failed": False, "backup_age_seconds": 60}
            self.assertEqual(
                monitor.backup_notification_detail(["backup-failed"], fresh),
                "\nBackup needing attention: Farmer database.")
            self.assertEqual(
                monitor.backup_notification_detail(
                    ["backup-failed"], {**fresh, "backup_age_seconds": float("inf")}),
                "\nBackup needing attention: Portal, Farmer database.")
            self.assertEqual(monitor.backup_notification_detail(["queue-stalled"], fresh), "")
            self.assertEqual(monitor.backup_notification_detail(["backup-failed"], None), "")
        with self.assertRaisesRegex(ValueError, "Invalid configured backup products"):
            monitor.database_backup_health(["portal"], state, now.timestamp())


class BootstrapSafety(unittest.TestCase):
    def test_existing_install_stops_before_source_config_or_key_writes(self):
        import oracle_operations

        with (
            patch.object(oracle_operations.worker, "qualified_source", return_value=[]),
            patch.object(
                oracle_operations, "run", side_effect=ValueError("Already installed")
            ) as command,
            patch.object(oracle_operations, "public_key") as key,
        ):
            with self.assertRaises(ValueError):
                oracle_operations.install("a" * 40)
            command.assert_called_once_with(
                "sudo test ! -e /etc/onesa/operations.json", timeout=20
            )
            key.assert_not_called()

    def test_archive_includes_encryption_module(self):
        import oracle_operations

        self.assertIn("scripts/oracle_backup_payload.mjs", oracle_operations.PATHS)


if __name__ == "__main__":
    unittest.main()
