"""Leftover cleanup: what it may remove, and every reason it must keep a folder."""

import json
import os
import re
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
OPERATIONS = ROOT / "infra/oracle/operations"
sys.path.insert(0, str(OPERATIONS))
import leftover_cleanup as cleanup

LATER = time.time() + 40 * cleanup.DAY
HASH = "0123456789abcdef"


class LeftoverCleanup(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(os.path.realpath(folder.name))
        self.releases, self.output, self.factory, self.settings = (
            self.root / name for name in ("releases", "output", "factory", "settings"))
        for path in (self.releases, self.output, self.factory, self.settings):
            path.mkdir()
        by_name = {rule.name: rule for rule in cleanup.RULES}
        self.rules = (
            by_name["PasoFi release copy"]._replace(parent=str(self.releases), keep_newest=0),
            by_name["release test output"]._replace(parent=str(self.output)),
            by_name["Factory download"]._replace(parent=str(self.factory)),
        )

    def add(self, parent, name, files=("code.py",), text="x"):
        folder = parent / name
        for file in files:
            (folder / file).parent.mkdir(parents=True, exist_ok=True)
            (folder / file).write_text(text)
        return str(folder)

    def decide(self, now=LATER, used=()):
        return cleanup.decide(now, self.rules, (str(self.settings), str(self.releases), str(self.output),
                              str(self.factory)), (), lambda: set(used))

    def apply(self, now=LATER, used=()):
        return cleanup.run(True, now, str(self.root / "log/history.jsonl"), rules=self.rules,
                           required=(str(self.settings), str(self.releases)), optional=(), in_use=lambda: set(used))

    def test_removes_an_old_unused_copy_and_records_it(self):
        old = self.add(self.releases, "pasofi-release-20261101-abc")
        other = self.add(self.releases, "portal-release-20261101")
        self.apply()
        self.assertFalse(os.path.exists(old))
        self.assertTrue(os.path.exists(other))
        entry = json.loads((self.root / "log/history.jsonl").read_text())
        self.assertEqual((entry["removed"], entry["failed"]), ([old], []))

    def test_report_only_removes_nothing(self):
        old = self.add(self.releases, "pasofi-release-20261101-abc")
        answer = self.decide()
        self.assertIn(old, answer[0])
        with patch("sys.argv", ["cleanup"]), patch.object(cleanup, "LOCK", str(self.root / "lock")), \
                patch.object(cleanup, "decide", lambda now: answer):
            self.assertEqual(cleanup.main(), 0)
        self.assertTrue(os.path.exists(old))

    def test_an_unpacked_archive_with_old_dates_counts_as_new(self):
        path = self.add(self.releases, "pasofi-release-20261101-abc")
        for item in (Path(path) / "code.py", Path(path)):
            os.utime(item, (1, 1))
        remove, kept, _ = self.decide(now=time.time())
        self.assertFalse(remove)
        self.assertIn("newer than", kept[path])

    def test_keeps_what_a_container_or_process_uses(self):
        path = self.add(self.releases, "pasofi-release-20261101-abc")
        remove, kept, _ = self.decide(used={path + "/code.py"})
        self.assertFalse(remove)
        self.assertEqual(kept[path], "in use")
        remove, _, _ = self.decide(used={path + "-other/code.py"})
        self.assertIn(path, remove)

    def test_keeps_what_a_setting_or_shortcut_names(self):
        named = self.add(self.releases, "pasofi-release-20261101-named")
        linked = self.add(self.releases, "pasofi-release-20261101-linked")
        (self.settings / "service.json").write_text(json.dumps({"path": named}))
        (self.settings / "current").symlink_to(linked)
        remove, kept, _ = self.decide()
        self.assertFalse(remove)
        self.assertTrue(all("named in" in kept[path] for path in (named, linked)))

    def test_a_name_split_between_two_pieces_of_a_large_file_is_found(self):
        path = self.add(self.releases, "pasofi-release-20261101-abc")
        with patch.object(cleanup, "PIECE", 16):
            for padding in range(40):
                (self.settings / "large.json").write_text("." * padding + path + "." * 40)
                self.assertIn("named in", self.decide()[1].get(path, ""), padding)

    def test_a_kept_release_protects_the_older_ones_it_mentions(self):
        # settings -> third -> second -> first; the pair at the end only name each other.
        first = self.add(self.releases, "pasofi-release-20261101-first")
        second = self.add(self.releases, "pasofi-baseline-second", ("compose.json",), first)
        third = self.add(self.releases, "pasofi-baseline-third", ("compose.json",), second)
        (self.settings / "record.json").write_text(third)
        left = self.add(self.releases, "pasofi-bench-left", ("compose.json",), "pasofi-bench-right")
        right = self.add(self.releases, "pasofi-bench-right", ("compose.json",), "pasofi-bench-left")
        remove, kept, _ = self.decide()
        self.assertEqual(set(remove), {left, right})
        self.assertEqual({first, second, third}, set(kept))

    def test_keeps_database_copies_and_keys_but_not_examples(self):
        for name in ("live.dump", "copy.sqlite", "router.key", ".env.production", "api_token", "x.dump.aes256gcm"):
            path = self.add(self.releases, "pasofi-release-20261101-" + name.strip("."), (f"deep/{name}",))
            self.assertIn("holds private data", self.decide()[1][path], name)
        plain = self.add(self.releases, "pasofi-release-20261101-plain", ("router.example.env", "token.ts"))
        self.assertIn(plain, self.decide()[0])

    def test_keeps_the_newest_two_factory_downloads(self):
        paths = []
        for index, commit in enumerate(("a" * 7, "b" * 7, "c" * 7, "d" * 7)):
            path = self.add(self.factory, f"{commit}-2026120{index + 1}T000000Z-01234567", (".env.api", "image.tar"))
            os.utime(path, (1000 + index, 1000 + index))
            paths.append(path)
        remove, kept, _ = self.decide()
        self.assertEqual(set(remove), set(paths[:2]))
        self.add(self.factory, Path(paths[0]).name, ("basyx.dump",))
        os.utime(paths[0], (1000, 1000))
        self.assertEqual(set(self.decide()[0]), {paths[1]})

    def test_test_output_needs_a_run_id_and_is_never_a_trust_folder(self):
        gone = self.add(self.output, f"image-scan-{HASH}")
        for name in ("portal", "ai-docs", f"portal-owner-{HASH}", f"preserved-cache-{HASH}"):
            self.add(self.output, name)
        self.assertEqual(set(self.decide()[0]), {gone})

    def test_a_shortcut_is_never_followed_or_removed(self):
        target = self.add(self.root, "elsewhere")
        (self.releases / "pasofi-release-20261101-link").symlink_to(target)
        inner = self.add(self.releases, "pasofi-release-20261101-real")
        (Path(inner) / "out").symlink_to(target)
        self.apply()
        self.assertFalse(os.path.exists(inner))
        self.assertTrue(os.path.exists(target + "/code.py"))
        self.assertTrue((self.releases / "pasofi-release-20261101-link").is_symlink())

    def test_stops_without_removing_when_use_cannot_be_proved(self):
        path = self.add(self.releases, "pasofi-release-20261101-abc")
        def no_docker():
            raise cleanup.Refused("Docker lists no containers")
        for change in ({"in_use": no_docker}, {"required": (str(self.root / "gone"),)}):
            with self.assertRaises(cleanup.Refused):
                cleanup.run(True, LATER, str(self.root / "history"), **{
                    "rules": self.rules, "required": (str(self.settings),), "optional": (),
                    "in_use": set, **change})
        for limit in ({"MAX_BYTES": 1}, {"MAX_ITEMS": 0}):
            with patch.multiple(cleanup, **limit), self.assertRaises(cleanup.Refused):
                self.apply()
        self.assertTrue(os.path.exists(path))

    def test_something_opened_during_the_run_is_kept(self):
        path = self.add(self.releases, "pasofi-release-20261101-abc")
        answers = iter([set(), {path + "/code.py"}])
        with self.assertRaises(cleanup.Refused):
            cleanup.run(True, LATER, str(self.root / "log/history.jsonl"), rules=self.rules,
                        required=(str(self.settings),), optional=(), in_use=lambda: next(answers))
        self.assertTrue(os.path.exists(path))

    def test_rules_cover_only_the_agreed_places(self):
        self.assertEqual({rule.parent for rule in cleanup.RULES}, {
            "/var/lib/onesa/release-verification", "/var/lib/onesa", "/home/ubuntu", "/var/tmp",
            "/home/ubuntu/smart-factory-releases"})
        for name in ("operations", "pasofi-invoice-delivery", "pasofi-hotspot-assets", "pasofi-private",
                     "pasofi-unlimited-activation-20261204", "production-backups", "drone-release-20261028"):
            self.assertFalse([rule for rule in cleanup.RULES if rule.parent == "/var/lib/onesa"
                              and re.fullmatch(rule.pattern, name)], name)


if __name__ == "__main__":
    unittest.main()
