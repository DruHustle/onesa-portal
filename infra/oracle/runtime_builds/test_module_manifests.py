"""Check the detached Go manifests before attempting a pinned ARM64 rebuild."""
from pathlib import Path
import re
import unittest


MODULES = Path(__file__).with_name("modules")


class ModuleManifestTests(unittest.TestCase):
    def test_runtime_dependencies_and_checksums_are_retained(self):
        # Dependabot may tidy a module without the upstream Go source. A valid
        # module header alone cannot rebuild the component with -mod=readonly.
        required = {
            "k3s": {"github.com/k3s-io/kine", "github.com/nats-io/nats-server/v2",
                    "github.com/klauspost/compress"},
            "containerd-shim-runc-v2": {"github.com/containerd/plugin", "github.com/klauspost/compress"},
            "runc": {"github.com/containerd/console", "github.com/moby/sys/mountinfo"},
        }
        for component, expected in required.items():
            with self.subTest(component=component):
                directory = MODULES / component
                manifest = re.sub(r"(?m)[ \t]+//.*$", "", (directory / "go.mod").read_text())
                modules = dict(re.findall(r"(?m)^\t(\S+) (v\S+)$", manifest))
                self.assertFalse(expected - modules.keys(), f"Missing runtime dependencies in {component}")
                replacements = {
                    original: (target, version)
                    for original, target, version in re.findall(r"(?m)^\t(\S+) => (\S+) (v\S+)$", manifest)
                }
                sums = {}
                for record in (directory / "go.sum").read_text().splitlines():
                    path, version, digest = record.split()
                    self.assertRegex(digest, r"^h1:[A-Za-z0-9+/]{43}=$")
                    self.assertFalse((path, version) in sums, f"Duplicate checksum for {path} {version}")
                    sums[path, version] = digest
                for path, version in modules.items():
                    name, selected = replacements.get(path, (path, version))
                    for version_key in (selected, selected + "/go.mod"):
                        self.assertTrue((name, version_key) in sums, f"Missing checksum for {name} {version_key}")
