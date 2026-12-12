import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


GATE = Path(__file__).with_name("image_gate.py")


def finding(severity="HIGH", **overrides):
    return {"PkgName": "synthetic-package", "VulnerabilityID": "CVE-2099-12345",
            "Severity": severity, "InstalledVersion": "1.0.0", "FixedVersion": "1.0.1",
            **overrides}


def report(vulnerabilities=(), secrets=()):
    return {"ArtifactName": "excluded-artifact-name", "Results": [{
        "Target": "excluded-private-target", "Vulnerabilities": list(vulnerabilities),
        "Secrets": list(secrets),
    }]}


def run_gate(*reports):
    with tempfile.TemporaryDirectory() as directory:
        paths = []
        for index, data in enumerate(reports):
            path = Path(directory) / f"runtime-{index}.json"
            path.write_text(json.dumps(data))
            paths.append(str(path))
        return subprocess.run([sys.executable, str(GATE), *paths], capture_output=True,
                              text=True, check=False, timeout=10)


def diagnostics(result):
    prefix = "blocking_vulnerability "
    return [json.loads(line[len(prefix):]) for line in result.stdout.splitlines()
            if line.startswith(prefix)]


class ImageGateTests(unittest.TestCase):
    def test_only_allowlisted_blocking_metadata_is_printed(self):
        result = run_gate(report([
            finding(Description="excluded-description", References=["excluded-reference"]),
            finding("CRITICAL", PkgName="other-package", VulnerabilityID="GHSA-xxxx-yyyy-zzzz", FixedVersion=""),
            finding("MEDIUM", PkgName="excluded-medium-package"),
        ], [{"Match": "excluded-secret-match"}]))
        self.assertEqual(result.returncode, 1)
        self.assertEqual(diagnostics(result), [
            {"package": "synthetic-package", "vulnerability": "CVE-2099-12345", "severity": "HIGH",
             "installed": "1.0.0", "fixed": "1.0.1"},
            {"package": "other-package", "vulnerability": "GHSA-xxxx-yyyy-zzzz", "severity": "CRITICAL",
             "installed": "1.0.0", "fixed": ""},
        ])
        self.assertNotIn("excluded-", result.stdout + result.stderr)
        self.assertIn("secret_findings=1", result.stdout)

    def test_existing_exit_policy_is_unchanged(self):
        for severity, expected in [("UNKNOWN", 0), ("LOW", 0), ("MEDIUM", 0), ("HIGH", 1), ("CRITICAL", 1)]:
            with self.subTest(severity=severity):
                result = run_gate(report([finding(severity, FixedVersion="")]))
                self.assertEqual(result.returncode, expected)
                self.assertEqual(len(diagnostics(result)), expected)
        self.assertEqual(run_gate(report()).returncode, 0)
        secret = run_gate(report(secrets=[{"Match": "excluded-secret-match"}]))
        self.assertEqual(secret.returncode, 1)
        self.assertEqual(diagnostics(secret), [])
        self.assertNotIn("excluded-secret-match", secret.stdout + secret.stderr)
        self.assertEqual(run_gate(report(), report([finding()])).returncode, 1)

    def test_diagnostics_are_bounded_across_all_reports(self):
        oversized = finding(PkgName="p" * 1000, InstalledVersion="1" * 1000,
                            FixedVersion="2" * 1000, VulnerabilityID="CVE-2099-12345\n\x1b[31m" + "x" * 1000)
        result = run_gate(report([oversized] * 60), report([oversized] * 60))
        self.assertEqual(result.returncode, 1)
        rows = diagnostics(result)
        self.assertEqual(len(rows), 50)
        self.assertTrue(all(len(value) <= 160 for row in rows for value in row.values()))
        self.assertEqual(result.stdout.count("Further blocking vulnerability diagnostics omitted"), 1)
        self.assertEqual(result.stdout.count('"HIGH": 60'), 2)
        self.assertNotIn("\x1b", result.stdout)
        self.assertLess(len(result.stdout), 60_000)

    def test_nested_metadata_is_not_expanded(self):
        result = run_gate(report([finding(PkgName={"private": "excluded-nested-value"},
                                          FixedVersion=["excluded-list-value"])]))
        self.assertEqual(result.returncode, 1)
        self.assertEqual(diagnostics(result)[0]["package"], "")
        self.assertEqual(diagnostics(result)[0]["fixed"], "")
        self.assertNotIn("excluded-", result.stdout + result.stderr)

    def test_incomplete_reports_still_fail(self):
        for data in [{}, {"ArtifactName": "synthetic"}, {"Results": [{}]},
                     {"ArtifactName": "synthetic", "Results": []}]:
            with self.subTest(report=data):
                result = run_gate(data)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Incomplete scanner report:", result.stderr)
                self.assertEqual(diagnostics(result), [])


if __name__ == "__main__":
    unittest.main()
