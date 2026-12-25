"""Failure and isolation tests; never hosted qualification evidence."""

import configparser
import datetime
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import threading
import time
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import oracle_operations as ops
import oracle_recovery as recovery

SPEC = importlib.util.spec_from_file_location(
    "private_monitor", Path(__file__).parents[1] / "infra/oracle/operations/monitor.py"
)
monitor = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(monitor)
DEPENDENCY_SUCCESS = {
    "database_available": True, "scanner_ready": True, "failed_jobs": 0,
    "queue_age_seconds": 0, "deletion_age_seconds": -30,
}


class OperationsGuards(unittest.TestCase):
    def setUp(self):
        mail = patch.dict("sys.modules", {"backup": SimpleNamespace(checked_env=lambda: ({
            "MAIL_PROVIDER": "resend", "NOTIFY_EMAIL": "andrew@onesa.eu",
            "MAIL_FROM": "synthetic@example.invalid", "RESEND_API_KEY": "synthetic-only",
        }, None))})
        mail.start()
        self.addCleanup(mail.stop)
        self.metrics = {
            "worker_required": True,
            "worker_healthy": True,
            "failed_jobs": 0,
            "queue_age_seconds": 0,
            "deletion_age_seconds": 0,
            "scanner_ready": True,
            "signature_current": True,
            "backup_failed": False,
            "backup_age_seconds": 60,
            "disk_used_percent": 20,
            "memory_available_bytes": 1024 * 1024 * 1024,
            "database_available": True,
            "worker_restart_count": 0,
            "previous_restart_count": 0,
        }

    def test_all_nine_failure_classes_and_clearance(self):
        self.assertFalse(any(monitor.evaluate(self.metrics).values()))
        faults = {
            "worker-stopped": ("worker_healthy", False),
            "job-retry-exhausted": ("failed_jobs", 1),
            "queue-stalled": ("queue_age_seconds", 301),
            "clamav-unavailable": ("scanner_ready", False),
            "signature-update-failed": ("signature_current", False),
            "backup-failed": ("backup_failed", True),
            "resource-exhaustion": ("memory_available_bytes", 0),
            "database-unavailable": ("database_available", False),
            "worker-restarted": ("worker_restart_count", 1),
        }
        for name, (key, value) in faults.items():
            with self.subTest(rule=name):
                actual = monitor.evaluate({**self.metrics, key: value})
                self.assertEqual([n for n, v in actual.items() if v], [name])

    def test_stale_backup_and_disk_pressure_are_not_silent(self):
        self.assertTrue(
            monitor.evaluate({**self.metrics, "backup_age_seconds": 7201})[
                "backup-failed"
            ]
        )
        self.assertTrue(
            monitor.evaluate({**self.metrics, "disk_used_percent": 80})[
                "resource-exhaustion"
            ]
        )

    def test_install_cannot_write_vm_or_create_keys_before_source_qualification(self):
        with (
            patch.object(ops.worker, "qualified_source", side_effect=ValueError),
            patch.object(ops, "run") as remote,
            patch.object(ops, "public_key") as keys,
        ):
            with self.assertRaises(ValueError):
                ops.install("a" * 40)
            remote.assert_not_called()
            keys.assert_not_called()

    def test_wrong_recovered_application_key_cannot_start_database_restore(self):
        with tempfile.TemporaryDirectory() as directory:
            private = Path(directory)
            master = private / "production-backup-encryption.key"
            master.write_bytes(b"m" * 32)
            master.chmod(0o600)
            (private / "production-operations-installation.json").write_text(
                json.dumps(
                    {
                        "source_commit": "a" * 40,
                        "backup": {
                            "object_count": 1,
                            "object_key": "synthetic-backup",
                            "key_id": "synthetic-key",
                            "ciphertext_sha256": "b" * 64,
                        },
                    }
                )
            )
            values = {
                "DATABASE_URL": "postgresql://synthetic@"
                + ops.production.DATABASE_HOST
                + "/neondb",
                "S3_ENDPOINT": "https://" + ops.production.BUCKET_HOST,
                "S3_REGION": "synthetic-region",
                "S3_BUCKET": "synthetic-bucket",
                "AWS_ACCESS_KEY_ID": "synthetic-access",
                "AWS_SECRET_ACCESS_KEY": "synthetic-secret",
                "SESSION_KEY": "approved-synthetic-key",
            }
            with (
                patch.object(ops, "PRIVATE", private),
                patch.object(ops.worker, "qualified_source"),
                patch.object(ops.production, "provider", return_value=[]),
                patch.object(ops.production, "inventory", return_value=values),
                patch.object(
                    recovery,
                    "run",
                    return_value=json.dumps(
                        {"session_key": "wrong-synthetic-key"}
                    ).encode(),
                ) as commands,
            ):
                with self.assertRaisesRegex(
                    ValueError, "Recovered application key differs"
                ):
                    recovery.recover("a" * 40)
                self.assertEqual(commands.call_count, 1)
                self.assertEqual(commands.call_args.args[0][0], "node")
                self.assertFalse(list(private.glob("independent-restore-*")))

    def test_notification_uses_identified_client_and_does_not_follow_redirects(self):
        values = {
            "MAIL_PROVIDER": "resend",
            "NOTIFY_EMAIL": "andrew@onesa.eu",
            "MAIL_FROM": "synthetic@example.invalid",
            "RESEND_API_KEY": "synthetic-only",
        }
        captured = []

        def open_request(request, timeout):
            captured.append(request)
            return io.BytesIO(b'{"id":"synthetic-receipt"}')

        with (
            patch.dict(
                "sys.modules",
                {"backup": SimpleNamespace(checked_env=lambda: (values, None))},
            ),
            patch.object(
                monitor.urllib.request,
                "build_opener",
                return_value=SimpleNamespace(open=open_request),
            ) as build,
        ):
            result = monitor.notify(["backup-failed"], simulation=True)
        self.assertEqual(
            captured[0].get_header("User-agent"), "Onesa-Portal-Operations/1.0"
        )
        self.assertIsNone(
            build.call_args.args[0].redirect_request(None, None, None, None, None, None)
        )
        self.assertTrue(result["provider_accepted"])
        self.assertFalse(result["delivery_verified"])

    def test_failure_details_are_scoped_and_reference_is_retained(self):
        metrics = {
            "backends": {
                "robot-production": {
                    "container_healthy": False,
                    "http_healthy": False,
                    "http_status": 503,
                    "secret": "never-serialize",
                },
                "portal-staging": {
                    "container_healthy": True,
                    "http_healthy": True,
                    "http_status": 200,
                },
                "unapproved-host": {"container_healthy": False, "http_status": 500},
            }
        }
        values = {
            "MAIL_PROVIDER": "resend",
            "NOTIFY_EMAIL": "andrew@onesa.eu",
            "MAIL_FROM": "synthetic@example.invalid",
            "RESEND_API_KEY": "synthetic",
        }
        requests = []

        def opened(request, timeout):
            requests.append(json.loads(request.data))
            return io.BytesIO(b'{"id":"synthetic-receipt"}')

        with (
            patch.dict(
                "sys.modules",
                {"backup": SimpleNamespace(checked_env=lambda: (values, None))},
            ),
            patch.object(
                monitor.urllib.request,
                "build_opener",
                return_value=SimpleNamespace(open=opened),
            ),
        ):
            result = monitor.notify(
                ["backend-api-unavailable"],
                metrics=metrics,
                checked_at="2026-10-17T14:00:00+00:00",
            )
        self.assertIn(
            "robot-production; container=unhealthy; public HTTPS=503",
            requests[0]["text"],
        )
        self.assertIn("Reference: " + result["reference"], requests[0]["text"])
        self.assertIn("Observed at (UTC):", requests[0]["text"])
        self.assertNotIn("never-serialize", str(result) + str(requests))
        self.assertNotIn("unapproved-host", str(result) + str(requests))
        self.assertEqual(list(result["affected_backends"]), ["robot-production"])

    def test_worker_detail_preserves_text_and_versioned_bytes_and_rejects_unknown_values(self):
        values = {
            "MAIL_PROVIDER": "resend", "NOTIFY_EMAIL": "andrew@onesa.eu",
            "MAIL_FROM": "synthetic@example.invalid", "RESEND_API_KEY": "synthetic-only",
        }
        reference = "11111111-1111-4111-8111-111111111111"
        checked = "2026-10-31T16:00:00+00:00"
        requests = []

        def opened(request, timeout):
            requests.append(request)
            return io.BytesIO(b'{"id":"synthetic-receipt"}')

        legacy = {
            "from": values["MAIL_FROM"], "to": [values["NOTIFY_EMAIL"]],
            "reply_to": "info@onesa.eu", "subject": "ONESA service operations alert",
            "text": "State: alert\nworker-stopped\nObserved at (UTC): " + checked
            + "\nReference: " + reference,
        }
        cases = [
            ({}, ""),
            ({"worker_running": True}, ""),
            ({"worker_health_status": "unhealthy"}, ""),
            ({"worker_running": "true", "worker_health_status": "unhealthy"}, ""),
            ({"worker_running": True, "worker_health_status": "private-provider-detail"}, ""),
            ({"worker_running": True, "worker_health_status": "unhealthy"},
             "\nWorker is running; health status: unhealthy."),
            ({"worker_running": False, "worker_health_status": "unhealthy"},
             "\nWorker is not running; last health status: unhealthy."),
            ({"worker_running": True, "worker_health_status": "unknown"},
             "\nWorker is running; health status: unknown."),
        ]
        with (
            patch.dict("sys.modules", {"backup": SimpleNamespace(checked_env=lambda: (values, None))}),
            patch.object(monitor.urllib.request, "build_opener", return_value=SimpleNamespace(open=opened)),
        ):
            for worker_fields, detail in cases:
                with self.subTest(fields=worker_fields):
                    for _ in range(2):
                        monitor.notify(["worker-stopped"], metrics=worker_fields,
                                       checked_at=checked, reference=reference)
                    expected = {**legacy, "text": legacy["text"].replace(
                        "worker-stopped\n", "worker-stopped" + detail + "\n")}
                    actual = json.loads(requests[-1].data)
                    self.assertEqual(set(actual), set(expected) | {"html"})
                    self.assertEqual({key: actual[key] for key in expected}, expected)
                    self.assertIn("Service needs attention", actual["html"])
                    self.assertIn("Reference: " + reference, actual["html"])
                    self.assertNotIn("private-provider-detail", actual["html"])
                    if detail:
                        self.assertIn(detail.strip(), actual["html"])
                    self.assertEqual(requests[-1].data, requests[-2].data)
                    self.assertEqual(requests[-1].get_header("Idempotency-key"),
                                     "onesa-operations/" + reference)
                    self.assertEqual(requests[-1].headers, requests[-2].headers)

    def test_failure_and_recovery_preserve_distinct_observations(self):
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            config = state / "config.json"
            config.write_text("{}")
            actual_read = Path.read_text

            def read(path, *args, **kwargs):
                return (
                    config.read_text()
                    if str(path) == "/etc/onesa/operations.json"
                    else actual_read(path, *args, **kwargs)
                )

            failed = {
                **self.metrics,
                "backend_api_healthy": False,
                "backends": {
                    "robot-production": {
                        "container_healthy": False,
                        "http_healthy": False,
                        "http_status": 503,
                    }
                },
            }
            with (
                patch.object(monitor, "STATE", state),
                patch.object(monitor.os, "geteuid", return_value=0),
                patch.object(
                    monitor.argparse.ArgumentParser,
                    "parse_args",
                    return_value=SimpleNamespace(simulate=False),
                ),
                patch.object(monitor.Path, "read_text", read),
                patch.object(monitor, "sample", side_effect=[failed, self.metrics]),
                patch.object(
                    monitor, "notify", return_value={"reference": "synthetic-reference"}
                ) as notify,
                patch("builtins.print"),
            ):
                monitor.main()
                preserved = (state / "last-failure.json").read_bytes()
                monitor.main()
            self.assertEqual(notify.call_count, 1)
            self.assertEqual((state / "last-failure.json").read_bytes(), preserved)
            recovery = json.loads((state / "last-recovery.json").read_text())
            self.assertEqual(recovery["cleared_alerts"], ["backend-api-unavailable"])
            self.assertEqual(
                list(recovery["previous_failed_backends"]), ["robot-production"]
            )
            incident = json.loads((state / "last-notified-incident.json").read_text())
            self.assertEqual(
                incident["notification"]["reference"], "synthetic-reference"
            )
            self.assertEqual(
                (state / "last-notified-incident.json").stat().st_mode & 0o777, 0o600
            )

    def test_monitor_never_stops_restarts_or_deletes_services(self):
        source = Path(monitor.__file__).read_text()
        for command in ["'stop'", "'restart'", "'rm'", "'kill'", "'pause'"]:
            self.assertNotIn(command, source)

    def test_new_backend_failures_preserve_existing_alert_rules(self):
        for key, rule in [
            ("backend_api_healthy", "backend-api-unavailable"),
            ("backend_api_restarted", "backend-api-restarted"),
        ]:
            with self.subTest(rule=rule):
                metrics = {**self.metrics, key: key.endswith("restarted")}
                self.assertEqual(
                    [k for k, v in monitor.evaluate(metrics).items() if v], [rule]
                )


