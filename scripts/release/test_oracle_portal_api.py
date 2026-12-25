"""Synthetic API contract and interruption tests; never hosted authority."""

import copy
import hashlib
import json
import subprocess
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import oracle_portal as r
import oracle_portal_scanner as common
import oracle_portal_api as worker
import oracle_portal_worker as background
import test_oracle_portal_scanner as scanner_fixtures
from test_oracle_portal_scanner import inputs as scanner_inputs


def inputs():
    binding, plan = scanner_inputs()
    application = plan["workflow"]["application_binding"]
    application["component"] = "api"
    binding.update(
        component="api",
        build_sha256=application["build_sha256"],
        artifact_digest=application["artifact_digest"],
    )
    baseline = plan["baseline"]
    baseline[worker.TARGET] = {**baseline.pop("synthetic-0"), "source": "f" * 40}
    baseline[worker.workflows.STAGE] = baseline.pop("synthetic-1")
    plan["runtime"] = {
        "user": "node",
        "entrypoint": ["docker-entrypoint.sh"],
        "command": ["node", "dist/src/server.js"],
        "read_only": True,
        "privileged": False,
        "cap_add": None,
        "cap_drop": ["ALL"],
        "security_opt": ["no-new-privileges:true"],
        "group_add": None,
        "port_bindings": {"8300/tcp": [{"HostIp": "127.0.0.1", "HostPort": "18300"}]},
        "memory": 384 * 1024**2,
        "nano_cpus": 600000000,
        "pids_limit": 128,
        "mounts": [
            {
                "Type": "volume",
                "Name": worker.STORAGE,
                "Destination": "/app/storage",
                "RW": True,
            },
            dict(common.PRODUCTION_DATABASE_CA),
        ],
        "networks": sorted(
            ["synthetic-private-network", common.PRODUCTION_DATABASE_NETWORK]
        ),
        "init": True,
    }
    directory = "/opt/onesa/backends"
    plan["recipe"] = {
        "project": "onesa-portal-oracle-api",
        "directory": directory,
        "files": [{"path": directory + "/portal.yaml", "sha256": "0" * 64}],
        "environment_file": {
            "path": "/etc/onesa/backends/portal.images.env",
            "sha256": "6" * 64,
        },
    }
    plan["production_probe"] = {
        "runtime_path": str(worker.RUNTIME),
        "runtime_sha256": "4" * 64,
        "effective_runtime_sha256": "5" * 64,
    }
    seal(binding, plan)
    return binding, plan


def with_intranet(plan, overlay_sha256="7" * 64):
    """Add the separate sign-in file and its secret mount to a synthetic plan."""
    plan["runtime"]["mounts"].append(
        {
            "Type": "bind",
            "Name": None,
            "Source": str(
                worker.ROOT
                / "deployments"
                / ("intranet-" + "a" * 40)
                / "intranet-client-secret"
            ),
            "Destination": worker.INTRANET_CREDENTIAL_PATH,
            "RW": False,
        }
    )
    plan["recipe"]["files"].append(
        {
            "path": "/var/lib/onesa/portal-api-main-20261212/portal-api-main-compose.json",
            "sha256": overlay_sha256,
        }
    )


def workload(**state):
    """A synthetic container without any health check."""
    return {
        "Config": {},
        "State": {
            "Status": "running",
            "Running": True,
            "Paused": False,
            "Restarting": False,
            "OOMKilled": False,
            "Dead": False,
            **state,
        },
    }


def seal(binding, plan):
    binding["configuration_sha256"] = {
        env: hashlib.sha256(r.canonical(worker.configuration(plan, env))).hexdigest()
        for env in ["staging", "production"]
    }


