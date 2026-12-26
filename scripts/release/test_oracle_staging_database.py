"""Shape checks only; no Docker, server or credential is used."""

import ipaddress
import re
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "infra/oracle"), str(ROOT / "scripts/release")]
import oracle_portal_scanner_workflow as workflow  # noqa: E402
import staging_database as database  # noqa: E402


class StagingDatabaseTests(unittest.TestCase):
    def test_container_is_private_pinned_and_bounded(self):
        arguments = database.container()
        self.assertFalse({"-p", "--publish", "-P", "--publish-all", "--privileged"} & set(arguments))
        self.assertEqual(arguments.count("--network"), 1)
        self.assertRegex(database.IMAGE, r"^postgres@sha256:[a-f0-9]{64}$")
        for needed in ["--read-only", "--memory", "--cpus", "--pids-limit", "--pull=never", "ssl=on"]:
            self.assertIn(needed, arguments)
        self.assertNotIn("host ", re.sub("hostssl ", "", database.HBA))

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