class DependencyMonitoring(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        state = patch.object(monitor, "STATE", Path(directory.name))
        state.start()
        self.addCleanup(state.stop)
        cleanup = patch.object(monitor, "cleanup_dependency_probe", return_value=True)
        self.cleanup = cleanup.start()
        self.addCleanup(cleanup.stop)

    def test_independent_results_need_no_fallback(self):
        for value in (
            DEPENDENCY_SUCCESS,
            {**DEPENDENCY_SUCCESS, "scanner_ready": False},
            {"database_available": False, "scanner_ready": True},
            {"database_available": False, "scanner_ready": False},
        ):
            with self.subTest(value=value), patch.object(
                monitor, "run", return_value=json.dumps(value).encode()
            ) as acquire:
                self.assertEqual(monitor.sample_dependencies({"image": "synthetic-image"}), value)
                self.assertEqual(acquire.call_count, 1)
                self.assertEqual(acquire.call_args.kwargs["timeout"], 20)
                self.assertNotIn("--scanner-only", acquire.call_args.args[0])
                self.cleanup.assert_not_called()

    def test_invalid_combined_metrics_get_one_typed_scanner_only_fallback(self):
        invalid = [
            b"not-json", b"null", b"[]",
            b'{"database_available":false,"scanner_ready":false,"scanner_ready":true}',
            json.dumps({**DEPENDENCY_SUCCESS, "database_available": 1}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "scanner_ready": "true"}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "failed_jobs": True}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "failed_jobs": -1}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "failed_jobs": 2**53}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "queue_age_seconds": False}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "deletion_age_seconds": float("inf")}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "queue_age_seconds": float("nan")}).encode(),
            json.dumps({**DEPENDENCY_SUCCESS, "provider_detail": "private-provider-detail"}).encode(),
            b'{"database_available":true,"scanner_ready":true}',
        ]
        for raw in invalid:
            with self.subTest(raw=raw), patch.object(monitor, "run", side_effect=[
                raw, b'{"scanner_ready":true}'
            ]) as acquire:
                self.assertEqual(monitor.sample_dependencies({"image": "synthetic-image"}),
                                 {"database_available": False, "scanner_ready": True})
                self.assertEqual(acquire.call_count, 2)
                first, second = acquire.call_args_list
                self.assertNotEqual(first.args[0][4], second.args[0][4])
                self.assertEqual(second.args[0][:3] + second.args[0][9:],
                                 first.args[0][:3] + first.args[0][9:] + ["--scanner-only"])
                self.assertEqual(second.kwargs["timeout"], 4)
                self.assertIn("onesa-portal-oracle-staging_scanner_socket:/run/onesa-scanner:ro", second.args[0])
                self.assertIn("CLAMAV_SOCKET=/run/onesa-scanner/clamd.sock", second.args[0])
                self.assertNotIn("health.sh", " ".join(second.args[0]))

    def test_failed_or_invalid_fallback_remains_unavailable_without_retry(self):
        for fallback in (
            subprocess.TimeoutExpired(["synthetic-client"], 4),
            OSError("private-provider-detail"),
            b'{"scanner_ready":false}', b'{"scanner_ready":"true"}',
            b'{"scanner_ready":1}', b'{"scanner_ready":true,"database_available":true}',
        ):
            with self.subTest(fallback=type(fallback).__name__), patch.object(monitor, "run", side_effect=[
                subprocess.TimeoutExpired(["synthetic-client"], 20), fallback,
            ]) as acquire:
                self.assertEqual(monitor.sample_dependencies({"image": "synthetic-image"}),
                                 {"database_available": False, "scanner_ready": False})
                self.assertEqual(acquire.call_count, 2)
                self.assertEqual([call.kwargs["timeout"] for call in acquire.call_args_list], [20, 4])