class ContractTests(unittest.TestCase):
    def test_only_exact_worker_source_and_existing_production_recipe_are_eligible(self):
        binding, plan = inputs()
        self.assertEqual(
            worker.validate_plan(binding, plan),
            worker.ROOT / "artifacts" / binding["source_tree"],
        )
        self.assertEqual(worker.CHECKS, __import__("oracle_owner").REQUIRED_CHECKS)
        for key, value in [
            ("repository", "foreign/repository"),
            ("component", "scanner"),
            ("target_environment", "staging"),
            ("candidate_commit", "f" * 40),
            ("artifact_digest", "sha256:" + "f" * 64),
        ]:
            changed = {**binding, key: value}
            with self.subTest(key=key), self.assertRaises(r.Refused):
                worker.validate_plan(changed, plan)

    def test_new_configuration_binding_cannot_authorize_unsafe_profile(self):
        for change in [
            lambda p: p["runtime"].update(privileged=True),
            lambda p: p["runtime"].update(read_only=False),
            lambda p: p["runtime"].update(memory=768 * 1024**2),
            lambda p: p["runtime"].update(nano_cpus=200000000),
            lambda p: p["runtime"].update(command=["node", "dist/src/jobs/worker.js"]),
            lambda p: p["runtime"].update(port_bindings={"8300/tcp": [{}]}),
            lambda p: p["runtime"]["mounts"][0].update(RW=False),
            lambda p: p["runtime"]["mounts"][0].update(Name="different-volume"),
            lambda p: p["runtime"].update(networks=["synthetic-private-network"]),
            lambda p: p["runtime"]["networks"].append("synthetic-extra-network"),
            lambda p: p["runtime"]["mounts"].pop(1),
            lambda p: p["runtime"]["mounts"][1].update(RW=True),
            lambda p: p["runtime"]["mounts"][1].update(Source="/unbound/ca.crt"),
            lambda p: p["recipe"].update(project="onesa-portal-oracle-staging"),
            lambda p: p["recipe"]["files"][0].update(path="/unbound/compose.yaml"),
            lambda p: p["rollback"].update(automatic=True),
            lambda p: p["production_probe"].update(runtime_path="/unbound/runtime.env"),
        ]:
            binding, plan = inputs()
            change(plan)
            seal(binding, plan)
            with self.subTest(change=change), self.assertRaises(r.Refused):
                worker.validate_plan(binding, plan)

    def test_changed_recipe_or_production_fixture_cannot_reuse_configuration(self):
        for change in [
            lambda p: p["recipe"]["files"][0].update(sha256="1" * 64),
            lambda p: p["production_probe"].update(effective_runtime_sha256="8" * 64),
        ]:
            binding, plan = inputs()
            change(plan)
            with self.assertRaisesRegex(r.Refused, "CONFIGURATION_CHANGED"):
                worker.validate_plan(binding, plan)

    def test_unsigned_actions_or_run_zero_caller_cannot_reach_operations(self):
        binding, plan = inputs()
        for phase in worker.CHECKS:
            with (
                patch.object(r, "read", return_value=plan),
                patch.object(worker, "source_equivalence", return_value={}),
                patch.object(
                    r, "verify_invocation", side_effect=r.Refused("FORGED_OWNER")
                ),
                patch.object(r, "docker") as docker,
                patch.object(r, "command") as command,
            ):
                with self.subTest(phase=phase), self.assertRaises(r.Refused):
                    worker.runner(
                        phase, binding, {"workflow_run_id": 0, "owner_approved": True}
                    )
                docker.assert_not_called()
                command.assert_not_called()


class IntranetOverlayTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.enterContext(patch.object(worker, "ROOT", self.root))
        # Only ownership by root is synthetic; every other custody rule is real.
        self.private = self.enterContext(
            patch.object(r, "private", side_effect=lambda p, **kw: Path(p))
        )
        self.binding, self.plan = inputs()
        with_intranet(self.plan)
        self.item = self.plan["recipe"]["files"][1]
        self.secret = Path(self.plan["runtime"]["mounts"][2]["Source"])
        self.secret.parent.mkdir(parents=True)
        self.secret.write_text("synthetic-secret")
        self.secret.chmod(0o400)
        self.overlay = {
            "services": {
                "production": {
                    "image": "synthetic:previous",
                    "labels": {
                        "org.onesa.source-commit": "f" * 40,
                        "org.onesa.release-operation": "synthetic-previous",
                    },
                    "environment": {
                        **{name: "synthetic" for name in worker.INTRANET_SETTINGS},
                        "ONESA_IDENTITY_PORTAL_CLIENT_SECRET_FILE": worker.INTRANET_CREDENTIAL_PATH,
                    },
                    "volumes": [
                        {
                            "type": "bind",
                            "source": str(self.secret),
                            "target": worker.INTRANET_CREDENTIAL_PATH,
                            "read_only": True,
                            "bind": {"create_host_path": False},
                        }
                    ],
                }
            }
        }

    def check(self):
        path = self.root / "overlay.json"
        path.write_text(json.dumps(self.overlay))
        worker.intranet_overlay(
            self.plan, {"path": str(path), "sha256": r.sha(path)}
        )

    def test_plan_accepts_the_overlay_only_together_with_its_secret_mount(self):
        seal(self.binding, self.plan)
        worker.validate_plan(self.binding, self.plan)
        for change in [
            lambda p: p["recipe"]["files"].pop(1),
            lambda p: p["runtime"]["mounts"].pop(2),
        ]:
            plan = copy.deepcopy(self.plan)
            change(plan)
            seal(self.binding, plan)
            with (
                self.subTest(change=change),
                self.assertRaisesRegex(r.Refused, "API_INTRANET_OVERLAY_REQUIRED"),
            ):
                worker.validate_plan(self.binding, plan)

    def test_plan_refuses_any_other_mount_or_recipe_file(self):
        extra = {**self.plan["runtime"]["mounts"][2], "Destination": "/run/other"}
        for change in [
            lambda p: p["runtime"]["mounts"][2].update(RW=True),
            lambda p: p["runtime"]["mounts"][2].update(Type="volume"),
            lambda p: p["runtime"]["mounts"][2].update(Name="synthetic-volume"),
            lambda p: p["runtime"]["mounts"][2].update(Source="/etc/shadow"),
            lambda p: p["runtime"]["mounts"][2].update(
                Source=str(self.root / "deployments/../intranet-client-secret")
            ),
            lambda p: p["runtime"]["mounts"].append(p["runtime"]["mounts"][2]),
            lambda p: p["runtime"]["mounts"].append(extra),
            lambda p: p["recipe"]["files"].reverse(),
            lambda p: p["recipe"]["files"].append(p["recipe"]["files"][1]),
            lambda p: p["recipe"]["files"].clear(),
            lambda p: p["recipe"]["files"][1].update(path="/tmp/compose.json"),
            lambda p: p["recipe"]["files"][1].update(
                path="/var/lib/onesa/portal-api-main-20261212/../portal-api-main-compose.json"
            ),
            lambda p: p["recipe"]["files"][1].update(sha256="short"),
            lambda p: p["recipe"]["files"][1].update(note="unreviewed"),
        ]:
            plan = copy.deepcopy(self.plan)
            change(plan)
            seal(self.binding, plan)
            with self.subTest(change=change), self.assertRaises(r.Refused):
                worker.validate_plan(self.binding, plan)

    def test_changed_overlay_bytes_cannot_reuse_the_configuration(self):
        seal(self.binding, self.plan)
        self.item["sha256"] = "8" * 64
        with self.assertRaisesRegex(r.Refused, "API_CONFIGURATION_CHANGED"):
            worker.validate_plan(self.binding, self.plan)

    def test_overlay_can_only_carry_the_sign_in_settings_and_secret(self):
        self.check()
        original = copy.deepcopy(self.overlay)
        for change in [
            lambda o, s: o.update(networks={}),
            lambda o, s: o["services"].update(worker={}),
            lambda o, s: s.update(privileged=True),
            lambda o, s: s.update(command=["sh"]),
            lambda o, s: s.pop("volumes"),
            lambda o, s: s["labels"].update(unreviewed="1"),
            lambda o, s: s["environment"].update(PUBLISH_ENABLED="true"),
            lambda o, s: s["environment"].pop("ONESA_IDENTITY_ISSUER"),
            lambda o, s: s["environment"].update(ONESA_IDENTITY_ISSUER=None),
            lambda o, s: s["environment"].update(ONESA_IDENTITY_ISSUER=""),
            lambda o, s: s["environment"].update(
                ONESA_IDENTITY_PORTAL_CLIENT_SECRET_FILE="/run/other"
            ),
            lambda o, s: s["volumes"][0].update(read_only=False),
            lambda o, s: s["volumes"][0].update(source="/etc"),
            lambda o, s: s["volumes"][0]["bind"].update(create_host_path=True),
            lambda o, s: s["volumes"].append(dict(s["volumes"][0])),
        ]:
            self.overlay = copy.deepcopy(original)
            change(self.overlay, self.overlay["services"]["production"])
            with (
                self.subTest(change=change),
                self.assertRaisesRegex(r.Refused, "API_INTRANET_OVERLAY"),
            ):
                self.check()

    def test_unsafe_missing_or_changed_files_stop_before_any_container_change(self):
        self.secret.chmod(0o444)
        with self.assertRaisesRegex(r.Refused, "API_INTRANET_SECRET_CUSTODY"):
            self.check()
        self.secret.unlink()
        self.secret.symlink_to(self.root / "elsewhere")
        with self.assertRaisesRegex(r.Refused, "API_INTRANET_SECRET_CUSTODY"):
            self.check()
        self.secret.unlink()
        with self.assertRaises(FileNotFoundError):
            self.check()
        path = self.root / "overlay.json"
        with self.assertRaisesRegex(r.Refused, "API_INTRANET_OVERLAY_CHANGED"):
            worker.intranet_overlay(self.plan, {"path": str(path), "sha256": "0" * 64})

    def test_compose_command_layers_and_checks_the_overlay(self):
        with (
            patch.object(r, "sha", return_value="6" * 64),
            patch.object(r, "pinned_public_file") as pinned,
            patch.object(worker, "intranet_overlay") as overlay,
        ):
            command = worker.recipe_command(self.plan, Path("/synthetic/override.json"))
        files = [v["path"] for v in self.plan["recipe"]["files"]]
        self.assertEqual(
            command[-6:],
            ["-f", files[0], "-f", files[1], "-f", "/synthetic/override.json"],
        )
        self.assertEqual(
            [str(call.args[0]) for call in pinned.call_args_list], files
        )
        overlay.assert_called_once_with(self.plan, self.item)

    def test_only_the_pinned_secret_folder_is_not_a_release_operation(self):
        worker.previous_operations(self.binding, self.plan)
        other = self.secret.parent.with_name("intranet-" + "b" * 40)
        other.mkdir()
        with self.assertRaises(ValueError):
            worker.previous_operations(self.binding, self.plan)
        other.rmdir()
        (self.secret.parent / "request.json").write_text("{}")
        with self.assertRaises(ValueError):
            worker.previous_operations(self.binding, self.plan)
        (self.secret.parent / "request.json").unlink()
        self.plan["runtime"]["mounts"].pop(2)
        with self.assertRaises(ValueError):
            worker.previous_operations(self.binding, self.plan)


