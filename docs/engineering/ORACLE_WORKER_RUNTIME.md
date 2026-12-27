# Oracle staging worker and private scanner

<!-- onesa-protected-source: portal-worker-runtime -->

Detailed operational instructions are maintained in protected Engineering Docs.
This public source is a reference page, not a deployment or recovery runbook.

The prepared Docker process-recovery controller is disabled until separately
installed and enrolled through the owner-controlled runtime procedure. It covers
only explicitly bound Portal API and worker containers, retaining their approved
image/configuration identities and existing shutdown allowances. Process probes
are separate from database/scanner readiness and staging idle polling. Durable
budgets, Linux process identity checks and the shared maintenance/deployment
interlock constrain actions; source tests do not establish live activation.

The dedicated owner adapter now binds its installer, controller, lifecycle helper
and systemd units to the exact qualified source. Enrollment requires signed identity
release observations and a healthy compatible process, including the worker's actual
liveness program. It preserves attempts and unresolved holds during disabled
reenrollment. Production activation requires staging fault acceptance and distinct
ordinary timer observations; the staging owner test never faults production targets.
This implementation does not commission an existing host or replace the protected
runtime procedure.

## Disposable monitoring probes

The metrics client now identifies each disposable container by a fresh invocation
name and ownership label. If its Docker client fails or times out, bounded cleanup
requires that exact name, label, image and metrics command before removing the
inspected container ID. A private, durable intent precedes Docker; interrupted or
ambiguous cleanup retains it and holds new probes across timer ticks. A recovery
tick only reconciles that recorded invocation before ordinary sampling resumes.
Docker records each invocation's container ID in a private
`dependency-probe.<owner>.cid` file once its create request finishes. With that
proof, one definitive absence means the probe was removed, and the next recovery
tick clears its intent. A timed-out client whose probe had already printed its
complete result still supplies that reading while Docker finishes the removal.
Without a recorded ID, an absent name cannot resolve a create request that may
still be registering in
the daemon, so absence is never recorded as successful cleanup. The observer
releases a probe that never became visible only after Docker has definitively
answered "No such container" for its exact name, with an empty owner-label
listing, on ticks spanning ten minutes. The first such answer's time is written
atomically to `dependency-probe.absence.json`, bound to the intent's owner. A
later tick at least ten minutes on that gets the same answers writes a private
event, `dependency-probe.released-<owner>.json` (never replaced), with the intent
and its times. It then removes the intent, reports
`dependency_probe_released_absent` for that recovery tick and resumes sampling
on the next. A container that registers meanwhile is still removed only by its
exact ID, and a sighting restarts the window. Daemon errors, timeouts and
unexpected output keep the hold without moving the window; a future-dated
intent keeps it too.
A kernel lock prevents overlapping observers from reconciling a probe that is
still running. An ambiguous result remains an unsuccessful private observation.
Application containers and historical probe leftovers are outside this cleanup scope. Normal automatic
removal, the existing probe timeouts and the one-minute timer remain unchanged.
Source tests do not establish installed behavior; the protected operations
procedure still requires exact-source qualification and ordinary timer readback.

## Prepared private PostgreSQL target

The Oracle API Compose source now contains an inert `x-portal-container-primary`
extension. Ordinary API/worker profiles retain their existing services, networks
and storage. A separate read-only target helper can render a database-only model
from explicitly selected private custody. Its database service stays profile-gated,
uses an already present immutable ARM64 image and existing persistent volume, and
joins the already approved API and worker bridges. Neither application gains a
second network. PostgreSQL starts directly against an initialized cluster; this
source supplies no initialization, seed, migration, external refresh or failover.

The optional root-owned database target binds the database host/name/restricted
role, both runtime-file digests, image and container identity, volume metadata,
network IDs and private TLS/HBA file digests. The backup reader requires matching
API/worker database URLs and trust anchors, verified TLS/SCRAM, the selected private
network, the enrolled data volume and no database port publication. Invalid or
changed custody refuses the backup; it never selects another database. Absence of
the profile keeps the existing Neon backup path. Temporary CA and connection files
are removed after the same bounded client cleanup, and the authenticated encrypted
off-instance archive, object verification and retention remain unchanged.

This is preparatory source, not an installed local primary or a replicated external
database. Persistent volume recovery handles container replacement; VM/disk loss
still requires an independently verified off-instance restore. Activation needs
actual capacity, image/version/TLS checks, restore and restart evidence, one-writer
maintenance/fencing, and coordinated API/worker/backup configuration through the
protected procedure. Never promote an external copy because a connection timed out.
Other products' databases are unchanged. See [the focused tests](BUILD_AND_TEST.md#private-postgresql-target-preparation).

The Oracle supplementary Portal transport keeps the newly read-back encrypted archive and at least two distinct prior Portal archive keys before pruning older snapshots. It applies the 90-day retention filter only to archives outside that minimum, so older recovery points remain whenever recent runs are missing. This rule does not configure provider lifecycle expiration or establish recovery validation of retained objects.

## Production database attachment

