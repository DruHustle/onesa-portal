"""Account deletion watch: when it speaks, what it says, and what it never says."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
OPERATIONS = ROOT / "infra/oracle/operations"
sys.path.insert(0, str(OPERATIONS))
import account_deletion_watch as watch

ASKED = 1798358400  # 27 December 2026, 08:00 UTC
ONESA, FARMER = watch.QUEUES
FIRST, SECOND = "DEL-ABCD-2345", "7d3b1c1e-0f4a-4b6e-9a51-0c2d3e4f5a6b"


class AccountDeletionWatch(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.state = str(Path(folder.name) / "state/told.json")
        self.sent = []

    def run_on(self, day, onesa=None, farmer=None, send=True, deliver=None):
        answers = {ONESA.name: onesa or {}, FARMER.name: farmer or {}}

        def read(queue):
            if isinstance(answers[queue.name], Exception):
                raise answers[queue.name]
            return answers[queue.name]
        return watch.watch(send, ASKED + day * watch.DAY, self.state, read,
                           deliver or (lambda title, body: self.sent.append(body)))

    def test_speaks_when_new_a_week_before_and_daily_at_the_end(self):
        spoke = []
        for day in range(33):
            before = len(self.sent)
            self.assertEqual(self.run_on(day, {FIRST: ASKED}), [])
            if len(self.sent) > before:
                spoke.append(day)
        self.assertEqual(spoke, [0, 23, 28, 29, 30, 31, 32])
        self.assertNotIn("OVERDUE", self.sent[3])
        self.assertIn("OVERDUE", self.sent[4])

    def test_says_what_is_needed_to_act(self):
        self.run_on(0, {FIRST: ASKED}, {SECOND: ASKED})
        self.assertEqual(self.sent, ["\n".join((
            "Someone asked us to delete their account.", "",
            "Onesa Account: We promised to finish within 30 days. Their access to every Onesa app has already ended.",
            f"- {FIRST}, asked 27 December 2026. Finish by 26 January 2027.",
            "Finish it here: https://account.onesa.eu/admin#deletion-requests", "",
            ("Onesa Farmer: We aim for 30 days; the person was given no date. "
             "This covers their Farmer account and data only."),
            f"- {SECOND}, asked 27 December 2026. Finish by 26 January 2027.",
            ("How: the account deletion part of Farmer's docs/core-api.md. When the data is gone, delete the "
             "request's row in account_deletion_requests; the reminders stop only then.")))])

    def test_a_second_person_is_reported_without_repeating_the_first(self):
        self.run_on(0, {FIRST: ASKED})
        self.run_on(1, {FIRST: ASKED, "DEL-WXYZ-6789": ASKED + watch.DAY})
        self.assertEqual(len(self.sent), 2)
        self.assertNotIn(FIRST, self.sent[1])
        self.assertIn("DEL-WXYZ-6789", self.sent[1])

    def test_finished_requests_are_forgotten_and_nobody_waiting_is_silent(self):
        self.run_on(0)
        self.run_on(0, {FIRST: ASKED})
        self.run_on(1)
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(json.loads(Path(self.state).read_text()), {})

    def test_a_failed_message_is_sent_the_next_day(self):
        def refuse(title, body):
            raise subprocess.CalledProcessError(1, "oci")
        with self.assertRaises(subprocess.CalledProcessError):
            self.run_on(0, {FIRST: ASKED}, deliver=refuse)
        self.run_on(1, {FIRST: ASKED})
        self.assertEqual(len(self.sent), 1)

    def test_one_unreadable_queue_fails_the_run_but_hides_nothing(self):
        broken = subprocess.CalledProcessError(1, "docker")
        self.run_on(0, None, {SECOND: ASKED})
        self.assertEqual(self.run_on(1, {FIRST: ASKED}, broken), [FARMER.name])
        self.assertIn(FIRST, self.sent[1])
        self.run_on(2, {FIRST: ASKED}, {SECOND: ASKED})
        self.assertEqual(len(self.sent), 2, "Farmer's request was already reported")

    def test_a_report_sends_and_records_nothing(self):
        self.run_on(0, {FIRST: ASKED}, send=False)
        self.assertEqual(self.sent, [])
        self.assertFalse(Path(self.state).exists())

    def test_reads_only_references_and_times_and_retries_a_replaced_container(self):
        rows, pauses, calls = [{"reference": FIRST, "at": ASKED * 1000}], [], []

        def run(command, **options):
            calls.append(command)
            if len(calls) < 3:
                raise subprocess.CalledProcessError(1, command)
            return SimpleNamespace(stdout=json.dumps(rows))
        self.assertEqual(watch.waiting(ONESA, run, pauses.append), {FIRST: ASKED})
        self.assertEqual((len(calls), pauses), (3, [60, 60]))
        for row in ({"reference": "someone@example.test", "at": 1}, {"reference": FIRST, "at": "1"}, {"reference": FIRST, "at": 0}):
            rows[:] = [row]
            with self.assertRaises(ValueError):
                watch.waiting(ONESA, run, pauses.append)
        for query in (watch.IDENTITY_SQL, watch.FARMER_SQL):
            self.assertNotRegex(query.lower(), r"email|name|user_id|insert|update |delete ")

    def test_publishes_only_to_a_configured_topic(self):
        settings, calls = Path(self.state).parent.with_suffix(".json"), []
        settings.write_text(json.dumps({"topic": "ocid1.onstopic.oc1.eu-frankfurt-1.example"}))
        watch.publish("Title", "Body", lambda command, **options: calls.append((command, options)), str(settings))
        command, options = calls[0]
        self.assertEqual(command[command.index("--topic-id") + 1], "ocid1.onstopic.oc1.eu-frankfurt-1.example")
        self.assertEqual((command[command.index("--body") + 1], options["check"]), ("Body", True))
        settings.write_text(json.dumps({"topic": "--profile"}))
        with self.assertRaises(ValueError):
            watch.publish("Title", "Body", self.fail, str(settings))

    def test_the_service_sends_and_reports_its_own_failure(self):
        service = (OPERATIONS / "onesa-account-deletion-watch.service").read_text()
        self.assertIn("ExecStart=/usr/local/sbin/onesa-account-deletion-watch --send\n", service)
        self.assertIn("OnFailure=pamofi-alert@pasofi-account-deletion-watch.service\n", service)
        self.assertIn("Alias=pasofi-account-deletion-watch.service\n", service)


if __name__ == "__main__":
    unittest.main()
