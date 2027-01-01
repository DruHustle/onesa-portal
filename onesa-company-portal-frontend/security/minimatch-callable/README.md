# Portal development-tool minimatch adapter

This independent private package exposes the callable function from exactly
minimatch 11.0.33, including its upstream Minimatch constructor. Only the four
versions named in UPSTREAM.json receive the adapter. Their inspected call sites
use the callable matcher or Minimatch.match, including partial directory matches.
The TypeScript ESTree consumer instead requires the native named export and
receives minimatch 11.0.33 directly through its own version-scoped override.

No legacy matcher implementation is included or modified. This is not a general
replacement for the legacy API: upstream 11 removes makeRe and matchOne and
changes internal set elements. The pinned consumers do not use those APIs.
Consumer upgrades must be reviewed with fresh installed-resolution and behavior
tests; no global minimatch override is permitted by this package's design.

The fixed upstream addresses GHSA-g3hv-75wg-m249, quadratic wildcard compilation
in [GHSA-cf2h-pxjq-68xw](https://github.com/isaacs/minimatch/security/advisories/GHSA-cf2h-pxjq-68xw)
and escaped-literal matching in [GHSA-c859-jr93-m5j4](https://github.com/isaacs/minimatch/security/advisories/GHSA-c859-jr93-m5j4)
without disabling advisory checks. The minimatch-fixed npm alias avoids resolving
the adapter recursively.
UPSTREAM.json, UPSTREAM_LICENSE.md and the lockfile preserve the official source,
registry integrity and Blue Oak license. No license is assigned to Onesa code.
All adapter files and its archive are inside the frontend build context; no
sibling repository or runtime package is needed. These are development tools.

Regenerate with npm pack --ignore-scripts --pack-destination ../../vendor from
this directory. Regenerate the frontend lockfile and run a clean npm ci, then
npm run test:dependency-security, contract generation/comparison, lint, typecheck,
build and both full and production dependency audits. The consumer tests check
installed identities and bytes, actual ESLint enumeration and ignored paths,
Redocly header matching, native named exports, escaped literals and bounded
adversarial preprocessing, including long wildcard paths.
Remove the adapter when each pinned consumer supports fixed upstream exports.

The 11.0.10 update also fixes shared matcher cache integrity (GHSA-3924-r96c-gp9w).
The 11.0.12 update covered GHSA-2mvf-44v5-7m6v and GHSA-49wm-jrhm-7jr8.
The 11.0.33 pin also covers GHSA-x3pc-7mcg-p4r2, GHSA-69rp-mmxg-f33g, GHSA-p9q2-3w37-w9wr, GHSA-j45f-28x4-x885
and GHSA-58cg-cf7x-xrp8, all about time or memory spent on crafted patterns.
