"""Signed releases from before the repository rename and an OpenSSL update.

Real disposable Ed25519 stores and Git archives; no historical code is imported,
no provider is contacted and the reader never opens an issuing Store.
"""

import copy
import json
import os
import sqlite3
import stat
import subprocess
import unittest
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import oracle_owner as owner
import oracle_portal as portal
import oracle_portal_api as api
import oracle_portal_scanner as scanner
import oracle_portal_worker as worker
import test_oracle_owner as owner_fixture
from test_oracle_portal_nvidia import snapshot

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = Path("/etc/onesa/oracle-release-trust.json")
REAL_READ = portal.read
CURRENT = "DruHustle/onesa-portal"
MODULES = {"api": api, "worker": worker}


def write_fixture(path, value):
    path.write_bytes(portal.canonical(value))
    path.chmod(0o600)


class HistoricalJournalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        owner_fixture.OwnerStoreTests.setUpClass()

    def fixture(
        self,
        component="api",
        *,
        repository=portal.FORMER_REPOSITORY,
        folder=None,
        accepted=True,
        base=None,
    ):
        """One old release, a newer installation and an updated OpenSSL.

        With base, the release joins the history and installations of base.
        """
        fixture = owner_fixture.OwnerStoreTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        fixture.store.db.close()
        root = fixture.root
        fixture.current_policy = copy.deepcopy(fixture.policy)
        fixture.next_binding = {
            **copy.deepcopy(fixture.binding),
            "candidate_commit": "7" * 40,
            "source_tree": "8" * 40,
            "artifact_digest": "sha256:" + "6" * 64,
        }
        fixture.roots = [root, *(base.roots if base else [])]
        fixture.binding.update(repository=repository, component=component)
        if base:
            fixture.binding["artifact_digest"] = "sha256:" + "4" * 64
        # Old installations lack helpers that were added later.
        mapping = {
            local: upstream
            for local, upstream in portal.canonical_install_files(component).items()
            if local
            not in {"runtime_lifecycle.py", "runners/oracle_portal_api_recovery.py"}
        }
        files = {name: (ROOT / name).read_bytes() for name in mapping.values()}
        former = repository == portal.FORMER_REPOSITORY
        folder = folder or (
            "onesa-company-portal-frontend" if former else "onesa-portal-frontend"
        )
        for name in ("src/config/products.ts", "src/components/home-products.tsx"):
            files[folder + "/" + name] = b"// synthetic " + str(uuid4()).encode()
        archive = root / "retained-source.tar"
        source = root / "source"
        source.mkdir(mode=0o700)
        subprocess.run(
            ["git", "init", "--quiet", str(source)], check=True, capture_output=True
        )
        tree = snapshot(source, archive, files)
        fixture.binding.update(source_tree=tree, source_sha256=portal.sha(archive))
        tool = {
            "source_commit": fixture.binding["candidate_commit"],
            "source_tree": tree,
            "source_sha256": portal.sha(archive),
        }
        installations = base.installations if base else root / "installations"
        fixture.installations = installations
        directory = installations / ("portal-" + component + "-" + tree)
        (directory / "runners").mkdir(mode=0o700, parents=True)
        for path in (installations, directory):
            path.chmod(0o700)
        pins = {}
        for local, upstream in mapping.items():
            path = directory / local
            path.write_bytes(files[upstream])
            path.chmod(0o600)
            pins[local] = portal.sha(path)
        (directory / "tool-source.tar").write_bytes(archive.read_bytes())
        (directory / "tool-source.tar").chmod(0o600)
        profile = copy.deepcopy(next(iter(fixture.policy["components"].values())))
        script = "runners/oracle_portal_" + component + ".py"
        for phase in owner.PHASES:
            profile["runners"][phase].update(
                path=str(directory / script), sha256=pins[script]
            )
        fixture.policy = {
            "schema_version": 1,
            "components": {repository + ":" + component: profile},
            "toolchain": tool,
        }
        for path in (root / "policy.json", directory / "policy.json"):
            write_fixture(path, fixture.policy)
        trust = json.loads((root / "trust.json").read_bytes())
        trust.update(
            policy_sha256=portal.sha(root / "policy.json"),
            runner_root=str(directory / "runners"),
        )
        write_fixture(root / "trust.json", trust)
        write_fixture(
            directory / "installation.json",
            {
                "state": "INSTALLED_NOT_COMMISSIONED",
                "repository": repository,
                "source": tool["source_commit"],
                "source_tree": tree,
                "files": pins,
                "policy_sha256": trust["policy_sha256"],
                "provider_requests": 0,
            },
        )
        fixture.commission_fixture()
        if base:
            registry = json.loads(fixture.anchor.read_bytes())
            older = json.loads(base.anchor.read_bytes())
            registry["installations"].update(older["installations"])
            write_fixture(fixture.anchor, registry)
        fixture.store = fixture.open()
        self.addCleanup(fixture.store.db.close)
        fixture.directory = directory
        fixture.journal = base.journal if base else root / "journal"
        self.sign(fixture, accepted=accepted)

        # The system update came after that release was signed.
        write_fixture(root / "trust.json", {**trust, "openssl_sha256": "9" * 64})
        verifier = root / "new-verifier.py"
        verifier.write_bytes(Path(owner.__file__).read_bytes() + b"\n# newer\n")
        verifier.chmod(0o600)
        self.commission_current(fixture, verifier)

        def custody(path, *, directory=False):
            # Only root ownership is synthetic; type, mode and alias rules are real.
            path = Path(path)
            portal.require(
                any(item in [path, *path.parents] for item in fixture.roots),
                "FIXTURE_CUSTODY_SCOPE",
            )
            portal.require(not path.is_symlink(), "CUSTODY_PATH_ALIAS")
            info = path.stat()
            portal.require(
                (
                    stat.S_ISDIR(info.st_mode)
                    if directory
                    else stat.S_ISREG(info.st_mode) and info.st_nlink == 1
                )
                and info.st_uid == os.getuid()
                and not info.st_mode & 0o077,
                "PRIVATE_CUSTODY_REQUIRED",
            )
            return path

        for name, value in {
            "private": custody,
            "read": lambda path: REAL_READ(
                fixture.anchor if Path(path) == REGISTRY else path
            ),
            "INSTALL_PARENT": installations,
            "VERIFIER": verifier,
        }.items():
            patcher = patch.object(portal, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        return fixture

    def sign(self, fixture, *, accepted):
        store, binding = fixture.store, fixture.binding
        parent = None
        records = {}
        for kind, details in [
            ("context", {}),
            ("qualification", {}),
            ("authorization", {}),
            (
                "deployment-intent",
                {"provider_request_budget": 1, "automatic_retry": False},
            ),
        ]:
            records[kind] = store.put(kind, binding, details, parent=parent)["record"]
            parent = records[kind]["id"]
        store.db.execute(
            "INSERT INTO deployments(id,authorization,qualification,state) VALUES(?,?,?,?)",
            (
                parent,
                records["authorization"]["id"],
                records["qualification"]["id"],
                "accepted" if accepted else "request-recorded",
            ),
        )
        if accepted:
            store.put("production-verification", binding, {}, parent=parent)
        fixture.operation = parent
        fixture.authorization = records["authorization"]["id"]
        path = fixture.path = fixture.journal / "deployments" / parent
        path.mkdir(mode=0o700, parents=True)
        for item in (path.parent, fixture.journal):
            item.chmod(0o700)
        override = path / (binding["component"] + "-override.json")
        write_fixture(override, {"services": {}})
        write_fixture(
            path / "request.json",
            {
                "binding": binding,
                "context": {
                    "operation_id": parent,
                    "authorization_id": fixture.authorization,
                },
                "verifier_store": str(fixture.root),
                "request_budget": 1,
                "automatic_retry": False,
                "override_sha256": portal.sha(override),
            },
        )
        write_fixture(
            path / "provider-command-result.json",
            {"returncode": 0, "automatic_retry": False},
        )

    def commission_current(self, fixture, verifier):
        store = fixture.root / "current-store"
        store.mkdir(mode=0o700)
        fixture.current, fixture.verifier = store, verifier
        subprocess.run(
            [owner.OPENSSL, "genpkey", "-algorithm", "ED25519", "-out"]
            + [str(store / "signing.pem")],
            check=True,
            capture_output=True,
        )
        (store / "public.pem").write_bytes(
            subprocess.check_output(
                [owner.OPENSSL, "pkey", "-in", str(store / "signing.pem"), "-pubout"]
            )
        )
        write_fixture(store / "policy.json", fixture.current_policy)
        db = sqlite3.connect(store / "records.sqlite")
        db.executescript(owner_fixture.SCHEMA)
        db.close()
        for path in store.iterdir():
            path.chmod(0o600)
        trust = {
            "installation_id": str(uuid4()),
            "key_id": portal.sha(store / "public.pem"),
            "verifier_sha256": portal.sha(verifier),
            "policy_sha256": portal.sha(store / "policy.json"),
            "openssl_sha256": portal.sha(portal.OPENSSL),
            "runner_root": str(fixture.root),
        }
        write_fixture(store / "trust.json", trust)
        registry = json.loads(fixture.anchor.read_bytes())
        registry["installations"][str(store)] = {**trust, "active": True}
        write_fixture(fixture.anchor, registry)

    def current_store(self, fixture, **options):
        with patch.object(owner, "__file__", str(fixture.verifier)):
            store = owner.Store(
                fixture.current, owner_fixture.CI(), uid=os.getuid(), **options
            )
        self.addCleanup(store.db.close)
        return store

    def close(self, fixture, *, binding=None, path=None):
        store = self.current_store(fixture)
        context = store.put("context", binding or fixture.next_binding, {})["record"]
        closure = store.close_previous(context["id"], path or fixture.path)["record"]
        return store, closure

    def history(self, fixture, *, binding=None, image="sha256:" + "5" * 64):
        component = fixture.binding["component"]
        module = MODULES[component]
        plan = {
            "verifier_store": str(fixture.current),
            "runtime": {"mounts": []},
            "baseline": {module.TARGET: {"image": image}},
        }
        arguments = (plan,)
        if component == "api":
            arguments = (binding or fixture.next_binding, plan)
        with (
            patch.object(module, "ROOT", fixture.journal),
            patch.object(owner, "Store", side_effect=AssertionError("issuing Store")),
            patch.object(portal, "docker", side_effect=AssertionError("provider")),
        ):
            module.previous_operations(*arguments)

    def change(self, path, **values):
        value = json.loads(path.read_bytes())
        value.update(values)
        write_fixture(path, value)

    def test_accepted_releases_survive_the_rename_and_the_openssl_update(self):
        for component, repository in [
            ("api", portal.FORMER_REPOSITORY),
            ("worker", portal.FORMER_REPOSITORY),
            ("api", CURRENT),
            ("worker", CURRENT),
        ]:
            with self.subTest(component=component, repository=repository):
                fixture = self.fixture(component, repository=repository)
                names = ("records.sqlite", "trust.json", "policy.json", "signing.pem")
                before = [portal.sha(fixture.root / name) for name in names]
                self.history(fixture)
                self.assertEqual(
                    before, [portal.sha(fixture.root / name) for name in names]
                )

    def test_former_name_is_never_valid_for_a_new_release(self):
        binding = {"repository": portal.FORMER_REPOSITORY, "component": "api"}
        for check in (
            portal.portal_component_scope,
            lambda b: portal.component_plan_path(b, Path("/synthetic/plan.json")),
            lambda b: portal.component_plan_source(b, {"schema_version": 1}, "api"),
            lambda b: portal.component_artifact_folder(Path("/synthetic"), b),
        ):
            with self.assertRaisesRegex(portal.Refused, "PORTAL_COMPONENT_REPOSITORY"):
                check(binding)
        for changed in (
            {"repository": "DruHustle/onesa-robot"},
            {"component": "frontend"},
            {"component": "identity"},
            {"component": "worker"},
        ):
            with self.subTest(changed=changed), self.assertRaises(portal.Refused):
                portal.historical_component_scope({**binding, **changed}, "api")

    def test_folder_names_must_match_the_repository_name(self):
        for repository, folder in [
            (portal.FORMER_REPOSITORY, "onesa-portal-frontend"),
            (CURRENT, "onesa-company-portal-frontend"),
        ]:
            fixture = self.fixture(repository=repository, folder=folder)
            with (
                self.subTest(repository=repository),
                self.assertRaisesRegex(
                    portal.Refused, "COMPLETE_FRONTEND_ARCHIVE_REQUIRED"
                ),
            ):
                self.history(fixture)

    def test_unaccepted_or_revoked_release_still_blocks(self):
        for component, code in [
            ("api", "SIGNED_API_CLOSURE_REQUIRED"),
            ("worker", "ACCEPTED_API_VERIFICATION_REQUIRED"),
        ]:
            fixture = self.fixture(component, accepted=False)
            with (
                self.subTest(component=component),
                self.assertRaisesRegex(portal.Refused, code),
            ):
                self.history(fixture)
        fixture = self.fixture()
        fixture.store.db.execute("UPDATE records SET revoked=1 WHERE kind='context'")
        with self.assertRaisesRegex(portal.Refused, "MISSING_OR_REVOKED"):
            self.history(fixture)

    def test_updated_openssl_still_checks_every_old_signature(self):
        fixture = self.fixture()
        row = fixture.store.db.execute(
            "SELECT envelope FROM records WHERE id=?", (fixture.operation,)
        ).fetchone()[0]
        envelope = json.loads(row)
        envelope["record"]["details"]["unreviewed"] = True
        fixture.store.db.execute(
            "UPDATE records SET envelope=? WHERE id=?",
            (portal.canonical(envelope).decode(), fixture.operation),
        )
        with self.assertRaisesRegex(portal.Refused, "PINNED_COMMAND_FAILED"):
            self.history(fixture)

    def test_only_the_running_commissioned_installation_can_vouch_for_openssl(self):
        fixture = self.fixture()
        self.history(fixture)
        trust = fixture.current / "trust.json"
        for path, values, code in [
            (trust, {"openssl_sha256": "8" * 64}, "SIGNATURE_TOOL_CHANGED"),
            (trust, {"verifier_sha256": "8" * 64}, "ISSUER_NOT_COMMISSIONED"),
            (trust, {"installation_id": str(uuid4())}, "ISSUER_NOT_COMMISSIONED"),
            (
                fixture.current / "policy.json",
                {"changed": True},
                "ISSUER_CUSTODY_PIN_CHANGED",
            ),
        ]:
            original = path.read_bytes()
            self.change(path, **values)
            with (
                self.subTest(values=values),
                self.assertRaisesRegex(portal.Refused, code),
            ):
                self.history(fixture)
            path.write_bytes(original)
        portal.VERIFIER.write_bytes(portal.VERIFIER.read_bytes() + b"# changed\n")
        with self.assertRaisesRegex(portal.Refused, "ISSUER_CUSTODY_PIN_CHANGED"):
            self.history(fixture)

    def test_without_a_current_installation_the_old_openssl_pin_stays_strict(self):
        fixture = self.fixture()
        with self.assertRaisesRegex(portal.Refused, "SIGNATURE_TOOL_CHANGED"):
            portal.verify_historical_operation(
                fixture.binding, fixture.operation, str(fixture.root)
            )
        # A current invocation has no way to select another installation's pin.
        with self.assertRaises(TypeError):
            portal.verify_invocation(
                fixture.binding, {}, "deploy", {}, current_store=str(fixture.current)
            )

    def test_original_installation_custody_is_still_required(self):
        fixture = self.fixture()
        for path in [
            fixture.root / "public.pem",
            fixture.root / "policy.json",
            fixture.directory / "oracle_owner.py",
            fixture.directory / "runners/oracle_portal_api.py",
            fixture.directory / "tool-source.tar",
        ]:
            original = path.read_bytes()
            path.write_bytes(original + b"\nchanged\n")
            with self.subTest(path=path.name), self.assertRaises(portal.Refused):
                self.history(fixture)
            path.write_bytes(original)
        self.change(fixture.directory / "installation.json", repository=CURRENT)
        with self.assertRaisesRegex(portal.Refused, "INSTALLATION_RECEIPT_CHANGED"):
            self.history(fixture)

    def test_scanner_history_rules_are_unchanged(self):
        fixture = self.fixture("scanner")
        with (
            patch.object(scanner, "ROOT", fixture.journal),
            self.assertRaisesRegex(portal.Refused, "PORTAL_COMPONENT_REPOSITORY"),
        ):
            scanner.previous_operations()

    def test_signed_closure_releases_one_completed_unaccepted_api_request(self):
        fixture = self.fixture(accepted=False)
        with self.assertRaisesRegex(portal.Refused, "SIGNED_API_CLOSURE_REQUIRED"):
            self.history(fixture)
        ledger = portal.sha(fixture.root / "records.sqlite")
        _, closure = self.close(fixture)
        self.assertEqual(closure["details"]["outcome"], "COMPLETED_NEVER_ACCEPTED")
        self.history(fixture)
        # The old request is neither accepted, repeated nor revoked.
        self.assertEqual(portal.sha(fixture.root / "records.sqlite"), ledger)
        self.assertEqual(
            fixture.store.db.execute("SELECT state FROM deployments").fetchall(),
            [("request-recorded",)],
        )

    def test_closure_names_exact_files_and_a_replaced_release(self):
        fixture = self.fixture(accepted=False)
        self.close(fixture)
        self.history(fixture)
        result = fixture.path / "provider-command-result.json"
        request = fixture.path / "request.json"
        for path, value, code in [
            (result, {"returncode": 1, "automatic_retry": False}, "OUTCOME"),
            (result, {"returncode": False, "automatic_retry": False}, "OUTCOME"),
            (result, {"returncode": 0, "automatic_retry": True}, "OUTCOME"),
            (result, {"state": "TIMED_OUT_OUTCOME_UNCERTAIN"}, "OUTCOME"),
            (result, None, "OUTCOME"),
            (
                fixture.path / "api-override.json",
                {"services": {"other": {}}},
                "PREVIOUS_API_REQUEST_IDENTITY_CHANGED",
            ),
            (
                request,
                {**portal.read(request), "request_budget": 2},
                "PREVIOUS_API_REQUEST_IDENTITY_CHANGED",
            ),
            (
                request,
                {**portal.read(request), "note": "added later"},
                "SIGNED_API_CLOSURE_REQUIRED",
            ),
        ]:
            original = path.read_bytes()
            path.unlink() if value is None else write_fixture(path, value)
            with self.subTest(value=value), self.assertRaisesRegex(portal.Refused, code):
                self.history(fixture)
            path.write_bytes(original)
            path.chmod(0o600)
        with self.assertRaisesRegex(portal.Refused, "RELEASE_NOT_REPLACED"):
            self.history(fixture, image=fixture.binding["artifact_digest"])
        for key in ("candidate_commit", "source_tree"):
            same = {**fixture.next_binding, key: fixture.binding[key]}
            with self.assertRaisesRegex(portal.Refused, "RELEASE_NOT_REPLACED"):
                self.history(fixture, binding=same)

    def test_revoked_foreign_or_altered_closure_does_not_count(self):
        fixture = self.fixture(accepted=False)
        store, closure = self.close(
            fixture, binding={**fixture.next_binding, "build_sha256": "2" * 64}
        )
        with self.assertRaisesRegex(portal.Refused, "SIGNED_API_CLOSURE_REQUIRED"):
            self.history(fixture)
        store, closure = self.close(fixture)
        self.history(fixture)
        for identity, code in [
            (closure["id"], "SIGNED_API_CLOSURE_REQUIRED"),
            (closure["parent"], "MISSING_OR_REVOKED"),
        ]:
            store.db.execute("UPDATE records SET revoked=1 WHERE id=?", (identity,))
            with self.subTest(code=code), self.assertRaisesRegex(portal.Refused, code):
                self.history(fixture)
            store.db.execute("UPDATE records SET revoked=0 WHERE id=?", (identity,))
        row = store.db.execute(
            "SELECT envelope FROM records WHERE id=?", (closure["id"],)
        ).fetchone()[0]
        envelope = json.loads(row)
        envelope["record"]["expires_at"] = envelope["record"]["issued_at"]
        store.db.execute(
            "UPDATE records SET envelope=? WHERE id=?",
            (portal.canonical(envelope).decode(), closure["id"]),
        )
        with self.assertRaisesRegex(portal.Refused, "PINNED_COMMAND_FAILED"):
            self.history(fixture)

    def test_closure_cannot_hide_a_damaged_old_release(self):
        fixture = self.fixture(accepted=False)
        self.close(fixture)
        fixture.store.db.execute(
            "UPDATE records SET envelope=replace(envelope,'\"details\":{}','\"details\":{\"x\":1}') WHERE kind='qualification'"
        )
        with self.assertRaisesRegex(portal.Refused, "PINNED_COMMAND_FAILED"):
            self.history(fixture)

    def test_closure_stays_valid_only_through_a_later_accepted_release(self):
        for accepted in (True, False):
            older = self.fixture(accepted=False)
            later = self.fixture(repository=CURRENT, accepted=accepted, base=older)
            context = later.store.put("context", later.binding, {})["record"]["id"]
            later.store.close_previous(context, older.path)
            with self.subTest(accepted=accepted):
                if accepted:
                    self.history(later)
                else:
                    with self.assertRaisesRegex(
                        portal.Refused, "SIGNED_API_CLOSURE_REQUIRED"
                    ):
                        self.history(later)

    def test_owner_tool_closes_only_a_completed_older_api_request(self):
        fixture = self.fixture(accepted=False)
        store = self.current_store(fixture)
        context = store.put("context", fixture.next_binding, {})["record"]["id"]
        request = fixture.path / "request.json"
        original = portal.read(request)
        for changed in [
            {"verifier_store": str(fixture.current)},
            {"binding": {**original["binding"], "component": "worker"}},
            {"binding": {**original["binding"], "target_environment": "staging"}},
            {"context": {**original["context"], "operation_id": str(uuid4())}},
        ]:
            write_fixture(request, {**original, **changed})
            with self.subTest(changed=list(changed)), self.assertRaises(owner.Rejected):
                store.close_previous(context, fixture.path)
        write_fixture(request, original)
        result = fixture.path / "provider-command-result.json"
        for value in [
            {"returncode": 1, "automatic_retry": False},
            {"state": "TIMED_OUT_OUTCOME_UNCERTAIN", "automatic_retry": False},
        ]:
            write_fixture(result, value)
            with self.subTest(value=value), self.assertRaises(owner.Rejected):
                store.close_previous(context, fixture.path)
        write_fixture(result, {"returncode": 0, "automatic_retry": False})
        request.chmod(0o644)
        with self.assertRaises(owner.Rejected):
            store.close_previous(context, fixture.path)
        request.chmod(0o600)
        intent = store.put("deployment-intent", fixture.next_binding, {})["record"]["id"]
        for record in (intent, str(uuid4())):
            with self.assertRaises(owner.Rejected):
                store.close_previous(record, fixture.path)
        late = self.current_store(
            fixture, clock=lambda: owner.timestamp() + timedelta(hours=2)
        )
        with self.assertRaisesRegex(owner.Rejected, "expired"):
            late.close_previous(context, fixture.path)
        count = "SELECT count(*) FROM records WHERE kind='previous-operation-closure'"
        self.assertEqual(store.db.execute(count).fetchone()[0], 0)
        store.close_previous(context, fixture.path)
        self.assertEqual(store.db.execute(count).fetchone()[0], 1)

    def test_closure_phase_is_not_a_release_invocation(self):
        for phase in ("closure", "unknown"):
            with self.assertRaisesRegex(portal.Refused, "RUNNER_PHASE_SCOPE"):
                portal.verify_invocation(
                    {}, {"closure_id": str(uuid4())}, phase, {}, dependency=True
                )

    def test_command_line_takes_the_older_folder_for_closing_only(self):
        for arguments in (
            ["revoke", "--record", str(uuid4()), "--previous", "/synthetic"],
            ["close-previous", "--record", str(uuid4())],
        ):
            with (
                self.subTest(action=arguments[0]),
                patch("sys.argv", ["oracle_owner.py", *arguments, "--store", "/none"]),
                patch.object(owner.os, "geteuid", return_value=0),
                patch.dict(os.environ, {"GITHUB_ACTIONS": ""}),
                patch.object(owner, "Store", side_effect=AssertionError("opened")),
                self.assertRaisesRegex(owner.Rejected, "close-previous only"),
            ):
                owner.main()


if __name__ == "__main__":
    unittest.main()