Since 22 November 2026 the production API and worker use a private PostgreSQL
container on the VM instead of Neon. Both tracked production recipes
(`compose.oracle-backend.yaml` and `compose.oracle-production.yaml`) attach the
service to the existing internal network `onesa-portal-database-production` and
mount the database server certificate read-only at `/run/onesa/portal-db-ca.crt`
for verify-full TLS. The staging site keeps its own database. The API and worker release adapters
require exactly that network and CA mount in the preserved runtime profile, so a
release whose recipe would drop either is refused before any container changes.
The shared identity release adapter applies the same rule to the production API and
worker (staging keeps exactly one network). Its production schema migration joins
only `onesa-portal-database-production` and trusts the same read-only CA mount,
unless the pinned database custody supplies the CA itself. Installing an updated
recipe or adapter on the VM still follows the protected procedure.

The scheduled backup (`infra/oracle/operations/backup.py`) follows the same
attachment when no target profile is enrolled. Both production runtime files must
name `portal-postgres-production` with role `onesa_portal_api`, `sslmode=verify-full`
and `sslrootcert=/run/onesa/portal-db-ca.crt`. The running
`onesa-portal-postgres-production` container must be digest-pinned, unpublished,
attached only to the internal `onesa-portal-database-production` network with that
alias, and must serve exactly `/etc/onesa/production-databases/portal/server.crt`
(read-only) as its TLS certificate. The read-only client joins only that network,
trusts only that certificate and takes one repeatable-read snapshot. Any drift
before or after the encrypted upload keeps the previous success receipt. Off-instance
archives are kept for 90 days, and the three newest are always kept. The live server (PostgreSQL 18.7) stores `pg_attver`
column options that a stock 18.6 server refuses, so restore archives with the live
server's pinned image or a newer release.

The operations monitor's read-only dependency probe joins the same
`onesa-portal-database-production` network whenever the production worker is
attached to it, so database availability and queue metrics come from the
private database rather than an unreachable default network. It also reuses the
worker's own read-only bind mount of the database server certificate (an
`/etc/onesa` source at `/run/onesa/portal-db-ca.crt`) so verify-full TLS works;
any other mount, a writable one or a source outside `/etc/onesa` is ignored. Its backup
freshness window defaults to two hours; `backup_max_age_seconds` in the private
operations configuration may widen it (at most 35 days) to match a reviewed
backup schedule. A failed backup still raises the alert immediately, and the email
names each backup that needs attention.

### Database for the staging checks

The owner verifier runs its API, worker and scanner staging checks on a separate
PostgreSQL container on the VM, `onesa-portal-postgres-staging`, instead of Neon,
whose monthly compute allowance could run out in the middle of a release. Each
qualification creates one empty, uniquely named database and two roles there, applies
the migrations, runs its checks and removes them. An interrupted run keeps them, marked
with its context, for inspection. The container holds no application data and is
deliberately not backed up.

`sudo python3 infra/oracle/staging_database.py` creates it once and refuses if any
part already exists. It uses the production database's pinned image, publishes no
port and joins only the internal network `onesa-portal-database-staging`. TLS and a
password protect every connection, because processes on the VM itself can still reach
the container's address. The login used by the checks can create databases and roles
but is not a superuser; its address is kept in the root-only file
`/etc/onesa/staging-databases/portal/owner.uri`, so nobody has to type it. The server
certificate ends on 30 March 2029.

Before each run the verifier requires the container pinned in the plan, healthy,
unpublished, on that network only, running the same image as the production database and
serving the certificate it mounts for verify-full TLS. The script names that image
itself: after a production database upgrade, first set its `IMAGE` to the new digest,
then create the database again. To do that, or after a setup that stopped halfway,
inspect the container, the volume (both `onesa-portal-postgres-staging`), the network and
the folder `/etc/onesa/staging-databases/portal`, remove all four and run the script again.

Docker's automatic address pools on the VM are used up, so this network and the
temporary network of each staging check have fixed ranges inside `10.245.251.0/24`. A
check refuses with `QUALIFICATION_NETWORK_RANGE_IN_USE` while another network overlaps
its range. After an interrupted check that is usually its own network, `onesa-aq-…`
(API), `onesa-wq-…` (worker) or `onesa-scanner-qualification-…` (scanner): inspect it,
then remove it by hand.

The staging site itself still uses its Neon database, and the checks still use its
object storage and require its containers to stay healthy, so a release still needs
Neon's staging project to answer. `infra/oracle/operations/database_target.py` reserves
the same container, volume and host names for a staging site database on the VM; choose
other names there before that site moves.

### Scheduled database backups

| Data | Unit | Schedule (UTC) | Copy | Retention |
| --- | --- | --- | --- | --- |
| Portal database and files | `onesa-portal-backup.timer` | daily 02:15 | encrypted, off-instance | 90 days, at least 3 |
| Farmer database | `onesa-database-backup-farmer.timer` | daily 02:40 | encrypted, off-instance | 30 days, at least 3 |
| Farmer uploaded files | `onesa-database-backup-farmer-files.timer` | daily 02:45 | encrypted, off-instance | while in use, then 30 days |
| Security database | `onesa-database-backup-security.timer` | daily 02:50 | encrypted, off-instance | 30 days, at least 3 |
| AI, Portal and Logistics databases | `onesa-production-db-backup.timer` | 12th of the month, 02:15 | encrypted, this server only | 90 days |

