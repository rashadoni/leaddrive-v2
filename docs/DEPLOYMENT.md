# LeadDrive CRM v2 — Deployment

## Production (LeadDrive shared instance)

- Marketing: `leaddrivecrm.org`
- CRM app: `app.leaddrivecrm.org` (port 3001 via PM2)
- App directory: `/opt/leaddrive-v2`
- PM2 process: `leaddrive-v2`
- Registered host: `13.140.132.245` (Contabo; physical processing region must
  be verified from the provider contract/panel before making a legal claim)
- GitHub: `rashadoni/leaddrive-v2`, branch `main`

The former repository `rashadrahimov/leaddrive-v2` and former Hetzner host
`46.224.171.53` are permanently retired. They must not be used for Git, CI,
deployment, inspection, recovery, or copied into new runbooks.

> For multi-client deploy behavior see the rule block in `CLAUDE.md` ("Деплой — ВСЕГДА спрашивать куда") and `clients/registry.json`.

## Release route

The supported production route is a verified merge to `main`, then the
SHA-bound GitHub Actions [`deploy.yml`](../.github/workflows/deploy.yml)
artifact. Do not copy a feature worktree to production and do not run a manual
`git pull`/build/PM2 fallback from the production checkout. `scripts/deploy.sh`
is an intentional fail-fast tombstone for that retired path.

A manual normal deployment is accepted only when its workflow dispatch and
checked-out artifact are the current `main` SHA. An artifact recovery
also starts from `main` and accepts only a full historical SHA still reachable
from it. Both production-mutating jobs bind to the GitHub `production`
environment. The required policy is an exact custom deployment branch policy
whose only allowed pattern is `main`. The deploy/recovery/commissioning
workflows query this configuration with an Actions-read token and fail closed
before production access if it is missing.

These workflows also used to demand a `required_reviewers` rule with **Prevent
self-review**. That requirement was removed on 2026-09-06. GitHub offers
environment reviewers, but this solo-owner repository has no separately
governed human reviewer identity that can satisfy an independent approval with
self-review prevented. The old rule therefore did not protect production; it
made every path to production impassable — the merged work of an entire day sat
undeployed behind it.

What guards `main` instead is `docs/DELIVERY-ARCHITECTURE.md` layers 1–2: the
five checks GitHub itself runs — `pr-scope`, `static-checks`, `typecheck`,
`runner-policy`, `scan` — are required on every pull request. There is no AI
reviewer in the gate: `agent-review` was retired on 2026-09-11 and, after a
same-day-reverted return on 2026-09-26, must not come back in any form.
Re-adding an environment-reviewer requirement before provisioning a genuinely
independent human reviewer would stop all deployments again. CI assertions in
`scripts/ci/test-event-platform-assets.mjs` guard both boundaries.