class PreservedWorkloadTests(unittest.TestCase):
    def test_no_health_check_is_accepted_only_while_plainly_running(self):
        self.assertTrue(r.preserved(workload()))
        disabled = workload()
        disabled["Config"]["Healthcheck"] = {"Test": ["NONE"]}
        self.assertTrue(r.preserved(disabled))
        for state in [
            {"Running": False},
            {"Status": "exited"},
            {"Paused": True, "Status": "paused"},
            {"Restarting": True, "Status": "restarting"},
            {"OOMKilled": True},
            {"Dead": True},
        ]:
            with self.subTest(state=state):
                self.assertFalse(r.preserved(workload(**state)))

    def test_configured_health_check_must_still_pass(self):
        for health, expected in [
            ({"Status": "healthy"}, True),
            ({"Status": "starting"}, False),
            ({"Status": "unhealthy"}, False),
            (None, False),
        ]:
            row = workload()
            row["Config"]["Healthcheck"] = {"Test": ["CMD", "check"]}
            if health:
                row["State"]["Health"] = health
            with self.subTest(health=health):
                self.assertEqual(bool(r.preserved(row)), expected)
        unlisted = workload(Health={"Status": "unhealthy"})
        self.assertFalse(r.preserved(unlisted))

    def test_release_target_needs_a_passing_check_and_bystanders_stay_pinned(self):
        for module, code in [
            (worker, "API_PRESERVED_WORKLOAD_UNHEALTHY"),
            (background, "WORKER_PRESERVED_WORKLOAD_UNHEALTHY"),
        ]:
            def row(identity):
                value = workload()
                value.update(Id=identity, Image="sha256:" + "a" * 64, RestartCount=0)
                value["Config"]["Env"] = []
                value["State"]["StartedAt"] = "2026-12-01T00:00:00Z"
                return value

            rows = {module.TARGET: row("1" * 64), "bystander": row("2" * 64)}
            rows[module.TARGET]["State"]["Health"] = {"Status": "healthy"}
            plan = {
                "baseline": {name: r.summary(value) for name, value in rows.items()},
                "runtime": {},
                "production_probe": {"runtime_sha256": "4" * 64},
            }
            with (
                self.subTest(module=module.__name__),
                patch.object(r, "inventory", return_value=rows),
                patch.object(module, "profile", return_value={}),
                patch.object(r, "private", side_effect=lambda p, **kw: Path(p)),
                patch.object(r, "sha", return_value="4" * 64),
            ):
                module.retained(plan)
                rows["bystander"]["RestartCount"] = 1
                with self.assertRaisesRegex(r.Refused, "INDEPENDENT_RUNTIME_CHANGED"):
                    module.retained(plan)
                rows["bystander"]["RestartCount"] = 0
                rows["bystander"]["State"]["Paused"] = True
                with self.assertRaisesRegex(r.Refused, code):
                    module.retained(plan)
                rows["bystander"]["State"]["Paused"] = False
                del rows[module.TARGET]["State"]["Health"]
                with self.assertRaisesRegex(r.Refused, code):
                    module.retained(plan)


class EffectiveEnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.binding, self.plan = inputs()
        self.defaults = {"NODE_ENV": "production", "NODE_VERSION": "24.22.1"}
        self.previous = {**self.defaults, "NODE_VERSION": "24.21.0"}
        self.explicit = {"SYNTHETIC_PRIVATE": "retained-test-value"}
        self.actual = {**self.previous, **self.explicit}
        self.row = {
            "Id": self.plan["baseline"][worker.TARGET]["container_id"],
            "Config": {"Env": self.lines(self.actual)},
        }
        self.enterContext(
            patch.object(r, "inventory", return_value={worker.TARGET: self.row})
        )
        self.enterContext(
            patch.object(
                worker,
                "rendered",
                side_effect=lambda plan: {
                    "services": {"production": {"environment": self.explicit}}
                },
            )
        )

        def inspect(*arguments):
            self.assertEqual(arguments[:2], ("image", "inspect"))
            values = (
                self.defaults
                if arguments[2] == self.binding["artifact_digest"]
                else self.previous
            )
            return r.canonical([{"Config": {"Env": self.lines(values)}}])

        self.enterContext(patch.object(r, "docker", side_effect=inspect))
        self.enterContext(
            patch.object(r, "private", side_effect=lambda path, **kw: Path(path))
        )
        self.enterContext(
            patch.object(
                r, "sha", return_value=self.plan["production_probe"]["runtime_sha256"]
            )
        )
        self.bind_effective()

    @staticmethod
    def lines(values):
        return [key + "=" + value for key, value in values.items()]

    def bind_effective(self):
        expected = {**self.defaults, **self.explicit}
        raw = "".join(key + "=" + expected[key] + "\n" for key in sorted(expected))
        self.plan["production_probe"]["effective_runtime_sha256"] = hashlib.sha256(
            raw.encode()
        ).hexdigest()
        return raw

    def test_image_default_patch_and_retained_compose_values_are_bound_together(self):
        raw, effective = worker.effective_environment(self.binding, self.plan)
        self.assertEqual(raw, self.bind_effective())
        self.assertEqual(effective["NODE_VERSION"], "24.22.1")
        self.assertEqual(effective["SYNTHETIC_PRIVATE"], "retained-test-value")

    def test_even_new_binding_cannot_change_retained_private_configuration(self):
        self.explicit["SYNTHETIC_PRIVATE"] = "changed-test-value"
        self.bind_effective()
        with self.assertRaisesRegex(r.Refused, "RETAINED_EFFECTIVE_CONFIGURATION"):
            worker.effective_environment(self.binding, self.plan)

    def test_changed_defaults_or_running_values_cannot_inherit_effective_hash(self):
        self.defaults["NODE_VERSION"] = "24.23.0"
        with self.assertRaisesRegex(r.Refused, "EFFECTIVE_ENVIRONMENT_CHANGED"):
            worker.effective_environment(self.binding, self.plan)
        self.defaults["NODE_VERSION"] = "24.22.1"
        self.row["Id"] = "0" * 64
        with self.assertRaisesRegex(r.Refused, "RUNNING_ENVIRONMENT_CHANGED"):
            worker.effective_environment(self.binding, self.plan)


