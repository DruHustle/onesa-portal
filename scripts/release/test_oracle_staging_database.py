"""Shape checks only; no Docker, server or credential is used."""

import ipaddress
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "infra/oracle"), str(ROOT / "scripts/release")]
import oracle_portal_scanner_workflow as workflow  # noqa: E402
import staging_database as database  # noqa: E402


class StagingDatabaseTests(unittest.TestCase):
    @staticmethod
    def values(arguments, option):
        return [arguments[index + 1] for index, value in enumerate(arguments) if value == option]

    def test_container_is_private_pinned_and_bounded(self):
        arguments = database.container()
        options = arguments[:arguments.index(database.IMAGE)]
        self.assertFalse([value for value in options if value.startswith(("-p", "-P", "--publish", "--privileged"))])
        self.assertEqual(self.values(options, "--network"), [workflow.STAGING_DATABASE_NETWORK])
        self.assertEqual(self.values(options, "--network-alias"), [workflow.STAGING_DATABASE_HOST])
        data, *files = self.values(options, "-v")
        self.assertEqual(data, database.VOLUME + ":/var/lib/postgresql")
        self.assertIn(workflow.STAGING_DATABASE_CA + ":/run/tls/server.crt:ro", files)
        self.assertTrue(all(value.endswith(":ro") for value in files))
        self.assertRegex(database.IMAGE, r"^postgres@sha256:[a-f0-9]{64}$")
        for needed in ["--read-only", "--memory", "--cpus", "--pids-limit", "--pull=never", "ssl=on"]:
            self.assertIn(needed, arguments)
        self.assertNotIn("host ", re.sub("hostssl ", "", database.HBA))
        for line in database.HBA.splitlines():
            self.assertTrue(line == "local all all trust" or line.startswith("hostssl ") and line.endswith(" scram-sha-256"))

    def test_setup_uses_an_internal_network_and_an_ordinary_owner(self):
        calls = []
        with (
            patch.object(database.os, "geteuid", return_value=0),
            patch.object(database.os, "umask"),
            patch.object(database, "FOLDER", MagicMock(**{"exists.return_value": False})),
            patch.object(database, "exists", side_effect=lambda *arguments: arguments[0] == "image"),
            patch.object(database, "certificate"),
            patch.object(database, "write"),
            patch.object(database, "ready"),
            patch.object(database, "docker", side_effect=lambda *arguments, data=b"": calls.append((arguments, data))),
            patch("builtins.print"),
        ):
            database.main()
        network = next(arguments for arguments, _data in calls if arguments[:2] == ("network", "create"))
        self.assertIn("--internal", network)
        self.assertEqual((network[network.index("--subnet") + 1], network[-1]), (database.SUBNET, database.NETWORK))
        role = next(data for arguments, data in calls if arguments[0] == "exec").decode()
        for needed in [" LOGIN ", " NOSUPERUSER ", " CREATEDB ", " CREATEROLE ", " NOREPLICATION ", " NOBYPASSRLS "]:
            self.assertIn(needed, role)
        self.assertNotIn(" SUPERUSER ", role)

    def test_release_runner_expects_exactly_this_database(self):
        self.assertEqual(
            (database.NAME, database.HOST, database.NETWORK, str(database.FOLDER / "server.crt")),
            (workflow.STAGING_DATABASE, workflow.STAGING_DATABASE_HOST,
             workflow.STAGING_DATABASE_NETWORK, workflow.STAGING_DATABASE_CA),
        )
        ranges = [ipaddress.ip_network(value) for value in [*workflow.QUALIFICATION_SUBNETS.values(), database.SUBNET]]
        self.assertEqual(set(workflow.QUALIFICATION_SUBNETS), {"api", "worker", "scanner"})
        for index, one in enumerate(ranges):
            self.assertTrue(one.is_private and not any(one.overlaps(other) for other in ranges[index + 1:]))
        fixture = (ROOT / "scripts/release/oracle_portal_worker_fixture.mjs").read_text()
        for value in [database.HOST, database.OWNER, database.DATABASE]:
            self.assertIn("'" + value + "'", fixture)
        # Autovacuum has no user; counting it could fail a check that passed.
        self.assertIn("WHERE datid=$1 AND usesysid IS NOT NULL", fixture)

    def test_a_failed_step_names_its_cause_but_never_the_password_step(self):
        failed = SimpleNamespace(returncode=1, stdout=b"", stderr=b"Pool overlaps with other one")
        with patch.object(database.subprocess, "run", return_value=failed):
            with self.assertRaisesRegex(SystemExit, "docker network: Pool overlaps"):
                database.docker("network", "create", "synthetic")
            with self.assertRaises(SystemExit) as hidden:
                database.docker("exec", "synthetic", data=b"PASSWORD 'synthetic'")
        self.assertNotIn("Pool overlaps", str(hidden.exception))
        self.assertNotIn("synthetic", str(hidden.exception))


if __name__ == "__main__":
    unittest.main()
