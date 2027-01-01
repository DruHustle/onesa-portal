# Backend minimatch compatibility entry point

This independent development-only adapter exports the unchanged `minimatch`
function from pinned upstream minimatch 11.0.33. Its attached `Minimatch`
constructor preserves the callable CommonJS interface required by the three
reviewed ESLint consumers in `UPSTREAM.json`. TypeScript ESTree receives the
upstream named exports directly through a separate scoped override.

The upstream implementation is an ordinary registry dependency with lockfile
integrity, not a vendored fork. `UPSTREAM_LICENSE.md` preserves its Blue Oak
license. The adapter does not modify patterns, results or upstream matching
logic, and it adds no application runtime dependency.

The upstream update retains the GHSA-g3hv-75wg-m249 fix and addresses quadratic
wildcard compilation in [GHSA-cf2h-pxjq-68xw](https://github.com/isaacs/minimatch/security/advisories/GHSA-cf2h-pxjq-68xw)
and escaped-literal matching in [GHSA-c859-jr93-m5j4](https://github.com/isaacs/minimatch/security/advisories/GHSA-c859-jr93-m5j4).
The dependency-security suite checks both installed export shapes against these
regressions; advisory checks and exact consumer scopes remain unchanged.

Rebuild the package from this directory with `npm pack --ignore-scripts
--pack-destination ../../vendor`, then run the backend dependency-security
suite and a clean locked install. Changing a consumer or upstream version
requires compatibility and provenance review.

The 11.0.10 update also fixes shared matcher cache integrity (GHSA-3924-r96c-gp9w).
The 11.0.12 update covered GHSA-2mvf-44v5-7m6v and GHSA-49wm-jrhm-7jr8.
The 11.0.33 pin also covers GHSA-x3pc-7mcg-p4r2, GHSA-69rp-mmxg-f33g, GHSA-p9q2-3w37-w9wr, GHSA-j45f-28x4-x885
and GHSA-58cg-cf7x-xrp8, all about time or memory spent on crafted patterns.