class SignedWorkerContextTests(scanner_fixtures.SignedScannerContextTests):
    component = "api"


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.binding, self.plan = inputs()
        self.context = {"operation_id": str(uuid4()), "authorization_id": str(uuid4())}
        self.enterContext(patch.object(worker, "ROOT", self.root))
        self.enterContext(
            patch.object(r, "private", side_effect=lambda p, **kw: Path(p))
        )
        self.enterContext(patch.object(worker, "retained", return_value={}))
        self.enterContext(
            patch.object(worker.workflows, "verify_application", return_value={})
        )
        self.enterContext(
            patch.object(worker, "effective_environment", return_value=("", {}))
        )
        self.enterContext(
            patch.object(worker, "recipe_command", return_value=["synthetic-compose"])
        )
        original = {
            "services": {
                "production": {"image": self.plan["rollback"]["artifact_digest"]}
            },
            "networks": {"existing": {}},
            "volumes": {"existing": {}},
        }

        def render(plan, override=None):
            value = copy.deepcopy(original)
            if override:
                value["services"]["production"].update(
                    json.loads(override.read_bytes())["services"]["production"]
                )
            return value

        self.enterContext(patch.object(worker, "rendered", side_effect=render))

    def test_interrupted_deployment_is_durable_and_cannot_submit_again(self):
        with patch.object(
            worker.subprocess,
            "run",
            side_effect=subprocess.TimeoutExpired("synthetic", 300),
        ) as create:
            with self.assertRaisesRegex(r.Refused, "INTERRUPTED_INSPECT_ONLY"):
                worker.deploy(self.binding, self.plan, self.context, self.root, [])
            folder = worker.deployment_folder(self.context["operation_id"])
            request = json.loads((folder / "request.json").read_bytes())
            self.assertEqual(request["binding"], self.binding)
            self.assertEqual(request["request_budget"], 1)
            self.assertFalse(request["automatic_retry"])
            self.assertEqual(
                json.loads((folder / "provider-command-result.json").read_bytes())[
                    "state"
                ],
                "TIMED_OUT_OUTCOME_UNCERTAIN",
            )
            with self.assertRaisesRegex(r.Refused, "EXISTS_INSPECT_ONLY"):
                worker.deploy(self.binding, self.plan, self.context, self.root, [])
            self.assertEqual(create.call_count, 1)

    def test_concurrent_attempt_cannot_acquire_component_lock(self):
        entered = threading.Event()
        release = threading.Event()

        def hold():
            with worker.component_lock():
                entered.set()
                self.assertTrue(release.wait(5))

        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(hold)
            self.assertTrue(entered.wait(5))
            try:
                with self.assertRaises(BlockingIOError), worker.component_lock():
                    self.fail("concurrent lock acquired")
            finally:
                release.set()
            future.result()

    def test_unaccepted_previous_operation_cannot_be_hidden_by_new_source(self):
        path = worker.deployment_folder(str(uuid4()))
        path.mkdir(parents=True)
        (path / "request.json").write_text(
            json.dumps(
                {
                    "binding": self.binding,
                    "context": {"operation_id": path.name},
                    "verifier_store": "/synthetic/store",
                }
            )
        )
        with patch.object(
            r, "verify_historical_operation", side_effect=r.Refused("PREVIOUS_NOT_ACCEPTED")
        ) as verify:
            with self.assertRaisesRegex(r.Refused, "PREVIOUS_NOT_ACCEPTED"):
                worker.previous_operations(self.binding, self.plan)
            self.assertTrue(verify.call_args.kwargs["require_accepted"])