Each production artifact is retained by GitHub Actions for 30 days, contains no
runtime secret, and is named `leaddrive-prod-<SHA>`. A normal application
recovery requires both `recovery_sha` and
`recovery_artifact_run_id` (a completed successful Deploy to Production
run originating from this repository's `main` branch). The protected recovery job downloads that exact
artifact, checks its embedded SHA before SCP, and refuses any stale
`/tmp/leaddrive-deploy.tar.gz` fallback. After 30 days this route fails
closed; long-horizon rollback needs an independently governed immutable
artifact archive before it can be claimed.

Mutable data, secrets, and scheduler code have their own production boundary.
Read [runtime-data-separation.md](operations/runtime-data-separation.md) before
the first cutover or any production reconciliation work.

## Recovery-point gate: commissioned and plain

The Fund event-source cutover must not run without a fresh recovery point. How
that recovery point is produced depends on one fact read from the host, never
from the artifact or a workflow input: whether `/etc/leaddrive/backup.env` sets
`BACKUP_ENCRYPTION=age`.

- **commissioned** (`BACKUP_ENCRYPTION=age`) — the full reviewed ceremony:
  pinned `age`/AWS CLI, signed custody and offline-restore markers, certified
  units, `verify-full` TLS, an encrypted restore-drilled backup uploaded under
  COMPLIANCE Object Lock, then re-read by version id. This is the authority and
  is unchanged. `docs/BACKUP_RUNBOOK.md` is how a host gets here.
- **plain** (anything else) — the host has not been through the ceremony, so
  none of those inputs exist. The cutover still takes a recovery point: a
  `pg_dump -Fc` of the fenced database, restored into a throwaway canary
  database on the same server, with `funds`, `fund_transactions` and the applied
  Prisma ledger counted on both sides and required to match. The verified
  recovery point is the root-only dump beside the standalone rollback backup;
  that one is mandatory and a retry re-checks its exact bytes, artifact SHA and
  source database. A copy is additionally placed in `/var/backups/leaddrive`,
  where the nightly off-site rsync picks it up, but that copy is best-effort:
  if it cannot be written the deploy logs a warning and continues on the local
  recovery point rather than failing. Off-site durability here comes from the
  daily backup timer, not from the cutover.

Plain mode is weaker than the ceremony and says so in the deploy log. What it is
not is a bypass: a half-commissioned host does not read as commissioned, and no
deployment input can select a mode. Starting the ceremony flips the mode by
itself, at the stage that sets `BACKUP_ENCRYPTION=age`.

This split exists because the alternative was tested in production and failed.
From 2026-09-05 to 2026-09-07 every release died on `FATAL: BACKUP_WORK_ROOT
overrides the reviewed recovery authority` — a host that had never been
commissioned being asked for commissioned evidence. 102 merged commits, security
fixes among them, sat undeployed behind a gate that protected nothing. A gate
that no production host can ever pass is not a safety property.

## Recovery bootstrap deployment

`deploy.yml` has three explicit modes. `normal` is the default application
release and is the only mode that may run Prisma, replace the live standalone
application, perform the Fund cutover, or activate the ordinary recovery
timers. It will not run Prisma, activate operations/timers, or complete the
application handoff until the full offline recovery certificate validates on
the host. If the validation fails after the candidate has been staged locally,
the deployment trap restores the predecessor artifact rather than leaving the
candidate running.

`recovery-bootstrap` is a separate Actions dispatch for the first immutable
log-evidence anchor. It is allowed only after the limited independently signed
bootstrap restore certificate exists. It binds the artifact SHA before any
app or recovery-state mutation, installs the reviewed operations release,
creates/commits the log-genesis transaction, runs one fenced log-ship service
execution to produce and prove its exact first object, then enables only the
log timer. It must not replace the app, load app secrets, run Prisma, or touch
Fund/Kafka/PM2. It restores the DB/secrets/runtime timer state exactly as it
was before the bounded ceremony; it does not force those timers on. Dispatch it
from `main` without `recovery_sha` or `bootstrap_resume_sha`; a `recovery_sha`
promotion is always `normal` mode.

`recovery-bootstrap-resume` is the only continuation route after the durable
`genesis-pending` journal was written. It is dispatched from current `main`
with `bootstrap_resume_sha` set to the exact historical bootstrap SHA. The
workflow verifies that SHA is still an ancestor of `main`, rebuilds its exact
artifact and runs its release-bound controller, and the host refuses it unless
the matching durable journal, active immutable operations release, and any
existing anchor all name that SHA. A bare
PENDING anchor is deliberately not resumable and blocks normal deployment: do
not create a new bootstrap baseline around it.
A COMMITTED anchor without that journal is the completed bootstrap state — it
must proceed through the full offline certificate and then a normal reviewed
deployment, not a resume.

Before Actions checks out, tests, or builds historical `A`, the operator must
approve the `Approve historical bootstrap-resume build` job in the protected
`production` environment. It creates an Actions deployment record for the
admission but runs no repository code and cannot mutate the server. The later
protected `Deploy to production & post-deploy smoke` job still requires its
own production admission before staging or invoking the host ceremony.

The release-bound controller is intentional: a newer controller must not
silently apply changed migration or recovery semantics while completing
historical artifact `A`. If `A` itself has a controller defect, stop for a
reviewed signed controller-supersession/discontinuity protocol; do not substitute
current `main` during resume.

This is an initial-genesis ceremony for an already prepared host, not a
host-loss shortcut. Do **not** import a committed anchor onto a blank
replacement host and dispatch `recovery-bootstrap`: the log cursor is
intentionally not fabricated or reset, so the run must fail closed until the
separate signed discontinuity/reseed protocol exists. `recovery-catalog/v3`
also does not yet hydrate the complete local custody/marker chain. See the
explicit enterprise NO-GO and the planned outer hydration capsule in
[BACKUP_RUNBOOK.md](BACKUP_RUNBOOK.md).

The required order and exact confirmation phrases live in
[BACKUP_RUNBOOK.md](BACKUP_RUNBOOK.md). Direct SSH deployment, a manual offset
reset, or `systemctl enable` is not a recovery shortcut.

## Verify after deploy

The Actions run must prove `/api/v1/ping`, login assets, feature smokes, and
that `/api/v1/public/build-info.artifactSha` equals the complete deployed
commit SHA. Use `clients/registry.json` and the current workflow secrets for
routing; an SSH alias or remembered address is never deployment evidence.

The workflow accepts only `SERVER_HOST=13.140.132.245` and verifies it against
the pre-pinned `SERVER_SSH_KNOWN_HOSTS` secret with strict host-key checking;
runtime `ssh-keyscan`/TOFU is forbidden. During the approved deploy,
`scripts/server-deploy.sh` atomically replaces only the exact legacy
an absent/empty `SHARED_SERVER_IP` with the registered host, then proves the
result before tenant provisioning can be activated. Any other configured
target aborts the release; retired targets are never accepted or migrated.

## Build notes

- The GitHub build job runs on an ephemeral GitHub-hosted Linux runner with a
  one-worker heap and bounded swap; production receives its immutable tarball
  and never builds from its checkout. Both legacy on-host build scripts are
  fail-fast tombstones.
- PR and release webpack builds use a bounded 12 GiB V8 heap after measuring
  at least 16 GiB available RAM plus free swap. Extra swap remains capped at
  4 GiB; sequential disposable workers and cold-cache settings remain enabled.
  GNU time records peak RSS in the build log. The prior 8 GiB heap was exhausted
  by the integrated server compilation in PR #747; successful CI is still
  required before release.
- Every cold build (`LEADDRIVE_COLD_PRODUCTION_BUILD=1`, which turns on
  Next's webpack build worker) runs `scripts/ci/patch-next-build-worker-trace.mjs`
  after `npm ci` and before `next build`. Each worker returns its compiler's
  result to the parent as one JSON string over IPC, and V8 cannot make a string
  longer than 536,870,888 characters. Measured 2026-10-21 (Next 16.2.11, server
  compiler, commit b622b96c8): `debugTraceEvents` 349,059,529 characters in
  20,365 events — `build-module` 172.8M and `add-entry` 172.3M, because each
  next-app-loader span carries its route's ~100 KB loader query —
  `buildTraceContext` 186,969,077 (entriesTrace 173.6M, chunksTrace 13.4M),
  `pluginState` 1,273,938; ≈537M in all. The worker threw
  `RangeError: Invalid string length` in `writeChannelMessage`, the parent was
  never told, and the step sat silent on "Creating an optimized production
  build" until its 60-minute timeout; the parent commit, one route fewer,
  still built. Each API route adds about 300 K characters.
  The patch flips one literal in `next/dist/build/webpack-build/index.js`
  (`shouldSaveTraceEvents: true` → `false` in the worker's `traceState`), so the
  worker sends back `debugTraceEvents: []`. Those events only fed `.next/trace`,
  a debug file nothing here reads. On 2026-12-29 the rest of the result crossed
  the same limit by itself, at 2,822 routes and pages, and a trial build stood still
  for 37 minutes: `buildTraceContext` had grown from 187M. Nearly all of it was
  `entriesTrace.depModArray`, the list of every module the entries reach, where a
  route is named by its whole ~100 KB loader query. Nothing reads that list (it
  was for the removed turbotrace), so the worker now leaves it out; `chunksTrace`,
  which standalone output tracing does read, is sent as before. The build log says
  how long each compiler's result is («server compiler: its result is N characters
  of 536870888»), and a result that does not fit fails the build at once instead
  of hanging it. The script refuses
  any Next other than 16.2.x and 16.4.x and any file where the line is not there exactly
  once — after a Next upgrade, re-read the worker code and update it.
  `scripts/ci/test-event-platform-assets.mjs` fails CI for a cold build whose
  patch step is missing, has its own `if:`, may fail (`continue-on-error`,
  `|| true`, anything else on its run line), follows a reinstall, runs in
  another directory, or comes from a checkout other than the workflow's own
  commit. That last one matters for `deploy.yml`: a recovery-bootstrap-resume
  builds an older main commit that may predate the script, so the build job
  takes the script from `github.sha` in a sparse side checkout.
  The same script takes two costs off the server compiler's heap, both of
  which grow as routes × routes. Measured 2026-12-24 at 2,522 routes: 3.6 GiB
  live after the modules are built, 11.9 GiB at the end, and the release of
  `9e376b14c` died on the 12 GiB limit (five trial builds with a 14 GiB heap all
  peaked at 11.3–11.9). A sampling heap profile named the holders: 3.2 GiB were
  *names* — webpack called `namespaceObject` of every route after the route's
  request, whose next-app-loader query lists every route and is ~100 KB long —
  and 1.3 GiB were the lists of traced files, one copy per route. Names now come
  from the file of a request longer than 1,000 characters, and a traced path is
  kept once. The emitted `.nft.json` lists and the compiled files of a sample
  app were identical with and without. If either place is not found the script
  warns and goes on; the build then needs the memory back.
  Still there and still quadratic: the loader query itself
  (`allNormalizedAppPaths` in every entry, ~2.2 GiB per compiler).
  `src/__tests__/ci-patch-next-build-worker-trace.test.ts` tests the script on
  copies of the installed Next files. The script refuses to run outside GitHub
  Actions unless given `--allow-local`: on a development box `node_modules/next`
  is shared by every worktree, so never pass it there.
- CI production builds apply `scripts/ci/patch-prisma-fluent-field-map.mjs`
  after dependency installation/client generation and before compilation.
  Prisma 6.19.2 rebuilds a field-name map using repeated object spread on each
  fluent model-method access. With more than 500 Organization fields this is
  measurable synchronous work before SQL (production profile, 2026-10-26).
  The patch uses linear `Object.fromEntries` construction in the library
  engine's CommonJS and ESM runtimes. Query arguments, relation chaining,
  transactions, authorization and tenant policies are unchanged.
  It accepts only 6.19.2 and exactly the reviewed source expression; review or
  retire it when upgrading Prisma. It validates both files before writing,
  refuses shared/symlinked dependency trees and requires GitHub Actions or
  `--allow-local` for an isolated disposable install. Never patch the running
  production dependency tree. `--check .next/standalone` verifies the assembled
  artifact without writing. Unlike the Next trace workaround, this runtime
  patch belongs to the artifact's source commit: historical recovery targets
  predating the script retain their original behavior. Tests use copied
  runtimes; development/shared dependencies are left untouched.
- PM2 runs `.next/standalone/server.js` via `/tmp/start-leaddrive.sh`
- Start script reads `/etc/leaddrive/app.env`; `/opt/leaddrive-v2/.env` is only
  a compatibility symlink during the controlled transition.
- Next.js 16 Turbopack does NOT create `standalone` — must build with `--webpack`
- `output: "standalone"` in `next.config.ts` (webpack creates it, turbopack doesn't)
- If server doesn't respond >30 seconds → ask user to restart
- Schema changes: `npx prisma generate` + `npx prisma migrate deploy` on server
  through the separate root-only migration role described in
  [MIGRATION_RUNBOOK.md](MIGRATION_RUNBOOK.md). The web process must never
  receive `MIGRATION_DATABASE_URL`.

## TLS

TLS is part of the post-deploy public smoke path. Certificate lifetime must be
read from the active endpoint/certbot state; do not rely on a hard-coded expiry
date in this document.

## Error tracking

Sentry integrated — set `SENTRY_DSN` in `/etc/leaddrive/app.env`.

## Compliance audit log — DBA hardening

The `compliance_audit_log` table (R2 PHI / R7 PII / R8 FOIA reads,
Phase 7 P0 #3) is enforced append-only via a BEFORE UPDATE / DELETE
trigger. Postgres semantics: **`TRUNCATE` bypasses BEFORE row triggers
by design** — so superadmin-level `TRUNCATE compliance_audit_log` would
silently wipe compliance evidence.

Run once per environment as the DB owner, NOT the application role:

```sql
-- Block app-role from truncating the audit log. Keep the privilege
-- for the DB owner so true-DR scenarios can rebuild the table.
REVOKE TRUNCATE ON "compliance_audit_log" FROM CURRENT_USER;
-- If using a separate app role, repeat for each:
-- REVOKE TRUNCATE ON "compliance_audit_log" FROM <app_role>;
```

This is a one-time deploy step, NOT part of the migration (Prisma
migrations run as a single role and can't separate owner from app
role). Without this, HIPAA / state-DOI claims about audit-log
integrity are weaker — the row-level trigger only catches single-row
operations.

## PII encryption master key — required env var

The PII encryption helper (`src/lib/crypto/tenant-pii-encryption.ts`,
Phase 7 P0 #1) reads a master KEK from `TENANT_PII_MASTER_KEY`. The
helper throws on missing / malformed env var, so every environment
that loads R2/R7/R8/R11 PII columns will fail to boot without it.

Production deploys fail before touching the live standalone bundle when
`DATABASE_URL`, `NEXTAUTH_SECRET`, `NEXTAUTH_URL`, or `TENANT_PII_MASTER_KEY`
is missing from `/etc/leaddrive/app.env`. `APP_HOSTNAME` is optional and
defaults to `127.0.0.1`; do not set it to `0.0.0.0`, because the public entry
point must remain nginx/TLS rather than the raw Next.js upstream port.

Generate once per environment:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Store in your secret manager. The KEK is 32 random bytes hex-encoded
(64 hex chars). NEVER commit. NEVER share across environments —
prod/staging/dev must each have a distinct KEK.

### Rotation (slice-3)

Slice-2 keys are derived deterministically from this single KEK. To
rotate, replace the env var with a new 32-byte random value and
redeploy — but this will make all existing PII ciphertexts unreadable.
Slice-3 will add a re-encryption sweep: read each ciphertext with the
old KEK, write back with the new KEK. Until that sweep ships, rotation
requires a coordinated maintenance window.

Better: when the D5 NamedCredentials vault ships (see
`memory/project_payments_slice2_p0.md` item 2), swap the env-var
read in `loadMasterKek()` at `src/lib/crypto/tenant-pii-encryption.ts:71-91`
to a vault fetch. Vault-backed rotation becomes a vault-side concern.