class DependencyProbeCleanup(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        state = patch.object(monitor, "STATE", Path(directory.name))
        state.start()
        self.addCleanup(state.stop)
        self.owner = "a" * 32
        self.name = "onesa-metrics-" + self.owner
        self.identifier = "b" * 64
        self.image = "synthetic-image"
        self.command = ["metrics.mjs"]
        self.row = {
            "id": self.identifier, "name": "/" + self.name, "owner": self.owner,
            "image": self.image, "entrypoint": ["node"], "command": self.command,
            "auto_remove": True, "read_only": True,
        }

    def result(self, *, row=None, code=0, out=None, error=b""):
        return SimpleNamespace(returncode=code, stdout=(json.dumps(row).encode()
                               if row is not None else out or b""), stderr=error)

    def cleanup(self):
        return monitor.cleanup_dependency_probe(self.name, self.owner, self.image, self.command)

    def test_interrupted_created_probe_is_removed_by_exact_id(self):
        with patch.object(monitor.subprocess, "run", side_effect=[
            self.result(row=self.row), self.result(out=self.identifier.encode()),
        ]) as execute:
            self.assertTrue(self.cleanup())
        inspect, remove = execute.call_args_list
        self.assertEqual(inspect.args[0][-1], self.name)
        self.assertIn(monitor.PROBE_INSPECT_FORMAT, inspect.args[0])
        self.assertEqual(remove.args[0], ["docker", "rm", "--force", self.identifier])
        self.assertEqual([x.kwargs["timeout"] for x in execute.call_args_list], [1, 1])
        self.assertNotIn(".Env", monitor.PROBE_INSPECT_FORMAT)

    def test_service_or_foreign_probe_identity_never_authorizes_removal(self):
        cases = [
            {"id": "short"}, {"name": "/onesa-portal-oracle-production-worker-1"},
            {"owner": "c" * 32}, {"image": "another-image"}, {"entrypoint": ["sh"]},
            {"command": ["jobs/worker.js"]}, {"auto_remove": False}, {"read_only": False},
        ]
        for changed in cases:
            with self.subTest(changed=changed), patch.object(monitor.subprocess, "run",
                    return_value=self.result(row={**self.row, **changed})) as execute:
                self.assertFalse(self.cleanup())
                self.assertEqual(execute.call_count, 1)
        with patch.object(monitor.subprocess, "run") as execute:
            self.assertFalse(monitor.cleanup_dependency_probe(
                "onesa-portal-oracle-production-worker-1", self.owner, self.image, self.command))
            execute.assert_not_called()

    def test_absence_without_a_positive_id_cannot_resolve_creation_custody(self):
        for message, expected in (
            (("Error: No such object: " + self.name).encode(), False),
            (("Error: No such container: " + self.name).encode(), False),
            (b"Cannot connect to the Docker daemon", False),
            (b"Error: No such container: unrelated-name", False),
            (b"permission denied", False),
        ):
            with self.subTest(expected=expected, message=message), patch.object(
                monitor.subprocess, "run", return_value=self.result(code=1, error=message)
            ) as execute:
                self.assertEqual(self.cleanup(), expected)
                self.assertEqual(execute.call_count, 1)

    def test_auto_remove_completion_race_is_accepted_only_for_the_inspected_id(self):
        for identifier, expected in ((self.identifier, True), ("c" * 64, False)):
            with self.subTest(expected=expected), patch.object(monitor.subprocess, "run", side_effect=[
                self.result(row=self.row),
                self.result(code=1, error=("Error: No such container: " + identifier).encode()),
            ]):
                self.assertEqual(self.cleanup(), expected)

    def test_malformed_or_failed_cleanup_remains_unresolved(self):
        for response in (
            self.result(out=b"not-json"), self.result(out=b"[]"),
            self.result(out=b"x" * 4097),
            subprocess.TimeoutExpired(["docker"], 1), OSError("private-provider-detail"),
        ):
            with self.subTest(response=type(response).__name__), patch.object(
                monitor.subprocess, "run", side_effect=[response]
            ) as execute:
                self.assertFalse(self.cleanup())
                self.assertEqual(execute.call_count, 1)
        with patch.object(monitor.subprocess, "run", side_effect=[
            self.result(row=self.row), subprocess.TimeoutExpired(["docker"], 1),
        ]):
            self.assertFalse(self.cleanup())

    def test_failed_invocation_owns_cleanup_before_a_distinct_fallback(self):
        rows = {}
        calls = []

        def execute(command, *, timeout, **_kwargs):
            calls.append(command)
            if command[:2] == ["docker", "run"]:
                name = command[command.index("--name") + 1]
                owner = command[command.index("--label") + 1].split("=", 1)[1]
                self.assertEqual(name, "onesa-metrics-" + owner)
                if command[-1] == "--scanner-only":
                    self.assertEqual(rows, {}, "First probe must be removed before the fallback starts")
                    return self.result(out=b'{"scanner_ready":true}')
                rows[name] = {**self.row, "name": "/" + name, "owner": owner}
                raise subprocess.TimeoutExpired(command, timeout)
            if command[:2] == ["docker", "inspect"]:
                return self.result(row=rows[command[-1]])
            self.assertEqual(command, ["docker", "rm", "--force", self.identifier])
            rows.clear()
            return self.result(out=self.identifier.encode())

        with patch.object(monitor.subprocess, "run", side_effect=execute):
            self.assertEqual(monitor.sample_dependencies({"image": self.image}),
                             {"database_available": False, "scanner_ready": True})
        self.assertEqual([c[1] for c in calls], ["run", "inspect", "rm", "run"])
        self.assertNotEqual(calls[0][4], calls[-1][4])

    def test_unknown_cleanup_does_not_start_another_probe_or_report_success(self):
        with patch.object(monitor, "run", side_effect=subprocess.TimeoutExpired(["docker"], 20)) as acquire, \
             patch.object(monitor, "cleanup_dependency_probe", return_value=False):
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), {
                "database_available": False, "scanner_ready": False,
                "dependency_probe_cleanup_failed": True,
            })
            self.assertEqual(acquire.call_count, 1)
            self.assertIsNotNone(monitor.read_dependency_probe())
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), {
                "database_available": False, "scanner_ready": False,
                "dependency_probe_cleanup_failed": True,
            })
            self.assertEqual(acquire.call_count, 1, "Future ticks must not accumulate unresolved probes")

    def test_late_daemon_registration_remains_owned_across_timer_ticks(self):
        calls = []
        current = None
        visible = False
        recovered = False

        def execute(command, *, timeout, **_kwargs):
            nonlocal current, recovered
            calls.append(command)
            if command[:2] == ["docker", "run"]:
                if recovered:
                    return self.result(out=json.dumps(DEPENDENCY_SUCCESS).encode())
                name = command[command.index("--name") + 1]
                owner = command[command.index("--label") + 1].split("=", 1)[1]
                current = {**self.row, "name": "/" + name, "owner": owner}
                raise subprocess.TimeoutExpired(command, timeout)
            if command[:2] == ["docker", "inspect"]:
                self.assertEqual(command[-1], current["name"].removeprefix("/"))
                if visible:
                    return self.result(row=current)
                return self.result(code=1, error=("Error: No such object: " + command[-1]).encode())
            if command[:2] == ["docker", "ps"]:
                return self.result()
            self.assertEqual(command, ["docker", "rm", "--force", self.identifier])
            recovered = True
            return self.result(out=self.identifier.encode())

        with patch.object(monitor.subprocess, "run", side_effect=execute):
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_cleanup_failed"])
            pending = monitor.read_dependency_probe()
            self.assertIsNotNone(pending)
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_cleanup_failed"])
            self.assertEqual(monitor.read_dependency_probe(), pending)
            self.assertTrue(monitor.dependency_probe_absence_marker().exists())
            visible = True
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_recovery_only"])
            self.assertIsNone(monitor.read_dependency_probe())
            self.assertFalse(monitor.dependency_probe_absence_marker().exists())
            self.assertEqual([command[1] for command in calls],
                             ["run", "inspect", "inspect", "inspect", "ps", "inspect", "rm"])
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), DEPENDENCY_SUCCESS)
        self.assertEqual(calls[-1][1], "run")
        self.assertNotEqual(calls[-1][4], calls[0][4])
        self.assertEqual(list(monitor.STATE.glob("dependency-probe.released-*")), [])

    def test_fifo_pending_marker_is_refused_without_blocking_or_docker(self):
        path = monitor.dependency_probe_marker()
        os.mkfifo(path, 0o600)
        with patch.object(monitor, "run") as acquire, \
             patch.object(monitor, "cleanup_dependency_probe") as cleanup:
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_cleanup_failed"])
            acquire.assert_not_called()
            cleanup.assert_not_called()

    def test_interrupted_intent_recovers_only_its_retained_probe_before_future_sampling(self):
        pending = {"schema_version": 1, "name": self.name, "owner": self.owner,
                   "image": self.image, "command": self.command}
        monitor.retain_dependency_probe(pending)
        self.assertEqual(monitor.dependency_probe_marker().stat().st_mode & 0o777, 0o600)
        with patch.object(monitor, "cleanup_dependency_probe", return_value=True) as cleanup, \
             patch.object(monitor, "run", return_value=json.dumps(DEPENDENCY_SUCCESS).encode()) as acquire:
            self.assertEqual(monitor.sample_dependencies({"image": "new-synthetic-image"}), {
                "database_available": False, "scanner_ready": False,
                "dependency_probe_recovery_only": True,
            })
            cleanup.assert_called_once_with(self.name, self.owner, self.image, self.command)
            acquire.assert_not_called()
            self.assertIsNone(monitor.read_dependency_probe())
            self.assertEqual(monitor.sample_dependencies({"image": "new-synthetic-image"}), DEPENDENCY_SUCCESS)
            self.assertEqual(acquire.call_count, 1)
            self.assertIsNone(monitor.read_dependency_probe())

    def test_changed_or_aliased_pending_custody_never_executes_docker(self):
        path = monitor.dependency_probe_marker()
        pending = {"schema_version": 1, "name": self.name, "owner": self.owner,
                   "image": self.image, "command": self.command}
        monitor.retain_dependency_probe(pending)
        with self.assertRaises(FileExistsError):
            monitor.retain_dependency_probe(pending)
        with self.assertRaises(monitor.ProbeCleanupFailed):
            monitor.clear_dependency_probe({**pending, "image": "another-image"})
        original = path.read_bytes()
        with patch.object(monitor, "run") as acquire, patch.object(monitor, "cleanup_dependency_probe") as cleanup:
            path.write_bytes(b"malformed-private-state")
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_cleanup_failed"])
            path.unlink()
            other = monitor.STATE / "unrelated.json"
            other.write_bytes(original)
            path.symlink_to(other)
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_cleanup_failed"])
            acquire.assert_not_called()
            cleanup.assert_not_called()

    def test_concurrent_observer_cannot_clean_up_an_active_invocation(self):
        pending = {"schema_version": 1, "name": self.name, "owner": self.owner,
                   "image": self.image, "command": self.command}
        with monitor.dependency_probe_lock():
            monitor.retain_dependency_probe(pending)
            with patch.object(monitor, "run") as acquire, \
                 patch.object(monitor, "cleanup_dependency_probe") as cleanup:
                result = monitor.sample_dependencies({"image": self.image})
                self.assertEqual(result, {"database_available": False, "scanner_ready": False,
                                          "dependency_probe_busy": True})
                acquire.assert_not_called()
                cleanup.assert_not_called()
        with patch.object(monitor, "run") as acquire, \
             patch.object(monitor, "cleanup_dependency_probe", return_value=True):
            self.assertTrue(monitor.sample_dependencies({"image": self.image})["dependency_probe_recovery_only"])
            acquire.assert_not_called()

    def record_id(self, raw=None, mode=0o600):
        path = monitor.dependency_probe_id_path(self.owner)
        path.write_bytes(self.identifier.encode() if raw is None else raw)
        path.chmod(mode)
        return path

    def test_invocation_asks_docker_to_record_its_container_id(self):
        def acquire(command, *, timeout):
            owner = command[command.index("--label") + 1].split("=", 1)[1]
            path = Path(command[command.index("--cidfile") + 1])
            self.assertEqual(path, monitor.STATE / ("dependency-probe." + owner + ".cid"))
            self.assertFalse(path.exists(), "Docker refuses an ID file that already exists")
            self.assertLess(command.index("--cidfile"), command.index("--entrypoint"))
            self.assertEqual(command[command.index("--cpus") + 1], monitor.PROBE_CPUS)
            path.write_bytes(self.identifier.encode())
            path.chmod(0o600)
            return json.dumps(DEPENDENCY_SUCCESS).encode()

        with patch.object(monitor, "run", side_effect=acquire):
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), DEPENDENCY_SUCCESS)
        self.assertEqual([p.name for p in monitor.STATE.iterdir()], ["dependency-probe.lock"])

    def test_finished_reading_survives_a_slow_container_removal(self):
        """The client printed its result, then `--rm` outlasted the deadline."""
        for value in (DEPENDENCY_SUCCESS, {"database_available": False, "scanner_ready": True}):
            with self.subTest(value=value):
                calls = []

                def execute(command, *, timeout, **_kwargs):
                    calls.append(command[1])
                    if command[1] == "run":
                        self.owner = command[command.index("--label") + 1].split("=", 1)[1]
                        self.name = "onesa-metrics-" + self.owner
                        self.record_id()
                        raise subprocess.TimeoutExpired(
                            command, timeout, output=json.dumps(value).encode() + b"\n")
                    # The daemon is still removing it and does not answer in time.
                    raise subprocess.TimeoutExpired(command, timeout)

                with patch.object(monitor.subprocess, "run", side_effect=execute):
                    self.assertEqual(monitor.sample_dependencies({"image": self.image}), value)
                self.assertEqual(calls, ["run", "inspect"], "A finished reading needs no fallback")
                self.assertEqual(monitor.read_dependency_probe()["owner"], self.owner)

                # One minute later Docker has removed it: one tick settles custody.
                result, calls = self.tick(60)
                self.assertEqual(result, {"database_available": False, "scanner_ready": False,
                                          "dependency_probe_recovery_only": True})
                self.assertEqual(calls, ["inspect", "inspect", "ps"])
                self.assertEqual([p.name for p in monitor.STATE.iterdir()], ["dependency-probe.lock"])
                with patch.object(monitor, "run",
                                  return_value=json.dumps(DEPENDENCY_SUCCESS).encode()):
                    self.assertEqual(monitor.sample_dependencies({"image": self.image}), DEPENDENCY_SUCCESS)

    def test_finished_reading_is_kept_when_cleanup_succeeds_at_once(self):
        raw = json.dumps(DEPENDENCY_SUCCESS).encode()
        with patch.object(monitor, "run", side_effect=subprocess.TimeoutExpired(
                ["docker"], 20, output=raw)) as acquire, \
             patch.object(monitor, "cleanup_dependency_probe", return_value=True):
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), DEPENDENCY_SUCCESS)
            self.assertEqual(acquire.call_count, 1)
        self.assertIsNone(monitor.read_dependency_probe())

    def test_only_a_complete_reading_from_a_timed_out_client_is_accepted(self):
        full = json.dumps(DEPENDENCY_SUCCESS).encode()
        for error in (
            subprocess.TimeoutExpired(["docker"], 20),
            subprocess.TimeoutExpired(["docker"], 20, output=b""),
            subprocess.TimeoutExpired(["docker"], 20, output=full[:-1]),
            subprocess.TimeoutExpired(["docker"], 20, output=full + full),
            subprocess.TimeoutExpired(["docker"], 20, output=b'{"scanner_ready":true}'),
            subprocess.TimeoutExpired(["docker"], 20, output=full.replace(b"}", b',"detail":"x"}')),
            ValueError("Private metric acquisition failed"), OSError("private-provider-detail"),
        ):
            with self.subTest(error=repr(error)), \
                 patch.object(monitor, "run", side_effect=error) as acquire, \
                 patch.object(monitor, "cleanup_dependency_probe", return_value=False):
                self.assert_held(monitor.sample_dependencies({"image": self.image}))
                self.assertEqual(acquire.call_count, 1)
                self.assertIsNotNone(monitor.read_dependency_probe())
                monitor.dependency_probe_marker().unlink()
        # The scanner-only client is held to its own single-field shape.
        scanner_only = ["metrics.mjs", "--scanner-only"]
        for raw, expected in ((b'{"scanner_ready":true}', b'{"scanner_ready":true}'), (full, None)):
            self.assertEqual(monitor.completed_probe_output(
                subprocess.TimeoutExpired(["docker"], 4, output=raw), scanner_only), expected)

    def test_a_real_client_that_outlives_its_deadline_still_yields_its_output(self):
        # subprocess.run hands over what the killed client had already printed.
        client = ["sh", "-c", 'printf "%s\\n" "$1"; exec sleep 30', "client", json.dumps(DEPENDENCY_SUCCESS)]
        with self.assertRaises(subprocess.TimeoutExpired) as raised:
            monitor.run(client, timeout=2)
        self.assertEqual(monitor.dependency_metrics(
            monitor.completed_probe_output(raised.exception, self.command)), DEPENDENCY_SUCCESS)

    def test_created_probe_still_present_or_unanswered_keeps_custody(self):
        present = self.result(out=(self.identifier + "\n").encode())
        cases = {
            "refused identity": {"row": {**self.row, "auto_remove": False}, "inspect": present},
            "present by label": {"labelled": present},
            "daemon timeout": {"inspect": subprocess.TimeoutExpired(["docker"], 1)},
            "daemon error": {"labelled": self.result(code=1, error=b"Cannot connect")},
        }
        for case, responses in cases.items():
            with self.subTest(case=case):
                pending = self.retain_pending(self.WINDOW + 120)
                path = self.record_id()
                self.assert_held(self.tick(0, **responses)[0])
                self.assertEqual(monitor.read_dependency_probe(), pending)
                self.assertTrue(path.exists())
                self.assertIsNone(self.absence())
                self.assertTrue(self.tick(60)[0]["dependency_probe_recovery_only"])
                self.assertFalse(path.exists())
                self.assertIsNone(monitor.read_dependency_probe())

    def test_unproven_container_id_still_waits_for_the_whole_window(self):
        for case, raw, mode in (
            ("empty", b"", 0o600), ("partial", b"b" * 63, 0o600), ("not an ID", b"g" * 64, 0o600),
            ("trailing data", b"b" * 64 + b"\nmore", 0o600), ("shared mode", b"b" * 64, 0o644),
            ("another invocation", None, 0o600), ("symlink", None, 0o600),
        ):
            with self.subTest(case=case):
                pending = self.retain_pending(60)
                path = monitor.dependency_probe_id_path(self.owner)
                other = monitor.dependency_probe_id_path("c" * 32)
                other.write_bytes(self.identifier.encode())
                other.chmod(0o600)
                if raw is not None:
                    self.record_id(raw, mode)
                elif case == "symlink":
                    path.symlink_to(other)
                self.assertFalse(monitor.dependency_probe_created(pending))
                self.assert_held(self.tick(0)[0])
                self.assert_held(self.tick(self.WINDOW - 1)[0])
                self.assertTrue(self.tick(self.WINDOW)[0]["dependency_probe_released_absent"])
                self.assertFalse(path.exists() or path.is_symlink())
                self.assertTrue(other.exists(), "Another invocation's ID is never touched")
                for name in self.released():
                    (monitor.STATE / name).unlink()

    WINDOW = monitor.PROBE_ABSENCE_WINDOW_SECONDS
    # Whole seconds keep recorded ISO times exact, so window edges are not flaky.
    BASE = float(int(time.time()))

    def retain_pending(self, age):
        pending = {"schema_version": 1, "name": self.name, "owner": self.owner,
                   "image": self.image, "command": self.command}
        monitor.retain_dependency_probe(pending)
        moment = self.BASE - age
        os.utime(monitor.dependency_probe_marker(), (moment, moment))
        return pending

    def absent(self, name=None):
        return self.result(code=1, out=b"\n", error=(
            "Error response from daemon: No such container: " + (name or self.name)).encode())

    def docker(self, *, row=None, inspect=None, labelled=None, calls=None):
        """Docker 29 replies: nothing is registered unless a case says otherwise."""
        def execute(command, *, timeout, **_kwargs):
            if calls is not None:
                calls.append(command)
            self.assertEqual(timeout, monitor.PROBE_CLEANUP_COMMAND_SECONDS)
            if command[:2] == ["docker", "inspect"] and monitor.PROBE_INSPECT_FORMAT in command:
                self.assertEqual(command[-1], self.name)
                return self.result(row=row) if row is not None else self.absent()
            if command[:2] == ["docker", "rm"]:
                # Removal only ever names the exact ID read from the cleanup inspection.
                self.assertIsNotNone(row)
                self.assertEqual(command, ["docker", "rm", "--force", row["id"]])
                return self.result(out=row["id"].encode())
            if command[:2] == ["docker", "inspect"]:
                self.assertEqual(command, ["docker", "inspect", "--type=container",
                                           "--format", "{{.Id}}", self.name])
                response = inspect or self.absent()
            else:
                self.assertEqual(command, [
                    "docker", "ps", "--all", "--quiet", "--no-trunc", "--filter",
                    "label=" + monitor.PROBE_OWNER_LABEL + "=" + self.owner,
                ])
                response = labelled or self.result()
            if isinstance(response, BaseException):
                raise response
            return response
        return execute

    def tick(self, offset, **responses):
        """One recovery tick at BASE + offset; it never starts a probe."""
        calls = []
        with patch.object(monitor.time, "time", return_value=self.BASE + offset), \
             patch.object(monitor.subprocess, "run", side_effect=self.docker(calls=calls, **responses)), \
             patch.object(monitor, "run") as acquire:
            result = monitor.sample_dependencies({"image": self.image})
            acquire.assert_not_called()
        return result, [c[1] for c in calls]

    def absence(self):
        path = monitor.dependency_probe_absence_marker()
        return json.loads(path.read_bytes()) if path.exists() else None

    def released(self):
        return sorted(p.name for p in monitor.STATE.glob("dependency-probe.released-*"))

    def assert_held(self, result):
        self.assertEqual(result, {"database_available": False, "scanner_ready": False,
                                  "dependency_probe_cleanup_failed": True})

    def test_absence_shorter_than_the_window_keeps_the_hold(self):
        # Even a record stuck for days waits a full window from its first absence.
        for age in (60, 8 * 86400):
            with self.subTest(age=age):
                pending = self.retain_pending(age)
                result, calls = self.tick(0)
                self.assert_held(result)
                self.assertEqual(calls, ["inspect", "inspect", "ps"])
                self.assertEqual(self.absence(), {"schema_version": 1, "owner": self.owner,
                                                  "first_absent_at": monitor.utc_moment(self.BASE)})
                path = monitor.dependency_probe_absence_marker()
                self.assertEqual(path.stat().st_mode & 0o777, 0o600)
                recorded = path.read_bytes()
                for offset in (60, self.WINDOW - 1):
                    result, calls = self.tick(offset)
                    self.assert_held(result)
                    self.assertEqual(calls, ["inspect", "inspect", "ps"])
                    self.assertEqual(path.read_bytes(), recorded, "Later ticks never move the first absence")
                self.assertEqual(monitor.read_dependency_probe(), pending)
                self.assertEqual(self.released(), [])
                monitor.dependency_probe_marker().unlink()
                path.unlink()

    def test_absence_across_the_window_clears_custody_and_records_a_private_event(self):
        self.assertGreaterEqual(self.WINDOW, 10 * 60, "Release needs absence across ten minutes")
        pending = self.retain_pending(8 * 86400)
        self.assert_held(self.tick(0)[0])
        result, calls = self.tick(self.WINDOW)
        self.assertEqual(result, {
            "database_available": False, "scanner_ready": False,
            "dependency_probe_recovery_only": True, "dependency_probe_released_absent": True,
        })
        self.assertEqual(calls, ["inspect", "inspect", "ps"])
        self.assertIsNone(monitor.read_dependency_probe())
        self.assertIsNone(self.absence())
        event_path = monitor.STATE / ("dependency-probe.released-" + self.owner + ".json")
        self.assertEqual(self.released(), [event_path.name])
        self.assertEqual(event_path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(json.loads(event_path.read_bytes()), {
            "event": "dependency_probe_released_absent", "schema_version": 1,
            "record": pending,
            "record_written_at": monitor.utc_moment(self.BASE - 8 * 86400),
            "first_absent_at": monitor.utc_moment(self.BASE),
            "released_at": monitor.utc_moment(self.BASE + self.WINDOW),
            "absence_window_seconds": self.WINDOW,
        })
        self.assertEqual(sorted(p.name for p in monitor.STATE.iterdir() if p.suffix == ".tmp"), [])
        with patch.object(monitor, "run", return_value=json.dumps(DEPENDENCY_SUCCESS).encode()) as acquire:
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), DEPENDENCY_SUCCESS)
            self.assertEqual(acquire.call_count, 1)
        self.assertEqual(self.released(), [event_path.name])

    def test_container_that_appears_during_the_window_is_removed_only_by_exact_id(self):
        row = {**self.row, "id": "e" * 64}
        self.retain_pending(60)
        self.assert_held(self.tick(0)[0])
        result, calls = self.tick(120, row=row)
        self.assertEqual(result, {"database_available": False, "scanner_ready": False,
                                  "dependency_probe_recovery_only": True})
        self.assertEqual(calls, ["inspect", "rm"])
        self.assertIsNone(monitor.read_dependency_probe())
        self.assertIsNone(self.absence())
        self.assertEqual(self.released(), [])

    def test_sighting_that_is_not_removable_restarts_the_window_without_removal(self):
        # The name registers with an identity cleanup refuses; nothing is removed
        # and the earlier absence no longer counts towards release.
        foreign = {**self.row, "auto_remove": False}
        present = self.result(out=(self.identifier + "\n").encode())
        pending = self.retain_pending(60)
        self.assert_held(self.tick(0)[0])
        for offset in (120, self.WINDOW, self.WINDOW + 60):
            result, calls = self.tick(offset, row=foreign, inspect=present)
            self.assert_held(result)
            self.assertEqual(calls, ["inspect", "inspect"])
            self.assertIsNone(self.absence())
        result, calls = self.tick(self.WINDOW + 120)
        self.assert_held(result)
        self.assertEqual(self.absence()["first_absent_at"], monitor.utc_moment(self.BASE + self.WINDOW + 120))
        self.assert_held(self.tick(2 * self.WINDOW + 119)[0])
        self.assertEqual(self.tick(2 * self.WINDOW + 120)[0]["dependency_probe_released_absent"], True)
        self.assertIsNone(monitor.read_dependency_probe())
        self.assertEqual(json.loads((monitor.STATE / self.released()[0]).read_bytes())["record"], pending)

    def test_future_dated_record_keeps_the_hold_without_absence_queries(self):
        pending = self.retain_pending(-3600)
        result, calls = self.tick(0)
        self.assert_held(result)
        self.assertEqual(calls, ["inspect"])
        self.assertIsNone(self.absence())
        self.assertEqual(monitor.read_dependency_probe(), pending)

    def test_invalid_absence_time_restarts_the_window(self):
        def write(raw, mode=0o600):
            descriptor = os.open(monitor.dependency_probe_absence_marker(),
                                 os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(raw)
            os.chmod(monitor.dependency_probe_absence_marker(), mode)

        def stamp(offset, **changes):
            return json.dumps({"schema_version": 1, "owner": self.owner,
                               "first_absent_at": monitor.utc_moment(self.BASE + offset), **changes}).encode()

        cases = {
            "malformed": lambda: write(b"not-json"),
            "foreign owner": lambda: write(stamp(-self.WINDOW - 60, owner="c" * 32)),
            "before the record": lambda: write(stamp(-2 * self.WINDOW)),
            "future": lambda: write(stamp(3600)),
            "naive time": lambda: write(stamp(0, first_absent_at="2026-12-20T00:00:00")),
            "extra field": lambda: write(stamp(-self.WINDOW - 60, observations=99)),
            "shared mode": lambda: write(stamp(-self.WINDOW - 60), 0o644),
            "symlink": lambda: monitor.dependency_probe_absence_marker().symlink_to(
                monitor.STATE / "elsewhere.json"),
        }
        (monitor.STATE / "elsewhere.json").write_bytes(stamp(-self.WINDOW - 60))
        for case, prepare in cases.items():
            with self.subTest(case=case):
                pending = self.retain_pending(self.WINDOW + 120)
                prepare()
                self.assert_held(self.tick(0)[0])
                self.assertEqual(self.absence(), {"schema_version": 1, "owner": self.owner,
                                                  "first_absent_at": monitor.utc_moment(self.BASE)})
                self.assertFalse(monitor.dependency_probe_absence_marker().is_symlink())
                self.assertEqual(monitor.read_dependency_probe(), pending)
                self.assertEqual(self.released(), [])
                monitor.dependency_probe_marker().unlink()
                monitor.dependency_probe_absence_marker().unlink()

    def test_ambiguous_docker_answers_keep_custody(self):
        identifier = ("c" * 64 + "\n").encode()
        unknown = {
            "daemon unreachable": {"inspect": self.result(code=1, error=(
                b"Cannot connect to the Docker daemon at unix:///var/run/docker.sock."))},
            "permission denied": {"inspect": self.result(code=1, error=b"permission denied")},
            "another name": {"inspect": self.absent("onesa-metrics-" + "d" * 32)},
            "unexpected inspect output": {"inspect": self.result(code=1, out=b"[{}]", error=(
                "Error response from daemon: No such container: " + self.name).encode())},
            "inspect timeout": {"inspect": subprocess.TimeoutExpired(["docker"], 1)},
            "inspect os error": {"inspect": OSError("private-provider-detail")},
            "label daemon error": {"labelled": self.result(code=1, error=b"Cannot connect")},
            "label warning": {"labelled": self.result(error=b"WARNING: unexpected")},
            "label timeout": {"labelled": subprocess.TimeoutExpired(["docker"], 1)},
        }
        present = {
            "present by name": {"inspect": self.result(out=identifier)},
            "present by label": {"labelled": self.result(out=identifier)},
        }
        for case, responses in {**unknown, **present}.items():
            with self.subTest(case=case):
                # The window has already passed: only this tick's answer decides.
                pending = self.retain_pending(self.WINDOW + 120)
                monitor.retain_dependency_probe_absence(pending, self.BASE - self.WINDOW - 60)
                recorded = monitor.dependency_probe_absence_marker().read_bytes()
                self.assert_held(self.tick(0, **responses)[0])
                self.assertEqual(monitor.read_dependency_probe(), pending)
                self.assertEqual(self.released(), [])
                if case in present:
                    self.assertIsNone(self.absence(), "A sighting restarts the window")
                else:
                    self.assertEqual(monitor.dependency_probe_absence_marker().read_bytes(), recorded,
                                     "An unknown answer neither releases nor moves the window")
                    monitor.dependency_probe_absence_marker().unlink()
                monitor.dependency_probe_marker().unlink()

    def test_concurrent_lock_holder_prevents_release(self):
        pending = self.retain_pending(self.WINDOW + 120)
        monitor.retain_dependency_probe_absence(pending, self.BASE - self.WINDOW - 60)
        with monitor.dependency_probe_lock(), \
             patch.object(monitor.subprocess, "run") as execute, \
             patch.object(monitor, "run") as acquire:
            self.assertEqual(monitor.sample_dependencies({"image": self.image}), {
                "database_available": False, "scanner_ready": False,
                "dependency_probe_busy": True,
            })
            execute.assert_not_called()
            acquire.assert_not_called()
        self.assertEqual(monitor.read_dependency_probe(), pending)
        self.assertIsNotNone(self.absence())
        self.assertEqual(self.released(), [])

    def test_existing_event_is_never_replaced(self):
        event_path = monitor.STATE / ("dependency-probe.released-" + self.owner + ".json")
        other = {"event": "dependency_probe_released_absent", "record": {"owner": "c" * 32}}
        for case, raw, mode in (
            ("unreadable", b"earlier-record", 0o644),
            ("another record", json.dumps(other).encode(), 0o600),
        ):
            with self.subTest(case=case):
                pending = self.retain_pending(self.WINDOW + 120)
                monitor.retain_dependency_probe_absence(pending, self.BASE - self.WINDOW - 60)
                event_path.write_bytes(raw)
                event_path.chmod(mode)
                self.assert_held(self.tick(0)[0])
                self.assertEqual(event_path.read_bytes(), raw)
                self.assertEqual(monitor.read_dependency_probe(), pending)
                self.assertEqual([p.name for p in monitor.STATE.iterdir() if p.suffix == ".tmp"], [])
                for path in (event_path, monitor.dependency_probe_marker(),
                             monitor.dependency_probe_absence_marker()):
                    path.unlink()

    def test_interrupted_release_is_completed_from_its_own_event(self):
        pending = self.retain_pending(self.WINDOW + 120)
        monitor.retain_dependency_probe_absence(pending, self.BASE - self.WINDOW - 60)
        event_path = monitor.STATE / ("dependency-probe.released-" + self.owner + ".json")
        earlier = json.dumps({"event": "dependency_probe_released_absent", "schema_version": 1,
                              "record": pending, "released_at": "earlier"}).encode()
        descriptor = os.open(event_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(earlier)
        result, calls = self.tick(0)
        self.assertTrue(result["dependency_probe_released_absent"])
        self.assertEqual(event_path.read_bytes(), earlier, "The earlier event is kept as written")
        self.assertIsNone(monitor.read_dependency_probe())
        self.assertIsNone(self.absence())

    def test_absence_ticks_stay_within_the_service_deadline(self):
        """A recovery tick replaces the probe path; it never adds to the 60 s budget."""
        # The failed-probe path the documented worst case (57 of 60 s) already
        # includes, derived from exercised I/O: both clients time out and each is
        # removed by exact ID.
        timeouts = []
        rows = {}

        def acquire(command, *, timeout):
            timeouts.append(timeout)
            name = command[command.index("--name") + 1]
            owner = command[command.index("--label") + 1].split("=", 1)[1]
            fallback = ["--scanner-only"] if command[-1] == "--scanner-only" else []
            rows[name] = {**self.row, "name": "/" + name, "owner": owner,
                          "command": ["metrics.mjs", *fallback]}
            raise subprocess.TimeoutExpired(command, timeout)

        def cleanup(command, *, timeout, **_kwargs):
            timeouts.append(timeout)
            if command[1] == "inspect":
                return self.result(row=rows[command[-1]])
            return self.result(out=self.identifier.encode())

        with patch.object(monitor, "run", side_effect=acquire), \
             patch.object(monitor.subprocess, "run", side_effect=cleanup):
            self.assertEqual(monitor.sample_dependencies({"image": self.image}),
                             {"database_available": False, "scanner_ready": False})
        probe_path = sum(timeouts)
        self.assertEqual(probe_path, 20 + monitor.SCANNER_FALLBACK_SECONDS
                         + 4 * monitor.PROBE_CLEANUP_COMMAND_SECONDS)

        # Every recovery phase, with each Docker answer arriving at its full
        # one-second limit: first absence, inside the window, release, and a
        # daemon that times out.
        self.retain_pending(60)
        recovery = []
        for offset, responses in (
            (0, {}), (60, {}),
            (120, {"labelled": subprocess.TimeoutExpired(["docker"], 1)}),
            (self.WINDOW, {}),
        ):
            calls = []
            with patch.object(monitor.time, "time", return_value=self.BASE + offset), \
                 patch.object(monitor.subprocess, "run",
                              side_effect=self.docker(calls=calls, **responses)), \
                 patch.object(monitor, "run") as probe:
                monitor.sample_dependencies({"image": self.image})
                probe.assert_not_called()
            recovery.append(len(calls) * monitor.PROBE_CLEANUP_COMMAND_SECONDS)
        self.assertIsNone(monitor.read_dependency_probe())
        self.assertEqual(max(recovery), 3 * monitor.PROBE_CLEANUP_COMMAND_SECONDS)
        self.assertLess(max(recovery), probe_path)
        service = configparser.ConfigParser()
        service.read(Path(monitor.__file__).parent / "onesa-portal-monitor.service")
        self.assertEqual(service.getfloat("Service", "TimeoutStartSec"), 60)


class BackendMonitoring(unittest.TestCase):
    def test_backup_freshness_window_is_bounded_and_configurable(self):
        self.assertEqual(monitor.backup_max_age({}), 7200)
        self.assertEqual(monitor.backup_max_age({"backup_max_age_seconds": 33 * 86400}), 33 * 86400)
        for invalid in (60, 36 * 86400, "2851200", 7200.0, True, None):
            with self.assertRaises(ValueError):
                monitor.backup_max_age({"backup_max_age_seconds": invalid})
        metrics = {
            "worker_required": True, "worker_healthy": True, "signature_current": True,
            "backup_failed": False, "backup_age_seconds": 3 * 86400, "disk_used_percent": 20,
            "memory_available_bytes": 2**30, "worker_restart_count": 0,
            "previous_restart_count": 0, "scanner_ready": True, "database_available": True,
        }
        self.assertTrue(monitor.evaluate(metrics)["backup-failed"])
        widened = {**metrics, "backup_max_age_seconds": 33 * 86400}
        self.assertFalse(monitor.evaluate(widened)["backup-failed"])
        self.assertTrue(monitor.evaluate({**widened, "backup_age_seconds": 34 * 86400})["backup-failed"])
        self.assertTrue(monitor.evaluate({**widened, "backup_failed": True})["backup-failed"])

    def test_dependency_probe_joins_only_the_workers_private_database_network(self):
        attached = {"NetworkSettings": {"Networks": {
            "onesa-portal-oracle-production_worker_egress": {},
            "onesa-portal-database-production": {},
        }}}
        self.assertEqual(monitor.database_network(attached), ("--network", "onesa-portal-database-production"))
        for worker in ({}, {"NetworkSettings": {"Networks": {"bridge": {}}}}, {"NetworkSettings": None}):
            self.assertEqual(monitor.database_network(worker), ())
        ca = {"Type": "bind", "Source": "/etc/onesa/production-databases/portal/server.crt",
              "Destination": "/run/onesa/portal-db-ca.crt", "RW": False}
        attached = {**attached, "Mounts": [
            {"Type": "volume", "Source": "/var/lib/docker/volumes/socket/_data",
             "Destination": "/run/onesa-scanner", "RW": False}, ca]}
        self.assertEqual(monitor.database_network(attached), (
            "--network", "onesa-portal-database-production",
            "-v", "/etc/onesa/production-databases/portal/server.crt:/run/onesa/portal-db-ca.crt:ro",
        ))
        # Only the worker's own read-only CA bind mount under /etc/onesa is reused.
        for unsafe in ({**ca, "RW": True}, {**ca, "Type": "volume"}, {**ca, "Source": "/root/server.crt"},
                       {**ca, "Source": "/etc/onesa/../shadow"}, {**ca, "Destination": "/run/other.crt"},
                       {**ca, "Source": "/etc/onesa/a.crt:/etc/passwd"}):
            self.assertEqual(
                monitor.database_network({**attached, "Mounts": [unsafe]}),
                ("--network", "onesa-portal-database-production"),
            )
        commands = []

        def acquire(command, timeout):
            commands.append(command)
            return json.dumps(DEPENDENCY_SUCCESS).encode()

        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(monitor, "STATE", Path(directory)),
            patch.object(monitor, "run", side_effect=acquire),
        ):
            os.chmod(directory, 0o700)
            self.assertEqual(
                monitor.sample_dependencies({"image": "synthetic-image"}, monitor.database_network(attached)),
                DEPENDENCY_SUCCESS,
            )
        command = commands[0]
        self.assertEqual(command[command.index("--network") + 1], "onesa-portal-database-production")
        self.assertIn("/etc/onesa/production-databases/portal/server.crt:/run/onesa/portal-db-ca.crt:ro", command)
        self.assertLess(command.index("--network"), command.index("--entrypoint"))
        self.assertEqual(command.count("--network"), 1)
        self.assertEqual(command[command.index("--entrypoint") + 2:], ["synthetic-image", "metrics.mjs"])

    def test_optional_monitor_only_samples_backends_when_enabled(self):
        original_read = Path.read_text

        def read(path, *args, **kwargs):
            if str(path) == "/proc/meminfo":
                return "MemAvailable: 1048576 kB\n"
            return original_read(path, *args, **kwargs)

        def acquire(command, timeout=35):
            if command[1] == "inspect":
                return json.dumps(
                    [{"Name": "/synthetic-scanner", "RestartCount": 0}]
                ).encode()
            if command[1] == "exec":
                return b""
            return json.dumps(DEPENDENCY_SUCCESS).encode()

        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(monitor, "STATE", Path(directory)),
            patch.object(monitor.Path, "read_text", read),
            patch.object(
                monitor.shutil,
                "disk_usage",
                return_value=SimpleNamespace(used=20, total=100),
            ),
            patch.object(monitor, "run", side_effect=acquire),
            patch.object(
                monitor, "sample_backends", return_value={"backend_api_healthy": True}
            ) as backends,
        ):
            monitor.sample({"worker_required": True, "image": "synthetic-image"})
            backends.assert_not_called()
            monitor.sample(
                {
                    "worker_required": True,
                    "image": "synthetic-image",
                    "backend_monitoring_enabled": True,
                }
            )
            backends.assert_called_once_with({})

    def test_retried_probes_overlap_database_read_and_fit_delivery_deadline(self):
        for database_failure, scanner_fallback in ((False, None), (True, True), (True, False), (True, None)):
            with self.subTest(database_failure=database_failure, scanner_fallback=scanner_fallback):
                database_started = threading.Event()
                probe_started = threading.Event()
                probes_started = threading.Barrier(len(monitor.BACKENDS))
                serial_timeouts = []
                database_timeouts = []
                fallback_timeouts = []
                cleanup_timeouts = []
                probe_containers = {}
                inspect_timeouts = []
                probe_timeouts = {
                    value["url"]: [] for value in monitor.BACKENDS.values()
                }
                delivery_timeouts = []
                original_read = Path.read_text

                def read(path, *args, **kwargs):
                    if str(path) == "/proc/meminfo":
                        return "MemAvailable: 1048576 kB\n"
                    return original_read(path, *args, **kwargs)

                def acquire(command, timeout):
                    if command[1] == "run":
                        name = command[command.index("--name") + 1]
                        owner = command[command.index("--label") + 1].split("=", 1)[1]
                        probe_containers[name] = {
                            "id": "a" * 64, "name": "/" + name, "owner": owner,
                            "image": "synthetic-image", "entrypoint": ["node"],
                            "command": ["metrics.mjs"] + (["--scanner-only"] if command[-1] == "--scanner-only" else []),
                            "auto_remove": True, "read_only": True,
                        }
                        if command[-1] == "--scanner-only":
                            fallback_timeouts.append(timeout)
                            if scanner_fallback is None:
                                raise subprocess.TimeoutExpired(command, timeout)
                            return json.dumps({"scanner_ready": scanner_fallback}).encode()
                        database_timeouts.append(timeout)
                        database_started.set()
                        self.assertTrue(
                            probe_started.wait(2),
                            "Public probing must start while database acquisition waits",
                        )
                        if database_failure:
                            raise subprocess.TimeoutExpired(command, timeout)
                        return json.dumps(DEPENDENCY_SUCCESS).encode()
                    serial_timeouts.append(timeout)
                    if command[1] == "inspect":
                        return json.dumps(
                            [{"Name": "/synthetic-scanner", "RestartCount": 0}]
                        ).encode()
                    self.assertEqual(command[1], "exec")
                    return b""

                def probe(command, *, timeout, **kwargs):
                    if command[:3] == ["docker", "inspect", "--type=container"]:
                        cleanup_timeouts.append(timeout)
                        return SimpleNamespace(stdout=json.dumps(probe_containers[command[-1]]).encode(),
                                               stderr=b"", returncode=0)
                    if command[:3] == ["docker", "rm", "--force"]:
                        cleanup_timeouts.append(timeout)
                        return SimpleNamespace(stdout=command[-1].encode(), stderr=b"", returncode=0)
                    if command[:2] == ["docker", "inspect"]:
                        inspect_timeouts.append(timeout)
                        return SimpleNamespace(
                            stdout=json.dumps(self.containers()).encode(), returncode=0
                        )
                    self.assertEqual(command[0], "/usr/bin/curl")
                    attempts = probe_timeouts[command[-1]]
                    attempts.append(timeout)
                    probe_started.set()
                    self.assertTrue(
                        database_started.wait(2),
                        "Database acquisition must start while public probing waits",
                    )
                    if len(attempts) == 1:
                        probes_started.wait(timeout=2)
                        raise subprocess.TimeoutExpired(command, timeout)
                    target = next(
                        value
                        for value in monitor.BACKENDS.values()
                        if value["url"] == command[-1]
                    )
                    return SimpleNamespace(
                        stdout=json.dumps(
                            {
                                "status": target["status"],
                                "mode": "simulation",
                                "physical_actuation": False,
                            }
                        ).encode()
                        + b"\n200",
                        returncode=0,
                    )

                def opened(request, timeout):
                    delivery_timeouts.append(timeout)
                    return io.BytesIO(b'{"id":"synthetic-receipt"}')

                values = {
                    "MAIL_PROVIDER": "resend",
                    "NOTIFY_EMAIL": "andrew@onesa.eu",
                    "MAIL_FROM": "synthetic@example.invalid",
                    "RESEND_API_KEY": "synthetic-only",
                }
                with (
                    tempfile.TemporaryDirectory() as directory,
                    patch.object(monitor, "STATE", Path(directory)),
                    patch.object(monitor.Path, "read_text", read),
                    patch.object(
                        monitor.shutil,
                        "disk_usage",
                        return_value=SimpleNamespace(used=20, total=100),
                    ),
                    patch.object(monitor, "run", side_effect=acquire),
                    patch.object(monitor.subprocess, "run", side_effect=probe),
                    patch.dict(
                        "sys.modules",
                        {"backup": SimpleNamespace(checked_env=lambda: (values, None))},
                    ),
                    patch.object(
                        monitor.urllib.request,
                        "build_opener",
                        return_value=SimpleNamespace(open=opened),
                    ),
                ):
                    metrics = monitor.sample(
                        {
                            "worker_required": True,
                            "image": "synthetic-image",
                            "backend_monitoring_enabled": True,
                        }
                    )
                    monitor.notify(["backup-failed"], metrics=metrics)

                self.assertEqual(metrics["database_available"], not database_failure)
                self.assertEqual(metrics["scanner_ready"], not database_failure or scanner_fallback is True)
                self.assertTrue(metrics["backend_api_healthy"])
                self.assertEqual(set(metrics["backends"]), set(monitor.BACKENDS))
                for attempts in probe_timeouts.values():
                    self.assertEqual(len(attempts), 2)
                self.assertEqual(len(inspect_timeouts), 1)
                self.assertEqual(len(database_timeouts), 1)
                self.assertEqual(fallback_timeouts, [4] if database_failure else [])
                self.assertEqual(len(delivery_timeouts), 1)

                # Derive the critical path from exercised I/O boundaries, including
                # both probe attempts; do not substitute an assumed probe budget.
                backend_budget = sum(inspect_timeouts) + max(
                    sum(attempts) for attempts in probe_timeouts.values()
                )
                sampling_budget = sum(serial_timeouts) + max(
                    sum(database_timeouts) + sum(fallback_timeouts) + sum(cleanup_timeouts), backend_budget
                )
                units = Path(monitor.__file__).parent
                service = configparser.ConfigParser()
                service.read(units / "onesa-portal-monitor.service")
                deadline = service.getfloat("Service", "TimeoutStartSec")
                self.assertEqual(deadline, 60)
                self.assertLess(sampling_budget + sum(delivery_timeouts), deadline)
                self.assertGreaterEqual(deadline - sampling_budget - sum(delivery_timeouts), 3)

                timer = configparser.ConfigParser()
                timer.read(units / "onesa-portal-monitor.timer")
                cadence = timer.getfloat("Timer", "OnUnitActiveSec")
                accuracy = float(timer.get("Timer", "AccuracySec").removesuffix("s"))
                self.assertEqual(cadence, 60)
                self.assertEqual(accuracy, 1)
                self.assertLess(
                    cadence + accuracy + sampling_budget,
                    monitor.MAX_SAMPLE_GAP_SECONDS,
                )

    def containers(self):
        return [
            {
                "Name": "/" + value["container"],
                "State": {
                    "Running": True,
                    "Health": {"Status": "healthy"},
                    "OOMKilled": False,
                },
                "Config": {
                    "Labels": {
                        "org.onesa.product": value["product"],
                        "org.onesa.environment": value["environment"],
                    },
                    "Env": ["SYNTHETIC_PRIVATE_VALUE=never-serialize"],
                },
                "HostConfig": {
                    "PortBindings": {
                        "8000/tcp": [{"HostIp": "127.0.0.1", "HostPort": "18001"}]
                    }
                },
                "RestartCount": 0,
            }
            for value in monitor.BACKENDS.values()
        ]

    def sample(self, rows, previous=None):
        response = SimpleNamespace(stdout=json.dumps(rows).encode(), returncode=0)
        with (
            patch.object(monitor.subprocess, "run", return_value=response) as inspect,
            patch.object(
                monitor,
                "probe_backend",
                return_value={"http_healthy": True, "http_status": 200},
            ),
        ):
            result = monitor.sample_backends(previous or {})
        self.assertEqual(inspect.call_args.kwargs["timeout"], 3)
        self.assertNotIn("never-serialize", str(result))
        return result

    def test_existing_six_targets_healthy_without_false_restart(self):
        result = self.sample(self.containers())
        self.assertEqual(len(result["backends"]), 6)
        self.assertTrue(result["backend_api_healthy"])
        self.assertFalse(result["backend_api_restarted"])

    def test_missing_wrong_environment_and_public_ports_fail_closed(self):
        rows = self.containers()
        self.assertFalse(self.sample(rows[:-1])["backend_api_healthy"])
        rows[0]["Config"]["Labels"]["org.onesa.environment"] = "wrong"
        self.assertFalse(self.sample(rows)["backend_api_healthy"])
        rows = self.containers()
        rows[0]["HostConfig"]["PortBindings"]["8000/tcp"][0]["HostIp"] = "0.0.0.0"
        self.assertFalse(self.sample(rows)["backend_api_healthy"])

    def test_unhealthy_oom_and_unexpected_restart_are_observed_without_action(self):
        for key, value in [
            ("Running", False),
            ("OOMKilled", True),
            ("Health", {"Status": "unhealthy"}),
        ]:
            rows = self.containers()
            rows[0]["State"][key] = value
            self.assertFalse(self.sample(rows)["backend_api_healthy"])
        rows = self.containers()
        rows[0]["RestartCount"] = 2
        self.assertTrue(
            self.sample(rows, {"portal-staging": 1})["backend_api_restarted"]
        )
        self.assertFalse(self.sample(rows)["backend_api_restarted"])

    def test_http_liveness_has_expected_json_and_bounded_credential_free_transport(
        self,
    ):
        for name, value in monitor.BACKENDS.items():
            payload = (
                json.dumps(
                    {
                        "status": value["status"],
                        "mode": "simulation",
                        "physical_actuation": False,
                    }
                ).encode()
                + b"\n200"
            )
            with patch.object(
                monitor.subprocess,
                "run",
                return_value=SimpleNamespace(stdout=payload, returncode=0),
            ) as request:
                self.assertTrue(monitor.probe_backend(name)["http_healthy"])
            args = request.call_args.args[0]
            self.assertEqual(
                args[:4], ["/usr/bin/curl", "--disable", "--proto", "=https"]
            )
            self.assertEqual(args[-1], value["url"])
            self.assertEqual("/ready" in args[-1], value["product"] == "robot")
            self.assertNotIn("--location", args)
            self.assertFalse(
                any("authorization" in v.lower() or "cookie" in v.lower() for v in args)
            )
            self.assertEqual(request.call_args.kwargs["timeout"], 6)
            self.assertEqual(args[args.index("--max-time") + 1], "5")
            self.assertEqual(args[args.index("--connect-timeout") + 1], "3")

    def test_html_redirect_invalid_json_and_oversize_are_not_health(self):
        for body, code, exit_code in [
            (b"<html>synthetic-private-body</html>", b"200", 0),
            (b'{"status":"ok"}', b"302", 0),
            (b"[]", b"200", 0),
            (b'{"status":"wrong"}', b"200", 0),
            (b"x" * 513, b"200", 0),
            (b'{"status":"ok"}', b"200", 1),
        ]:
            with patch.object(
                monitor.subprocess,
                "run",
                return_value=SimpleNamespace(
                    stdout=body + b"\n" + code, returncode=exit_code
                ),
            ):
                result = monitor.probe_backend("portal-production")
                self.assertFalse(result["http_healthy"])
                self.assertNotIn("synthetic-private-body", str(result))

    def test_transport_timeout_and_unapproved_target_never_succeed(self):
        with patch.object(
            monitor.subprocess,
            "run",
            side_effect=subprocess.TimeoutExpired("synthetic", 4),
        ) as probe:
            self.assertEqual(
                monitor.probe_backend("ai-production"),
                {"http_healthy": False, "http_status": 0, "http_error": "timeout"},
            )
            self.assertEqual(probe.call_count, 2)
        with patch.object(monitor.subprocess, "run") as request:
            with self.assertRaises(KeyError):
                monitor.probe_backend("unapproved")
            request.assert_not_called()

    def test_transient_probe_retries_once_but_http_and_tls_failures_do_not(self):
        for code in (6, 7, 28):
            with (
                self.subTest(code=code),
                patch.object(
                    monitor.subprocess,
                    "run",
                    side_effect=[
                        SimpleNamespace(stdout=b"\n000", returncode=code),
                        SimpleNamespace(stdout=b'{"status":"ok"}\n200', returncode=0),
                    ],
                ) as probe,
            ):
                self.assertTrue(monitor.probe_backend("ai-production")["http_healthy"])
                self.assertEqual(probe.call_count, 2)
        for code, status in ((60, b"000"), (35, b"000"), (22, b"503")):
            with (
                self.subTest(code=code),
                patch.object(
                    monitor.subprocess,
                    "run",
                    return_value=SimpleNamespace(
                        stdout=b"\n" + status, returncode=code
                    ),
                ) as probe,
            ):
                self.assertFalse(monitor.probe_backend("ai-production")["http_healthy"])
                self.assertEqual(probe.call_count, 1)