class SourceScopeTests(unittest.TestCase):
    def test_runtime_fix_requires_real_matching_baseline_and_rejects_business_or_unreviewed_changes(
        self,
    ):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            source.mkdir()
            folder = root / "artifacts"
            folder.mkdir()
            subprocess.run(
                ["git", "init", "--quiet", str(source)], check=True, capture_output=True
            )
            prefix = "onesa-portal-backend/"

            def put(name, raw):
                path = source / (prefix + name)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(raw)

            def snapshot(name):
                subprocess.run(
                    ["git", "-C", str(source), "add", "."],
                    check=True,
                    capture_output=True,
                )
                tree = subprocess.check_output(
                    ["git", "-C", str(source), "write-tree"], text=True
                ).strip()
                (folder / name).write_bytes(
                    subprocess.check_output(["git", "-C", str(source), "archive", tree])
                )
                return tree

            old_db = "const pool = syntheticPool;\nconst context=new AsyncLocalStorage<pg.PoolClient>();\n"
            old_env = "export const companyOrigin = process.env.COMPANY_ORIGIN;\n"
            package = {
                "scripts": {"build": "tsc"},
                "dependencies": {"nodemailer": "^10.0.16", "pg": "^8.16.3"},
            }
            lock = {
                "lockfileVersion": 3,
                "packages": {
                    "": {"dependencies": dict(package["dependencies"])},
                    "node_modules/pg": {"version": "8.16.3"},
                },
            }
            put("src/services/db.ts", old_db)
            put("src/config/env.ts", old_env)
            put("package.json", json.dumps(package))
            put("package-lock.json", json.dumps(lock))
            for name in ["src/config/products.ts", "src/components/home-products.tsx"]:
                path = source / "onesa-portal-frontend" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("// unchanged presentation fixture\n")
            old = snapshot("baseline-source.tar")
            new_db = old_db.replace(
                "const context=",
                "// pg-pool removes the failed idle client before emitting. Without a listener,\n// a provider suspend/resize terminates Node instead of reconnecting on demand.\npool.on('error',()=>console.error(JSON.stringify({event:'database_idle_connection_failed'})));\nconst context=",
            )
            new_env = (
                old_env
                + "// Opt-in only: production retains the five-second polling contract.\nexport const workerIdleMaxMs=z.coerce.number().int().min(5000).max(600000).default(5000).parse(process.env.WORKER_IDLE_MAX_MS);\nif(workerIdleMaxMs>5000&&process.env.WORKER_PROFILE!=='staging')throw new Error('Idle worker backoff requires the explicit staging profile');\n"
            )
            package["dependencies"]["nodemailer"] = "^10.1.4"
            lock["packages"][""]["dependencies"]["nodemailer"] = "^10.1.4"
            put("src/services/db.ts", new_db)
            put("src/config/env.ts", new_env)
            put("package.json", json.dumps(package))
            put("package-lock.json", json.dumps(lock))
            new = snapshot("source.tar")
            baseline = {
                "candidate_commit": "f" * 40,
                "source_tree": old,
                "source_sha256": r.sha(folder / "baseline-source.tar"),
                "artifact_digest": "sha256:" + "e" * 64,
            }
            plan = {
                "baseline": {
                    worker.TARGET: {
                        "source": baseline["candidate_commit"],
                        "image": baseline["artifact_digest"],
                    }
                }
            }
            with (
                patch.object(r, "private", side_effect=lambda p, **kw: Path(p)),
                patch.object(
                    r,
                    "trusted_toolchain",
                    return_value={"accepted_api_baseline": baseline},
                ),
            ):
                result = worker.source_equivalence(folder, {"source_tree": new}, plan)
                self.assertTrue(
                    result["business_routes_authentication_migrations_unchanged"]
                )
                for name, altered in [
                    ("src/auth.ts", "new authentication"),
                    ("migrations/013_unapproved.sql", "new DDL"),
                ]:
                    put(name, altered)
                    changed = snapshot("source.tar")
                    with self.assertRaisesRegex(r.Refused, "BROADER_QUALIFICATION"):
                        worker.source_equivalence(
                            folder, {"source_tree": changed}, plan
                        )
                    (source / (prefix + name)).unlink()
                for name, altered, restore, expected in [
                    (
                        "src/services/db.ts",
                        new_db + "dropBusinessData();\n",
                        new_db,
                        "ONLY_IDLE_POOL",
                    ),
                    (
                        "src/config/env.ts",
                        new_env + "disableAuthorization();\n",
                        new_env,
                        "CONFIGURATION_SOURCE_CHANGED",
                    ),
                    (
                        "package.json",
                        json.dumps({**package, "scripts": {"build": "unreviewed"}}),
                        json.dumps(package),
                        "REVIEWED_MAIL_DEPENDENCY",
                    ),
                    (
                        "package-lock.json",
                        json.dumps(
                            {
                                **lock,
                                "packages": {
                                    **lock["packages"],
                                    "node_modules/pg": {"version": "unreviewed"},
                                },
                            }
                        ),
                        json.dumps(lock),
                        "UNREVIEWED_LOCKED_DEPENDENCY",
                    ),
                ]:
                    put(name, altered)
                    changed = snapshot("source.tar")
                    with self.assertRaisesRegex(r.Refused, expected):
                        worker.source_equivalence(
                            folder, {"source_tree": changed}, plan
                        )
                    put(name, restore)
                current = snapshot("source.tar")
                with self.assertRaisesRegex(r.Refused, "QUALIFIED_GIT_TREE"):
                    worker.source_equivalence(folder, {"source_tree": "0" * 40}, plan)
                baseline["source_sha256"] = "0" * 64
                with self.assertRaisesRegex(r.Refused, "BASELINE_ARCHIVE_CHANGED"):
                    worker.source_equivalence(folder, {"source_tree": current}, plan)