`database_snapshots.py` reads Farmer and Security over the local socket of their own
PostgreSQL container, so no database password is read. The session is read-only, with
lock, statement and idle limits. Row counts, row digests and the dump come from one
exported snapshot.

`file_snapshots.py` copies the photos and accounting documents people upload to
Farmer. Farmer never rewrites a stored file and names it after its own SHA-256, so
each file is encrypted, uploaded and read back once, as its own object under
`.onesa-file-backups/v1/farmer/`. Every table with an `object_key` column counts, so a
new kind of upload is included without a change here. Camera footage is left out: it
expires inside Farmer after the period the farm chose. The run fails, and alerts, when
a listed file is missing or damaged on disk, when the copies would pass 2 GB, or when
Farmer moves its files to another store. A copy is deleted 30 days after Farmer stops
listing the file. To restore one, fetch the object with the transport's `read` action,
open it with `openFile` from `oracle_backup_payload.mjs` and the private recovery key,
and write it to the same path in Farmer's media volume.

A product is enrolled in the root-private `/etc/onesa/database-backups.json` by the
digest `container_binding()` returns, or `files_binding()` for uploaded files. That
digest covers the named volume with the database and role or folder, so an
application release keeps it valid. A recreated volume does not: the
backup fails and alerts until someone reviews and enrolls the new volume. The monitor
treats a listed product with no recent receipt as failed, so take the first backup
before adding the product to that file.

`onesa-production-db-backup` is the script installed at
`/usr/local/sbin/onesa-production-db-backup`. List it as `production-databases` with
an empty profile. It records each result for the monitor, which alerts when a run fails,
times out or is stopped, and when the last good copy is over 33 days old. After fixing
the cause, start the service once by hand: only a new success clears the alert, and a
failed backup also holds Portal releases. The unrelated
`scripts/oracle_production_backup.py` is a recovery rehearsal. On the live server,
drop-ins also run these jobs one at a time in a low-priority slice.

The AI and Robot profiles are retired; other recovery jobs cover both products.

### Weekly cleanup of release leftovers

`onesa-leftover-cleanup.timer` runs `leftover_cleanup.py`, installed as
`/usr/local/sbin/onesa-leftover-cleanup`, every Sunday at 05:30 UTC. It removes four
kinds of folder: release test output with a run identifier, PasoFi release and working
copies, and replaced Factory downloads. The rules at the top of the file are the full
list; nothing else on the server can be removed.

A folder stays when any of these is true:

- It is newer than 30 days, counted from when it was put on the server.
- It is one of the newest two PasoFi releases or Factory downloads.
- It holds a database copy, key or saved setting. Factory downloads may hold a copy of
  the settings they replaced.
- A container, mount or process uses it, or a setting, service, tool, rollback record or
  any other folder that stays mentions it.

The run removes nothing when it cannot read one of those places, or when it finds more
than 12 GB or 150 folders. A failed run sends one alert, under the name
`pasofi-server-cleanup` because the shared sender only accepts PasoFi names. Without
`--apply` the command only reports. Each removal is recorded in
`/var/lib/onesa/leftover-cleanup/history.jsonl`; a removed folder cannot be restored.
Old container images are not covered.

### Daily check for account deletion requests

`onesa-account-deletion-watch.timer` runs `account_deletion_watch.py`, installed as
`/usr/local/sbin/onesa-account-deletion-watch`, every day at 06:15 UTC. It reads the open
requests in Onesa Account and Onesa Farmer inside their containers and changes nothing.

It sends one message through Oracle Notifications for a new request, one a week before the
30-day limit, and one a day from two days before it until the request is closed. Onesa
Account promises people the 30 days; Farmer names no date, so there it is our own limit. A
message holds the reference, the dates and where to finish the request. It never names the
person. `/var/lib/onesa/account-deletion-watch/told.json` records what was sent; a message
that could not be sent is tried again the next day.

An Onesa Account request closes with **Finish deletion** in its administration page. Farmer
has no finished status: when the person's data is gone, delete the request's row in
`account_deletion_requests` by its reference, or the reminders continue.

If one of the two cannot be read, the other is still reported and the run fails. A failed
run sends one alert, under the name `pasofi-account-deletion-watch` because the shared
sender only accepts PasoFi names.

The topic is in `/etc/onesa/account-deletion-watch.json`, owned by root with mode 0600:
`{"topic": "ocid1.onstopic..."}`. Without `--send` the command only reports; `--test` sends
one test message.

[Open the protected guide](https://docs.internal.onesa.eu/docs/ecosystem/PORTAL_WORKER_RUNTIME).
Access requires Onesa Identity and permission to read this document.

Public repository history may contain earlier editions; moving this active copy
does not erase historical exposure. Credentials, records and release evidence
belong in their existing restricted stores, never in this reference page.