if __name__ == "__main__":
    unittest.main()


class NotificationLifecycle(unittest.TestCase):
    def setUp(self):
        OperationsGuards.setUp(self)
        self.now = 1792770000
        self.failed = {
            **self.metrics,
            "backend_api_healthy": False,
            "backends": {
                "robot-production": {
                    "container_healthy": False,
                    "http_healthy": False,
                    "http_status": 503,
                }
            },
        }
        self.last = {
            "rules": ["backend-api-unavailable"],
            "kind": "alert",
            "affected_backends": {"robot-production": {}},
            "checked_at": "2026-10-23T15:40:00+00:00",
        }
        self.now = (
            __import__("datetime")
            .datetime.fromisoformat(self.last["checked_at"])
            .timestamp()
        )
        self.sample_time = self.now

    def decision(self, metrics=None, previous=None, last=None, elapsed=0):
        return monitor.notification_decision(
            ["backend-api-unavailable"],
            metrics or self.failed,
            previous or {"alerts": ["backend-api-unavailable"], "healthy_samples": 0},
            self.last if last is None else last,
            self.now + elapsed,
        )

    def test_sustained_incident_is_not_emailed_every_thirty_minutes(self):
        for elapsed in [60, 1800, 3600, 21599]:
            self.assertEqual(self.decision(elapsed=elapsed), (None, 0))
        self.assertEqual(self.decision(elapsed=21600), ("reminder", 0))

    def test_new_affected_service_and_new_rule_are_grouped_for_thirty_minutes(self):
        metrics = {
            **self.failed,
            "backends": {
                **self.failed["backends"],
                "portal-production": {"container_healthy": False, "http_status": 503},
            },
        }
        self.assertIsNone(self.decision(metrics=metrics, elapsed=1799)[0])
        self.assertEqual(self.decision(metrics=metrics, elapsed=1800)[0], "update")
        self.assertEqual(
            monitor.notification_decision(
                ["backend-api-unavailable", "backup-failed"],
                self.failed,
                {"healthy_samples": 0},
                self.last,
                self.now + 1800,
            )[0],
            "update",
        )

    def test_status_noise_does_not_create_a_new_incident(self):
        changed = {
            **self.failed,
            "backends": {
                "robot-production": {
                    "container_healthy": False,
                    "http_healthy": False,
                    "http_status": 502,
                }
            },
        }
        self.assertIsNone(self.decision(metrics=changed)[0])

    def test_recovery_requires_five_minutes_and_six_fresh_healthy_samples(self):
        self.assertEqual(
            monitor.notification_decision(
                [],
                self.metrics,
                {"alerts": ["backend-api-unavailable"], "healthy_samples": 0},
                self.last,
                self.now,
            ),
            (None, 1),
        )
        self.assertEqual(
            monitor.notification_decision(
                [],
                self.metrics,
                {
                    "alerts": [],
                    "healthy_samples": 1,
                    "incident_open": True,
                    "checked_at": self.last["checked_at"],
                    "healthy_since": self.last["checked_at"],
                },
                self.last,
                self.now + 60,
            ),
            (None, 2),
        )
        self.assertIsNone(
            self.decision(previous={"alerts": [], "healthy_samples": 1})[0]
        )
        self.assertEqual(self.decision(previous={"incident_open": False})[0], "alert")
        self.assertIsNone(
            self.decision(previous={"incident_open": True, "healthy_samples": 2})[0]
        )
        self.assertEqual(
            monitor.notification_decision(
                [],
                self.metrics,
                {
                    "alerts": [],
                    "healthy_samples": 5,
                    "incident_open": True,
                    "checked_at": datetime.datetime.fromtimestamp(
                        self.now + 240, datetime.timezone.utc
                    ).isoformat(),
                    "healthy_since": self.last["checked_at"],
                },
                self.last,
                self.now + 300,
            ),
            ("recovery", 6),
        )

    def test_initial_migration_does_not_email_a_historical_recovery(self):
        self.assertEqual(
            monitor.notification_decision(
                [], self.metrics, {"alerts": []}, self.last, self.now
            ),
            (None, 1),
        )

    def test_robot_liveness_200_cannot_substitute_for_readiness(self):
        for body in [
            {"status": "live", "mode": "simulation", "physical_actuation": False},
            {"status": "ready", "mode": "simulation", "physical_actuation": True},
            [],
            {"status": "ready"},
        ]:
            with patch.object(
                monitor.subprocess,
                "run",
                return_value=SimpleNamespace(
                    stdout=json.dumps(body).encode() + b"\n200", returncode=0
                ),
            ):
                self.assertFalse(
                    monitor.probe_backend("robot-production")["http_healthy"]
                )

    def run_monitor(self, state, samples, sender):
        actual_read = Path.read_text

        def read(path, *args, **kwargs):
            return (
                "{}"
                if str(path) == "/etc/onesa/operations.json"
                else actual_read(path, *args, **kwargs)
            )

        with (
            patch.object(monitor, "STATE", state),
            patch.object(monitor.os, "geteuid", return_value=0),
            patch.object(
                monitor.argparse.ArgumentParser,
                "parse_args",
                return_value=SimpleNamespace(simulate=False),
            ),
            patch.object(monitor.Path, "read_text", read),
            patch.object(monitor, "sample", side_effect=samples),
            patch.object(monitor.time, "time", side_effect=lambda: self.sample_time),
            patch.object(monitor, "notify", side_effect=sender),
            patch("builtins.print"),
        ):
            for _ in samples:
                self.sample_time += 60
                monitor.main()

    def test_ambiguous_delivery_keeps_identical_reference_and_body_across_timer_runs(
        self,
    ):
        calls = []

        def send(alerts, simulation, **kwargs):
            calls.append((alerts, kwargs))
            if len(calls) == 1:
                raise TimeoutError("synthetic ambiguous provider result")
            return {
                "reference": kwargs["reference"],
                "rules": alerts,
                "affected_backends": monitor.failed_backends(kwargs["metrics"]),
            }

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            with self.assertRaises(TimeoutError):
                self.run_monitor(state, [self.failed], send)
            pending = json.loads((state / "metrics.json").read_text())[
                "notification_pending"
            ]
            self.assertEqual(pending["reference"], calls[0][1]["reference"])
            self.run_monitor(state, [self.failed], send)
            self.assertEqual(calls[0], calls[1])
            self.assertNotIn(
                "notification_pending", json.loads((state / "metrics.json").read_text())
            )
            self.assertEqual(
                json.loads((state / "notification.json").read_text())["reference"],
                pending["reference"],
            )

    def dependency_run(self, samples, state):
        calls = []

        def send(alerts, simulation, **kwargs):
            calls.append((kwargs["kind"], alerts))
            return {"reference": kwargs["reference"], "rules": alerts,
                    "affected_backends": {}}

        self.run_monitor(state, samples, send)
        return calls

    def unmeasured(self, flag="dependency_probe_cleanup_failed", **changes):
        return {**self.metrics, "database_available": False, "scanner_ready": False,
                flag: True, **changes}

    def test_one_lost_probe_sends_no_outage_mail_but_keeps_the_raw_failure(self):
        # The live cycle: one lost probe, the ten-minute window, then recovery.
        cycle = [*([self.unmeasured()] * 11),
                 self.unmeasured("dependency_probe_recovery_only")]
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            calls = self.dependency_run([self.metrics, *cycle], state)
            self.assertEqual(calls, [])
            failure = json.loads((state / "last-failure.json").read_text())
            self.assertEqual(
                failure["alerts"], ["clamav-unavailable", "database-unavailable"])
            self.assertTrue(failure["notification_state"]["dependencies_held"])
            self.assertFalse(failure["incident_open"])
            self.assertEqual(self.dependency_run([self.metrics] * 8, state), [])

    def test_a_longer_unmeasured_gap_opens_the_incident(self):
        limit = monitor.DEPENDENCY_UNMEASURED_SECONDS // 60
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            self.assertEqual(self.dependency_run(
                [self.metrics, *([self.unmeasured()] * limit)], state), [])
            self.assertEqual(
                self.dependency_run([self.unmeasured()], state),
                [("alert", ["clamav-unavailable", "database-unavailable"])])

    def test_an_observed_dependency_failure_still_alerts_at_once(self):
        down = {**self.metrics, "database_available": False}
        expected = [("alert", ["database-unavailable"])]
        for samples in ([self.metrics, down], [self.metrics, self.unmeasured(), down]):
            with tempfile.TemporaryDirectory() as directory:
                self.assertEqual(self.dependency_run(samples, Path(directory)), expected)

    def test_an_unmeasured_gap_never_hides_a_failure_or_missing_history(self):
        down = {**self.metrics, "database_available": False, "scanner_ready": False}
        for samples in ([self.unmeasured()], [down, self.unmeasured()]):
            with tempfile.TemporaryDirectory() as directory:
                state = Path(directory)
                self.assertEqual(
                    self.dependency_run(samples, state),
                    [("alert", ["clamav-unavailable", "database-unavailable"])])
                record = json.loads((state / "metrics.json").read_text())
                self.assertFalse(record["notification_state"]["dependencies_held"])

    def test_an_unmeasured_gap_never_holds_other_failures_or_counts_as_recovery(self):
        full = {**self.metrics, "disk_used_percent": 81}
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            self.assertEqual(
                self.dependency_run([self.metrics, self.unmeasured(disk_used_percent=81)], state),
                [("alert", ["resource-exhaustion"])])
            # No "update" mail for the unread rules, and no recovery mail while unread.
            self.sample_time += monitor.UPDATE_SECONDS
            self.assertEqual(self.dependency_run([full, *([self.unmeasured()] * 9)], state), [])
            record = json.loads((state / "metrics.json").read_text())
            self.assertEqual(record["healthy_samples"], 0)
            self.assertNotIn("healthy_since", record)
            self.assertTrue(record["incident_open"])
            self.assertEqual(self.dependency_run([self.metrics] * 5, state), [])
            self.assertEqual(self.dependency_run([self.metrics] * 3, state),
                             [("recovery", [])])

    def test_dependency_hold_rejects_clock_rollback(self):
        alerts = ["clamav-unavailable", "database-unavailable"]
        ahead = datetime.datetime.fromtimestamp(
            self.now + 60, datetime.timezone.utc).isoformat()
        for healthy_at in (ahead, "invalid", None):
            self.assertEqual(
                monitor.dependency_confirmation(
                    alerts, self.unmeasured(), {"dependencies_healthy_at": healthy_at}, self.now),
                (alerts, None, False))

    def test_recovery_is_sent_once_and_existing_failures_remain_preserved(self):
        calls = []

        def send(alerts, simulation, **kwargs):
            calls.append(kwargs["kind"])
            return {
                "reference": kwargs["reference"],
                "rules": alerts,
                "affected_backends": monitor.failed_backends(kwargs["metrics"]),
            }

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            self.run_monitor(state, [self.failed, *([self.metrics] * 8)], send)
            self.assertEqual(calls, ["alert", "recovery"])
            failure = json.loads((state / "last-failure.json").read_text())
            self.assertEqual(failure["alerts"], ["backend-api-unavailable"])
            self.assertEqual(
                json.loads((state / "notification.json").read_text())["kind"],
                "recovery",
            )

    def test_delayed_delivery_keeps_failure_evidence_and_then_reports_recovery(self):
        calls = []

        def send(alerts, simulation, **kwargs):
            calls.append((alerts, kwargs))
            if len(calls) == 1:
                raise TimeoutError("synthetic")
            return {
                "reference": kwargs["reference"],
                "rules": alerts,
                "affected_backends": monitor.failed_backends(kwargs["metrics"]),
            }

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            with self.assertRaises(TimeoutError):
                self.run_monitor(state, [self.failed], send)
            self.run_monitor(state, [self.metrics], send)
            record = json.loads((state / "last-notified-incident.json").read_text())
            self.assertEqual(record["alerts"], ["backend-api-unavailable"])
            self.assertFalse(record["metrics"]["backend_api_healthy"])
            self.run_monitor(state, [self.metrics] * 6, send)
            self.assertEqual(
                [v[1]["kind"] for v in calls], ["alert", "alert", "recovery"]
            )
            self.assertEqual(calls[0], calls[1])

    def test_pending_delivery_stops_before_provider_idempotency_expiry(self):

        expired = (
            datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=24)
        ).isoformat()
        pending = {
            "reference": str(uuid.uuid4()),
            "kind": "alert",
            "alerts": ["backend-api-unavailable"],
            "metrics": self.failed,
            "checked_at": expired,
            "recovered_backends": [],
        }
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            (state / "metrics.json").write_text(
                json.dumps(
                    {
                        "alerts": ["backend-api-unavailable"],
                        "healthy_samples": 0,
                        "notification_pending": pending,
                    }
                )
            )

            def forbidden(*args, **kwargs):
                raise AssertionError("Expired idempotency key was retried")

            self.run_monitor(state, [self.failed], forbidden)
            saved = json.loads((state / "metrics.json").read_text())
            self.assertTrue(saved["notification_reconciliation_required"])
            self.assertEqual(saved["notification_pending"], pending)
            self.assertEqual(
                json.loads((state / "last-failure.json").read_text())["alerts"],
                ["backend-api-unavailable"],
            )

    def test_unchanged_critical_rules_use_six_hour_reminders(self):
        for alerts in [
            ["backup-failed"],
            ["resource-exhaustion"],
            ["backend-api-unavailable", "backup-failed"],
        ]:
            last = {**self.last, "rules": alerts}
            self.assertEqual(
                monitor.notification_decision(
                    alerts, self.failed, {"healthy_samples": 0}, last, self.now + 21600
                )[0],
                "reminder",
            )
            self.assertIsNone(
                monitor.notification_decision(
                    alerts, self.failed, {"healthy_samples": 0}, last, self.now + 21599
                )[0]
            )

    def test_two_hours_of_changing_rules_and_brief_health_stays_one_incident(self):
        calls = []
        recovered_backends = []

        def send(alerts, simulation, **kwargs):
            calls.append(kwargs["kind"])
            if kwargs["kind"] == "recovery":
                recovered_backends.extend(kwargs["recovered_backends"])
            return {
                "reference": kwargs["reference"],
                "rules": alerts,
                "affected_backends": monitor.failed_backends(kwargs["metrics"]),
            }

        unavailable = {
            **self.failed,
            "scanner_ready": False,
            "database_available": False,
        }
        low_memory = {**self.metrics, "memory_available_bytes": 128 * 1024 * 1024}
        both = {**unavailable, "memory_available_bytes": 128 * 1024 * 1024}
        cycle = [unavailable, both, low_memory, self.metrics, self.metrics, low_memory]
        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            self.run_monitor(state, cycle * 20, send)
            self.assertEqual(calls, ["alert", "update"])
            last = json.loads((state / "notification.json").read_text())
            self.assertEqual(
                set(last["incident_rules"]),
                {
                    "backend-api-unavailable",
                    "database-unavailable",
                    "clamav-unavailable",
                    "resource-exhaustion",
                },
            )
            self.assertTrue(
                json.loads((state / "metrics.json").read_text())["incident_open"]
            )
            self.assertEqual(
                json.loads((state / "last-failure.json").read_text())["alerts"],
                ["resource-exhaustion"],
            )
            self.run_monitor(state, [self.metrics] * 8, send)
            self.assertEqual(calls, ["alert", "update", "recovery"])
            self.assertEqual(recovered_backends, ["robot-production"])
            self.assertFalse(
                json.loads((state / "metrics.json").read_text())["incident_open"]
            )
            self.run_monitor(state, [self.failed], send)
            self.assertEqual(calls[-1], "alert")

    def test_missing_samples_reset_recovery_confirmation(self):
        calls = []

        def send(alerts, simulation, **kwargs):
            calls.append(kwargs["kind"])
            return {"reference": kwargs["reference"], "rules": alerts}

        with tempfile.TemporaryDirectory() as directory:
            state = Path(directory)
            self.run_monitor(state, [self.failed, *([self.metrics] * 5)], send)
            self.assertEqual(calls, ["alert"])
            self.sample_time += 300
            self.run_monitor(state, [self.metrics], send)
            self.assertEqual(
                json.loads((state / "metrics.json").read_text())["healthy_samples"], 1
            )
            self.assertEqual(calls, ["alert"])
            self.run_monitor(state, [self.metrics] * 5, send)
            self.assertEqual(calls, ["alert", "recovery"])

    def test_partial_improvement_does_not_send_an_update(self):
        last = {
            **self.last,
            "rules": ["backend-api-unavailable", "database-unavailable"],
        }
        self.assertIsNone(self.decision(last=last, elapsed=1800)[0])
        self.assertEqual(self.decision(last=last, elapsed=21600)[0], "reminder")

    def test_fast_repeated_samples_cannot_confirm_recovery(self):
        previous = {
            "alerts": [],
            "incident_open": True,
            "healthy_samples": 5,
            "healthy_since": self.last["checked_at"],
            "checked_at": self.last["checked_at"],
        }
        self.assertEqual(
            monitor.notification_decision(
                [], self.metrics, previous, self.last, self.now + 1
            ),
            (None, 6),
        )

    def test_clock_rollback_and_invalid_times_do_not_send_repeated_mail(self):
        for value in [
            None,
            "invalid",
            "2026-10-23T15:40:00",
            "2026-10-24T15:40:00+00:00",
        ]:
            last = {**self.last, "checked_at": value}
            self.assertIsNone(self.decision(last=last, elapsed=1800)[0])

    def test_configured_update_cooldown_is_bounded_and_honored(self):
        alerts = ["backend-api-unavailable", "backup-failed"]
        self.assertEqual(
            monitor.notification_decision(
                alerts,
                self.failed,
                {"incident_open": True},
                self.last,
                self.now + 60,
                cooldown_seconds=60,
            )[0],
            "update",
        )
        for value in [True, "1800", 0, -1, 21601]:
            with self.assertRaises(ValueError):
                monitor.notification_decision(
                    alerts,
                    self.failed,
                    {},
                    self.last,
                    self.now,
                    cooldown_seconds=value,
                )