class IntranetSourceScopeTests(unittest.TestCase):
    def test_rewritten_source_profile_binds_exact_backend_and_refuses_unreviewed_migrations(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            def archive(name, prefix, body, migration):
                src = root / name
                src.mkdir()
                subprocess.run(["git", "init", "--quiet", str(src)], check=True)
                backend = prefix + "backend"
                frontend = prefix + "frontend"
                for path, text in {
                    backend + "/src/app.ts": body,
                    backend + "/migrations/001.sql": migration,
                    frontend + "/src/config/products.ts": "// fixture",
                    frontend + "/src/components/home-products.tsx": "// fixture",
                }.items():
                    file = src / path
                    file.parent.mkdir(parents=True, exist_ok=True)
                    file.write_text(text)
                subprocess.run(["git", "-C", str(src), "add", "."], check=True)
                tree = subprocess.check_output(["git", "-C", str(src), "write-tree"], text=True).strip()
                subtree = subprocess.check_output(["git", "-C", str(src), "rev-parse", tree + ":" + backend], text=True).strip()
                data = subprocess.check_output(["git", "-C", str(src), "archive", tree])
                return tree, subtree, data
            old, old_backend, old_bytes = archive("old", "onesa-company-portal-", "old", "same")
            new, new_backend, new_bytes = archive("new", "onesa-portal-", "reviewed change", "same")
            altered, altered_backend, altered_bytes = archive("altered", "onesa-portal-", "reviewed change", "different")
            (root / "baseline-source.tar").write_bytes(old_bytes)
            (root / "source.tar").write_bytes(new_bytes)
            allowed = {**worker.INTRANET_BASELINE, "source_tree": old, "backend_tree": old_backend,
                       "candidate_backend_tree": new_backend}
            baseline = {**allowed, "source_sha256": r.sha(root / "baseline-source.tar"),
                        "runtime_source": "1"*40,"artifact_digest":"sha256:"+"2"*64,
                        "retained_backend_path":"/var/lib/onesa/portal-api-main-20261212/src-"+"1"*40+"/onesa-company-portal-backend"}
            plan = {"baseline": {worker.TARGET: {"source": baseline["runtime_source"], "image": baseline["artifact_digest"]}}}
            with patch.object(worker, "INTRANET_BASELINE", allowed), patch.object(r, "private", side_effect=lambda p, **kw: Path(p)), patch.object(r, "retained_backend_tree", return_value=old_backend):
                self.assertTrue(worker.intranet_source_equivalence(root, {"source_tree": new}, plan, baseline)["migrations_unchanged"])
                for key in ("artifact_digest", "runtime_source", "candidate_backend_tree", "backend_tree"):
                    with self.subTest(key=key), self.assertRaises(r.Refused):
                        worker.intranet_source_equivalence(root, {"source_tree": new}, plan, {**baseline, key: "0"*40})
                (root / "source.tar").write_bytes(altered_bytes)
                with self.assertRaisesRegex(r.Refused, "EXACT_BACKEND_SUBTREE_REQUIRED"):
                    worker.intranet_source_equivalence(root, {"source_tree": altered}, plan, baseline)
                # Even a separately reviewed new exact tree cannot silently add a migration.
                allowed["candidate_backend_tree"] = altered_backend
                with self.assertRaisesRegex(r.Refused, "MIGRATION_CHANGE_REFUSED"):
                    worker.intranet_source_equivalence(root, {"source_tree": altered}, plan,
                                                       {**baseline, "candidate_backend_tree": altered_backend})
                with self.assertRaisesRegex(r.Refused, "BASELINE_ARCHIVE_CHANGED"):
                    worker.intranet_source_equivalence(root, {"source_tree": altered}, plan,
                                                       {**baseline, "candidate_backend_tree": altered_backend, "source_sha256": "0"*64})


if __name__ == "__main__":
    unittest.main()
