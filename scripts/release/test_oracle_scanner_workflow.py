"""Synthetic scanner dependency scope tests; no issuer, Docker or database I/O."""

import contextlib
import copy
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import oracle_portal as r
import oracle_portal_api as api
import oracle_portal_scanner as scanner
import oracle_portal_scanner_workflow as workflow
import oracle_portal_worker as worker
import test_oracle_portal_scanner as fixture


class WorkflowScopeTests(unittest.TestCase):
    def private_fixture(self):
        binding, plan = fixture.inputs()
        now = r.now()
        expiry = (
            (now + workflow.dt.timedelta(minutes=30)).isoformat().replace("+00:00", "Z")
        )
        plan["workflow"]["expires_at"] = expiry
        context_id = str(uuid4())
        owner = {
            "schema_version": 1,
            "state": "STAGING_CUSTODY_NOT_AUTHORIZATION",
            **{
                key: binding[key]
                for key in ["candidate_commit", "source_tree", "artifact_digest"]
            },
            "owner_uri": "synthetic-owner-fixture-only",
            "runtime_password": "synthetic-runtime-fixture-only",
            "created_at": now.isoformat().replace("+00:00", "Z"),
            "expires_at": expiry,
        }
        storage = {
            "S3_ENDPOINT": "https://synthetic-store.invalid",
            "S3_BUCKET": "owned-synthetic-fixture",
            "AWS_ACCESS_KEY_ID": "synthetic-key-id",
            "AWS_SECRET_ACCESS_KEY": "synthetic-key-value",
        }
        stage = {
            "Config": {"Env": [key + "=" + value for key, value in storage.items()]}
        }
        plan["baseline"]["onesa-portal-oracle-api-staging-1"] = {"synthetic": "stage"}
        plan["baseline"]["onesa-portal-oracle-production-worker-1"] = {
            "source": "9" * 40,
            "image": "sha256:" + "a" * 64,
        }
        records = [
            {
                "kind": "context",
                "id": context_id,
                "binding": binding,
                "details": {"ci": [{"run_id": 4711}]},
            }
        ]
        pins = {
            "runtime.env": "3",
            "cert.pem": "5",
            "key.pem": "6",
            "owner.json": "7",
            "portal-production.env": "4",
        }
        self.enterContext(patch.object(r, "private", side_effect=Path))
        self.enterContext(
            patch.object(r, "sha", side_effect=lambda path: pins[Path(path).name] * 64)
        )
        self.enterContext(patch.object(r, "read", return_value=owner))
        self.enterContext(patch.object(r, "now", return_value=now))
        self.enterContext(patch.object(r, "runtime_values", return_value=storage))
        self.enterContext(
            patch.object(r, "summary", return_value={"synthetic": "stage"})
        )
        self.enterContext(patch.object(r, "healthy", return_value=True))
        docker = self.enterContext(
            patch.object(r, "docker", return_value=r.canonical([stage]))
        )
        return binding, plan, context_id, records, docker

    def test_private_fixture_binds_the_existing_oracle_production_worker(self):
        binding, plan, context_id, records, docker = self.private_fixture()
        result = workflow.private_input(
            binding, plan, Path("/synthetic"), context_id, records
        )
        self.assertEqual(
            result["worker_probe"]["rollback"],
            {"source": "9" * 40, "artifact_digest": "sha256:" + "a" * 64},
        )
        self.assertEqual(result["worker_probe"]["ci_run_id"], 4711)
        docker.assert_called_once_with("inspect", "onesa-portal-oracle-api-staging-1")

    def test_missing_or_malformed_retained_worker_cannot_use_a_similarly_named_baseline(
        self,
    ):
        binding, plan, context_id, records, _docker = self.private_fixture()
        original = plan["baseline"].pop("onesa-portal-oracle-production-worker-1")
        plan["baseline"]["onesa-portal-production-worker-1"] = original
        for replacement in [
            None,
            {**original, "source": "main"},
            {**original, "image": "mutable:tag"},
        ]:
            if replacement is not None:
                plan["baseline"]["onesa-portal-oracle-production-worker-1"] = (
                    replacement
                )
            with (
                self.subTest(replacement=replacement),
                self.assertRaisesRegex(r.Refused, "RETAINED_WORKER_IDENTITY_REQUIRED"),
            ):
                workflow.private_input(
                    binding, plan, Path("/synthetic"), context_id, records
                )

    def test_application_keeps_its_separate_build_artifact_and_current_source(self):
        binding, plan = fixture.inputs()
        result = workflow.validate_plan(binding, plan)
        self.assertEqual(
            result["application_binding"]["candidate_commit"],
            binding["candidate_commit"],
        )
        self.assertNotEqual(
            result["application_binding"]["artifact_digest"], binding["artifact_digest"]
        )
        self.assertNotEqual(
            result["application_binding"]["build_sha256"], binding["build_sha256"]
        )

    def test_foreign_component_source_environment_artifact_or_runtime_cannot_transfer_evidence(
        self,
    ):
        for change in [
            lambda p: p["workflow"]["application_binding"].update(component="api"),
            lambda p: p["workflow"]["application_binding"].update(
                candidate_commit="f" * 40
            ),
            lambda p: p["workflow"]["application_binding"].update(
                source_sha256="f" * 64
            ),
            lambda p: p["workflow"]["application_binding"].update(
                target_environment="staging"
            ),
            lambda p: p["workflow"]["application_binding"].update(
                artifact_digest="sha256:" + "e" * 64
            ),
            lambda p: p["workflow"].update(runtime_sha256="f" * 64),
            lambda p: p["workflow"].update(owner_custody_sha256="unverified"),
            lambda p: p["workflow"].update(owner_approved=True),
        ]:
            binding, plan = fixture.inputs()
            change(plan)
            with self.assertRaises(r.Refused):
                workflow.validate_plan(binding, plan)

    def test_changed_dependency_or_owner_custody_invalidates_the_parent_configuration(
        self,
    ):
        binding, plan = fixture.inputs()
        for field in [
            "certificate_sha256",
            "private_key_sha256",
            "owner_custody_sha256",
            "application_scan_sha256",
        ]:
            changed = copy.deepcopy(plan)
            changed["workflow"][field] = "f" * 64
            with (
                self.subTest(field=field),
                self.assertRaisesRegex(r.Refused, "CONFIGURATION_CHANGED"),
            ):
                scanner.validate_plan(binding, changed)

    def test_historical_inspection_does_not_require_renewed_staging_credentials(self):
        binding, plan = fixture.inputs()
        plan["workflow"]["expires_at"] = "2020-01-01T00:00:00.000Z"
        with patch.object(r, "read") as read, patch.object(r, "docker") as docker:
            workflow.validate_plan(binding, plan)
        read.assert_not_called()
        docker.assert_not_called()

    def test_changed_source_refuses_before_any_dependency_execution(self):
        binding, plan = fixture.inputs()
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            (folder / "source.tar").write_bytes(b"changed source after qualification")
            with (
                patch.object(r, "private", side_effect=lambda path, **_kw: Path(path)),
                patch.object(r, "docker") as docker,
                self.assertRaisesRegex(r.Refused, "SOURCE_ARCHIVE_CHANGED"),
            ):
                workflow.verify_application(binding, plan, folder)
            docker.assert_not_called()

    def test_failed_observation_preserves_private_output_without_retry_or_success(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            result = SimpleNamespace(
                returncode=1,
                stdout=b'{"state":"FAILED_NOT_QUALIFIED"}',
                stderr=b"synthetic private diagnostic",
            )
            with (
                patch.object(
                    workflow.subprocess, "run", return_value=result
                ) as command,
                self.assertRaises(r.Refused),
            ):
                workflow.private_probe(
                    "run",
                    "synthetic-image",
                    data=b"synthetic-private-input",
                    observations=folder,
                )
            self.assertEqual(command.call_count, 1)
            self.assertEqual(
                (folder / "workflow-command.stderr").read_bytes(), result.stderr
            )
            self.assertEqual(
                (folder / "workflow-command.stderr").stat().st_mode & 0o777, 0o600
            )
            self.assertFalse(
                json.loads((folder / "workflow-command-result.json").read_bytes())[
                    "automatic_retry"
                ]
            )

    def test_only_the_pinned_private_staging_database_is_accepted(self):
        network = {"Internal": True}
        row = {
            "Id": "d" * 64,
            "Image": "sha256:" + "a" * 64,
            "NetworkSettings": {"Networks": {workflow.STAGING_DATABASE_NETWORK: {
                "Aliases": [workflow.STAGING_DATABASE_HOST]}}},
            "HostConfig": {"PortBindings": {}},
            "Mounts": [{"Source": workflow.STAGING_DATABASE_CA, "Destination": "/run/tls/server.crt", "RW": False}],
        }
        plan = {"baseline": {workflow.STAGING_DATABASE: "d" * 64,
                             workflow.PRODUCTION_DATABASE: {"image": "sha256:" + "a" * 64}}}

        def check(row, network, plan=plan, healthy=True):
            answers = {"inspect": row, "network": network}
            with (
                patch.object(r, "docker", side_effect=lambda *a: r.canonical([answers[a[0]]])),
                patch.object(r, "summary", side_effect=lambda value: value["Id"]),
                patch.object(r, "healthy", return_value=healthy),
            ):
                return workflow.staging_database(plan)

        self.assertEqual(check(row, network),
                         ["-v", workflow.STAGING_DATABASE_CA + ":/run/onesa/portal-db-ca.crt:ro"])
        attached = row["NetworkSettings"]["Networks"]
        for change in [
            {"Id": "e" * 64},
            {"Image": "sha256:" + "b" * 64},
            {"HostConfig": {"PortBindings": {"5432/tcp": [{"HostPort": "5432"}]}}},
            {"NetworkSettings": {"Networks": {**attached, "onesa-portal-database-production": {"Aliases": []}}}},
            {"NetworkSettings": {"Networks": {workflow.STAGING_DATABASE_NETWORK: {"Aliases": ["other"]}}}},
            {"Mounts": []},
            {"Mounts": [{**row["Mounts"][0], "RW": True}]},
            {"Mounts": [{**row["Mounts"][0], "Source": "/etc/onesa/production-databases/portal/server.crt"}]},
        ]:
            with self.subTest(change=change), self.assertRaisesRegex(r.Refused, "STAGING_DATABASE_RUNTIME_CHANGED"):
                check({**row, **change}, network)
        only_staging = {"baseline": {workflow.STAGING_DATABASE: "d" * 64}}
        for arguments in [(row, {"Internal": False}), (row, network, {"baseline": {}}),
                          (row, network, only_staging), (row, network, plan, False)]:
            with self.assertRaisesRegex(r.Refused, "STAGING_DATABASE_RUNTIME_CHANGED"):
                check(*arguments)

    def test_a_network_in_the_fixed_range_refuses_and_is_never_removed(self):
        def check(component, *subnets, returncode=0):
            rows = [{"IPAM": {"Config": None}}, *({"IPAM": {"Config": [{"Subnet": s}]}} for s in subnets)]
            with (
                patch.object(r, "docker", return_value=b"one\ntwo\n") as docker,
                patch.object(workflow.subprocess, "run",
                             return_value=SimpleNamespace(returncode=returncode, stdout=r.canonical(rows))) as run,
            ):
                try:
                    workflow.free_range(component)
                finally:
                    self.assertEqual([call.args[:2] for call in docker.call_args_list], [("network", "ls")])
                    self.assertEqual([call.args[0][1:] for call in run.call_args_list],
                                     [["network", "inspect", "one", "two"]])

        ranges = workflow.QUALIFICATION_SUBNETS
        for component, own in ranges.items():
            others = [value for name, value in ranges.items() if name != component]
            check(component, "172.17.0.0/16", "10.245.251.64/28", "fd00::/64", *others)
            # A network that ends between listing and reading is only left out.
            check(component, "172.17.0.0/16", returncode=1)
            for used in [own, "10.245.251.0/24", "10.0.0.0/8"]:
                with (self.subTest(component=component, used=used),
                      self.assertRaisesRegex(r.Refused, "QUALIFICATION_NETWORK_RANGE_IN_USE")):
                    check(component, "172.17.0.0/16", used)
        with (
            patch.object(r, "docker", return_value=b""),
            patch.object(workflow.subprocess, "run", return_value=SimpleNamespace(returncode=1, stdout=b"")),
            self.assertRaisesRegex(r.Refused, "QUALIFICATION_NETWORKS_UNREADABLE"),
        ):
            workflow.free_range("api")

    def test_each_check_first_requires_its_own_range_and_then_uses_it(self):
        context = {"context_id": str(uuid4())}
        for component, module in [("api", api), ("worker", worker)]:
            with self.subTest(component=component), tempfile.TemporaryDirectory() as directory:
                steps = []

                def docker(*arguments, **_options):
                    steps.append(arguments)
                    raise r.Refused("STOP_AFTER_CREATE")

                with (
                    patch.object(module, "ROOT", Path(directory)),
                    patch.object(module, "component_lock", contextlib.nullcontext),
                    patch.object(module.common, "capacity"),
                    patch.object(module, "retained"),
                    patch.object(module.workflows, "free_range", side_effect=steps.append),
                    patch.object(module.subprocess, "run", return_value=SimpleNamespace(returncode=1)),
                    patch.object(r, "docker", side_effect=docker),
                    self.assertRaisesRegex(r.Refused, "STOP_AFTER_CREATE"),
                ):
                    module.staging({}, {}, context, Path(directory), [])
                self.assertEqual(steps[0], component)
                self.assertEqual(steps[1][:4], ("network", "create", "--subnet",
                                                workflow.QUALIFICATION_SUBNETS[component]))
                self.assertEqual(len(steps), 2)
                # Refusing the range leaves no trace of an attempt.
                with (
                    patch.object(module, "ROOT", Path(directory) / "unused"),
                    patch.object(module, "component_lock", contextlib.nullcontext),
                    patch.object(module.common, "capacity"),
                    patch.object(module, "retained"),
                    patch.object(module.workflows, "free_range", side_effect=r.Refused("RANGE")),
                    self.assertRaisesRegex(r.Refused, "RANGE"),
                ):
                    module.staging({}, {}, context, Path(directory), [])
                self.assertFalse((Path(directory) / "unused").exists())

    def test_scanner_check_first_requires_its_own_range_and_then_uses_it(self):
        with tempfile.TemporaryDirectory() as directory:
            with (
                patch.object(scanner, "ROOT", Path(directory)),
                patch.object(scanner, "staging_capacity"),
                patch.object(scanner, "retained"),
                patch.object(scanner.workflows, "free_range", side_effect=r.Refused("RANGE")) as free,
                patch.object(scanner, "stage_one") as stage,
                self.assertRaisesRegex(r.Refused, "RANGE"),
            ):
                scanner.staging_once({}, {}, {"context_id": str(uuid4())}, Path(directory), [])
            free.assert_called_once_with("scanner")
            stage.assert_not_called()
            self.assertEqual(list(Path(directory).iterdir()), [])
        operation, created = str(uuid4()), []

        def docker(*arguments, **_options):
            if arguments[0] == "run":
                return b"1000\n"
            if arguments[:2] == ("volume", "inspect"):
                return r.canonical([{"Driver": "local", "Mountpoint": "/var/lib/docker/volumes/synthetic/_data",
                                     "Labels": {"org.onesa.scanner-qualification": operation}}])
            if arguments[:2] == ("network", "create"):
                created.append(arguments)
                raise r.Refused("STOP_AFTER_CREATE")
            return b""

        with (
            patch.object(scanner, "public_definitions", return_value={}),
            # A real Docker host has this folder, but only root may look into it.
            patch.object(scanner.Path, "is_symlink", return_value=False),
            patch.object(scanner.os, "chown"),
            patch.object(scanner.os, "chmod"),
            patch.object(scanner.subprocess, "run", return_value=SimpleNamespace(returncode=1, stdout=b"")),
            patch.object(r, "docker", side_effect=docker),
            contextlib.suppress(r.Refused),
        ):
            scanner.stage_one("sha256:" + "a" * 64, {}, Path("/synthetic"), operation, "candidate")
        self.assertEqual(len(created), 1)
        self.assertEqual(created[0][created[0].index("--subnet") + 1], workflow.QUALIFICATION_SUBNETS["scanner"])

    def test_checks_run_only_beside_the_verified_staging_database(self):
        binding, plan = fixture.inputs()
        context_id = str(uuid4())
        network, volume = "synthetic-check-network", "onesa-sq-" + "a" * 16 + "-candidate_scanner_socket"
        database = {
            "Image": "sha256:" + "a" * 64,
            "NetworkSettings": {"Networks": {workflow.STAGING_DATABASE_NETWORK: {
                "Aliases": [workflow.STAGING_DATABASE_HOST]}}},
            "HostConfig": {"PortBindings": {}},
            "Mounts": [{"Source": workflow.STAGING_DATABASE_CA, "Destination": "/run/tls/server.crt", "RW": False}],
        }
        plan["baseline"][workflow.STAGING_DATABASE] = {"image": database["Image"]}
        plan["baseline"][workflow.PRODUCTION_DATABASE] = {"image": database["Image"]}
        owned = {"Labels": {"org.onesa.scanner-qualification": context_id}}
        answers = {("inspect", workflow.STAGING_DATABASE): database, ("network", network): owned, ("volume", volume): owned,
                   ("network", workflow.STAGING_DATABASE_NETWORK): {"Internal": True}}

        def observe():
            with tempfile.TemporaryDirectory() as directory:
                folder = Path(directory)
                (folder / "workflow").mkdir()
                for name in ["cert.pem", "key.pem", "runtime.env", "tool.mjs"]:
                    (folder / "workflow" / name).write_bytes(b"synthetic")
                files = {"scripts/release/" + name: "0" * 64 for name in workflow.NODE_FILES}
                with (
                    patch.object(workflow, "verify_application", return_value=plan["workflow"]["application_binding"]),
                    patch.object(workflow, "private_input", return_value={"worker_probe": {"ci_run_id": 1}}),
                    patch.object(r, "trusted_toolchain", return_value={"workflow_files": files}),
                    patch.object(r, "pinned_public_file", return_value=folder / "workflow/tool.mjs"),
                    patch.object(r, "private", side_effect=lambda path, **_options: Path(path)),
                    patch.object(r, "docker", side_effect=lambda *a, **_options: r.canonical([answers[a[0], a[-1]]])),
                    patch.object(r, "summary", side_effect=lambda row: {"image": row["Image"]}),
                    patch.object(r, "healthy", return_value=True),
                    patch.object(workflow.os, "chown"),
                    patch.object(workflow.subprocess, "run", return_value=SimpleNamespace(returncode=1)),
                    patch.object(workflow, "private_probe", side_effect=r.Refused("STOP_AT_CHECKS")) as probe,
                ):
                    with self.assertRaises(r.Refused) as refused:
                        workflow.observe(binding, plan, folder, context_id, [], network, volume, folder)
                return str(refused.exception), probe

        reason, probe = observe()
        self.assertEqual((reason, probe.call_count), ("STOP_AT_CHECKS", 1))
        command = probe.call_args.args
        self.assertEqual([command[i + 1] for i, value in enumerate(command) if value == "--network"],
                         [network, workflow.STAGING_DATABASE_NETWORK])
        mounts = [command[i + 1] for i, value in enumerate(command) if value == "-v"]
        self.assertIn(workflow.STAGING_DATABASE_CA + ":/run/onesa/portal-db-ca.crt:ro", mounts)
        database["Image"] = "sha256:" + "b" * 64
        reason, probe = observe()
        self.assertEqual((reason, probe.call_count), ("STAGING_DATABASE_RUNTIME_CHANGED", 0))

    def test_interrupted_observation_retains_its_actual_partial_output_and_requires_inspection(
        self,
    ):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            interrupted = subprocess.TimeoutExpired(
                "synthetic", 300, output=b"partial", stderr=b"private"
            )
            with (
                patch.object(
                    workflow.subprocess, "run", side_effect=interrupted
                ) as command,
                self.assertRaisesRegex(r.Refused, "INTERRUPTED_INSPECT_ONLY"),
            ):
                workflow.private_probe(
                    "run",
                    "synthetic-image",
                    data=b"synthetic-private-input",
                    observations=folder,
                )
            self.assertEqual(command.call_count, 1)
            self.assertEqual(
                (folder / "workflow-command.stdout").read_bytes(), b"partial"
            )
            self.assertEqual(
                json.loads((folder / "workflow-command-result.json").read_bytes())[
                    "state"
                ],
                "INTERRUPTED_INSPECT_OWNED_FIXTURE_ONLY",
            )
