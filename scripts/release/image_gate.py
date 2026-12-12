"""Gate current Trivy JSON results; do not suppress unfixed vendor findings."""

import argparse
import json
from collections import Counter
from pathlib import Path

MAX_DIAGNOSTICS = 50
MAX_FIELD_LENGTH = 160
DIAGNOSTIC_FIELDS = {
    "package": "PkgName",
    "vulnerability": "VulnerabilityID",
    "severity": "Severity",
    "installed": "InstalledVersion",
    "fixed": "FixedVersion",
}


def diagnostic_value(value):
    # Never expand nested report metadata; JSON encoding also escapes controls.
    if not isinstance(value, str):
        return ""
    return value if len(value) <= MAX_FIELD_LENGTH else value[:MAX_FIELD_LENGTH - 3] + "..."


parser = argparse.ArgumentParser()
parser.add_argument("reports", nargs="+", type=Path)
args = parser.parse_args()
failed = False
diagnostics = 0
truncated = False
for path in args.reports:
    report = json.loads(path.read_text())
    if not report.get("Results") or not report.get("ArtifactName"):
        raise SystemExit("Incomplete scanner report: " + str(path))
    counts = Counter(
        v["Severity"] for r in report["Results"] for v in r.get("Vulnerabilities", [])
    )
    secret_count = sum(len(r.get("Secrets", [])) for r in report["Results"])
    print(path.name, json.dumps(dict(counts)), "secret_findings=" + str(secret_count))
    for result in report["Results"]:
        for vulnerability in result.get("Vulnerabilities", []):
            if vulnerability["Severity"] not in {"HIGH", "CRITICAL"}:
                continue
            if diagnostics < MAX_DIAGNOSTICS:
                # No target paths, descriptions, references or secret matches.
                projected = {name: diagnostic_value(vulnerability.get(field))
                             for name, field in DIAGNOSTIC_FIELDS.items()}
                print("blocking_vulnerability", json.dumps(projected))
                diagnostics += 1
            elif not truncated:
                print("Further blocking vulnerability diagnostics omitted (limit 50).")
                truncated = True
    failed |= bool(counts["HIGH"] or counts["CRITICAL"] or secret_count)
raise SystemExit(1 if failed else 0)
