# AGENTS.md — LeadDrive Codex operating rules

## Canonical repository and production routing

- The only active GitHub repository is `rashadoni/leaddrive-v2`, with
  `origin=https://github.com/rashadoni/leaddrive-v2.git`.
- LeadDrive production is the Contabo host `13.140.132.245`, application path
  `/opt/leaddrive-v2`.
- `rashadrahimov/leaddrive-v2` and the former Hetzner host `46.224.171.53` are
  permanently retired. Never use them as a source-control, CI, deployment,
  inspection, recovery, or documentation target.
- Production releases travel only through the reviewed `main` branch and
  `.github/workflows/deploy.yml`; never copy or build a feature worktree on the
  production host.

## GitHub production route — verified 2026-09-26

The GitHub cutover is complete. `rashadoni/leaddrive-v2` is the only active
source and CI repository, and a reviewed `main` SHA has completed the
SHA-bound production workflow with an exact public build-info match. Azure and
legacy Contabo CI are not fallback release paths; the old Azure history is an
archive only.

GitHub-hosted macOS runners are prohibited. Native macOS/iOS jobs, if a project
actually needs them, must use the owner's physical Mac with
`runs-on: [self-hosted, macOS, ARM64, leaddrive-mac-local]`. Standard checks and
builds use GitHub-hosted Linux. The executable policy is
`scripts/ci/check-github-runner-policy.mjs`; do not weaken or bypass it.

Production sites, databases, backups, DNS and persistent services remain on
their registered targets. Never route a change through the archived Azure
pipelines or an old CI agent. Validate `/api/v1/public/build-info` before
reporting every release.

Default mode is **Codex-only**. There is no cross-agent baton file and no
cross-agent handoff protocol. Codex owns normal product work, checkpoint
commits, verification, and user-facing status.

**Delivery is governed by `docs/DELIVERY-ARCHITECTURE.md`, and it outranks this
file on anything about how a change reaches production.** Four layers, in short:

1. `main` accepts pull requests only. No direct push.
2. Every pull request passes the checks GitHub itself runs, all required on
   `main`: `pr-scope`, `static-checks`, `typecheck`, `runner-policy`, `scan`.
   The `agent-review` check was retired on 2026-09-11 by the owner: without an
   `ANTHROPIC_API_KEY` it reported green on every PR by design, and it was the
   only required context, so tests and typecheck were not required at all.
   On 2026-09-26 it was restored as an "independent exact-SHA review by another
   agent" (#439/#440); nobody published it, it blocked every PR, and the owner
   removed it again the same day: "remove it so it does not pop up for other
   sessions". Do not bring it back in any form — neither a paid AI reviewer in
   CI nor a status another session has to publish. If you find `agent-review`
   among the required contexts, remove it (standing owner authorization).
3. Production deploys only from `main`, with the atomic swap, health check and
   rollback that already exist.
4. Before merging anything a user will see, show the owner a short plain-language
   list of what is about to reach them and wait for his go-ahead. This is the one
   thing no check can do: on 2026-09-06 a correctly written dashboard feature
   nobody had asked for reached `main` with green checks.

The owner works alone and does not read diffs. Everything else is yours.

## Core workflow

- Work from a clean `main` worktree. If the user workspace is dirty or on a
  feature branch, create/use a separate clean worktree instead of touching
  unrelated changes.
- Auto-commit is ON: make checkpoint commits for logical units.
- Auto-handoff is OFF: do not create or update handoff files.
- Keep changes path-scoped. Do not do broad cleanup while implementing a
  feature request.
- Never use `git add -A` or `git add .`. Stage only explicit paths.
- Never use `git reset --hard`, force-push, or destructive cleanup unless the
  user explicitly asks for that exact operation.

## Fast lane vs safety lane

Fast lane is appropriate for docs, copy, small UI polish, narrow CSS/component
tweaks, and mechanical refactors that do not touch high-risk surfaces.

Safety lane applies to auth, tenant/RLS, Prisma/schema, billing, permissions,
deploy/build scripts, external sends/calls, background jobs, migrations/backfills,
or anything the user marks high-risk. For safety-lane work, use a short plan,
verify more broadly, and report blockers instead of guessing.

## Verification

Never report a check as passed unless it was actually run in the current tree.
Use the narrowest meaningful check for the change:

- docs-only: `git diff --check`
- UI-only: targeted lint/typecheck for touched files plus browser verification
  when practical
- code: targeted tests plus `npx tsc --noEmit` where practical
- `"use client"` boundary or `next.config.ts`: run or explicitly mark
  `npm run build` as NOT RUN/BLOCKED
- schema: Prisma validate/generate/migration procedure before deploy
- `messages/*.json`: `npm run i18n:check`

If a check is not run, say `NOT RUN` and why.

## Autonomy

The project owner runs several agent sessions in parallel (Codex, Claude
desktop, CI helpers) and does not want to be the message bus between them.
Standing authorization, granted 2026-09-06: **carry a change all the way to
production yourself.** That means, without asking for confirmation at any
step:

- push your branch and open the pull request;
- watch its checks, and when one is red, diagnose and fix it — a red check is
  work to do, not a question to forward;
- merge it into `main` once the required checks are green;
- let the deploy that follows the merge proceed (see "Deploy" below, which
  already carries standing deploy authorization).

Report the outcome, not each step. "Merged #1102, deployed, /api/v1/ping ok"
is the whole update the owner wants.

That authorization now runs through `docs/DELIVERY-ARCHITECTURE.md`: carry the
change yourself, but merge only once the five required checks are green, and
for anything a user will see, get the owner's go-ahead on the short list first.
Neither step is a request for permission to work — they are part of the work.

What this authorization does NOT cover, because no amount of autonomy makes
these safe:

- **Merging red.** Never merge with a failing required check, never use
  `--admin` to bypass one, and never weaken, relabel or delete a gate to get
  a merge through. If a gate is genuinely wrong, say so and leave it standing.
- **Destructive production data operations** — dropping or restoring a
  database, deleting a tenant, running a backfill that cannot be reversed.
  Prepare it, then ask.
- **Anything requiring the owner personally**: passwords, payment details,
  account creation, provider panels. Ask; do not improvise around it.
- **Someone else's in-flight branch.** Merge what you built. Do not merge
  another session's PR unless the owner asked you to.

If a merge you made breaks production, revert it and redeploy immediately —
that is also your job, and it does not need permission either.

## Deploy

Default production deploy is `git push origin main`, then GitHub Actions builds
on an ephemeral hosted Linux runner and deploys to the shared production host
registered in `clients/registry.json`. Do not infer its physical processing
region from an IP address; verify the provider contract/panel before a legal
claim.
Post-deploy smoke starts with `/api/v1/ping`; run feature-specific smoke checks
when relevant.

The project owner has granted standing authorization for deployment: after a
successful merge into `main`, deploy to production automatically without
asking again. Do not wait for another confirmation. For changes that have not
been merged into `main`, do not deploy them as an incidental step.

A merge does not ship at once (owner, 2027-01-01). Its «Deploy to Production» run
is filed with every job skipped, and the release train starts the newest one ten
times a day (Baku 07:30, 09:30, 11:00, 12:30, 14:00, 15:30, 17:00, 18:30, 20:30,
23:00). Merged is not deployed: report «merged, ships with the 14:00 release»,
and do not wait for it. Something urgent — production is broken, or the owner asks
for it now — put `[urgent]` in the pull request's title, or start the waiting run:
`gh workflow run release-train.yml -R rashadoni/leaddrive-v2`.

## UI and browser evidence

- Do not remove, move, or replace UI sections without explicit user approval.
- For visible UI work, inspect the actual page when practical.
- Never claim something is visible in a screenshot/browser unless you have
  concrete evidence. If uncertain, say so and verify differently.

## Help videos and voiceover

Which voice narrates a help video is the owner's decision, one per language
(2026-11-21: «для русского языка используй бесплатные озвучки», «также для
английского»; 2026-12-07, when the free service was slow and a paid voice was
offered instead: Russian and English stay free, Azerbaijani paid; 2026-12-22:
this section rewritten at his word). Until 2026-12-22 it banned `edge-tts`
outright, while the Russian and English films recorded since 2026-11-21 were
voiced with it.

- **Azerbaijani — the paid Gemini voice** (`gemini-3.8-flash-tts`, voice
  Kore), which `scripts/produce-guides.mjs` uses by default. Do not move
  Azerbaijani to a free voice unless the owner asks.
- **The lessons of «Kadr uçotu» — one paid voice in all three languages**
  (owner, 2026-12-27, after two samples: «Голос Б»): Gemini `Sulafat`, the
  voice of his phone line, model `gemini-3.8-flash-tts`, never the lite one.
  He had heard the lessons «в разных тонах, в некоторых как робот, в некоторых
  на турецком»: name the language and the manner in every request, say a
  lesson whole, read what the log says of every scene
  (`docs/help-video-scripts/personnel-kadr-ucotu.md`, «Один голос»). The rule
  of free Russian and English below stays for the other sections.
- **Russian and English — the free Microsoft neural voices through
  `edge-tts`** (`ru-RU-SvetlanaNeural`, `en-US-AvaNeural`). Do not offer a paid
  voice for these two languages, even when the free service is slow: it often
  refuses a new Russian phrase, so queue the phrases with retries and wait.
  The recorder takes such narration as ready files
  (`ENGINE_RU=prerecorded ENGINE_EN=prerecorded`).
- **Still forbidden for every help video**: offline and robotic synthesizers —
  macOS `say`, `pyttsx3`, `espeak`, `gTTS`, Coqui and the like.
- **No silent substitution.** When a language's voice fails, wait or stop and
  say so. Do not finish a film with another engine, and do not let a recorder
  fall back to a different voice on its own.
- **Check what the voice says, not what the script says**, before publishing:
  transcribe the narration with speech recognition and compare. Russian «ИИ»
  is spoken as the conjunction «и» (write «искусственный интеллект»), and an
  Azerbaijani name can sound like another word in English.
- Microsoft Azure Speech stays an approved provider only when the user
  explicitly requests it and credentials are supplied through environment
  variables. Do not commit credentials.
- A film may still be captured silent, as a draft or a rehearsal
  (`TTS_ENGINE=rehearsal`); a silent film is never published as a help video.
- This section is about help videos. The demo guide's narration keeps its own
  rule (`docs/DEMO_CENTER.md`, «Voice»).

## CI cost policy

CI runs on **GitHub-hosted Linux in the public repository
`rashadoni/leaddrive-v2`**. Standard runners are free for public repositories,
so PR checks no longer compete for a metered minute budget. What made the old
bill was `macos-*`: of the $121.17 charged in September 2026, $84.41 was macOS
and $36.76 Linux. That is why the macOS ban below is absolute and machine-checked.

The Contabo CI pool and the Azure DevOps pipelines that briefly replaced it are
retired. Their labels (`leaddrive-ci`, `leaddrive-typecheck`,
`leaddrive-ci-light`) must never reappear in a workflow.

- **Every GitHub-hosted job pins `runs-on: ubuntu-24.04`.** Not `ubuntu-latest`:
  that alias moves to the next LTS on GitHub's schedule, changing every job's
  base image on a day with no commit to bisect.
- **Never add `runs-on: macos-*`.** Not for a native check, not temporarily, not
  behind a label gate. Real native macOS/iOS work goes on the owner's physical
  Mac under `runs-on: [self-hosted, macOS, ARM64, leaddrive-mac-local]` with a
  `timeout-minutes`. As of 2026-09-09 the repository has no Swift/Xcode target,
  so no Mac runner is registered — if you think you need one, raise it first.
- `scripts/ci/check-github-runner-policy.mjs` enforces all of the above and is a
  required check. Run it locally before touching a workflow.
- The one remaining self-hosted runner is `[self-hosted, fanum-pbx-vpn]`, used
  only by `set-voice-provider-registry-cutover.yml` because it needs the PBX
  VPN. Do not route anything else to it and never put a production credential on
  a workflow you have just relabelled.

Cost is no longer the binding constraint; **wall-clock and review noise are**.
Keep the guards that exist:

- **Open pull requests as drafts and keep them draft while iterating.** The
  expensive `static-checks` and `typecheck` jobs skip drafts. Mark the PR ready
  for review when the branch is finished; that fires `ready_for_review` and the
  gate runs once, before the merge it guards.
  Since 2027-01-01 this is enforced: a commit pushed to a ready pull request turns
  it back into a draft and the heavy jobs wait. Fix everything you know of, merge
  `main` only on a conflict, then `gh pr ready <number>` — once.
  Whether a pull request is a draft is decided by `pr-scope` from the live pull
  request (`scripts/ci/pr-draft-state.sh`), not from
  `github.event.pull_request.draft`, which is a snapshot. On 2026-10-09 (#639) a
  push followed at once by "ready for review" produced a run whose event still
  said draft, while the `ready_for_review` run carried the previous commit and
  was cancelled: both heavy jobs were skipped and a ready pull request showed
  `CLEAN` with no test run. Hence the rule at merge time: on a pull request that
  changes code, `static-checks` and `typecheck` must be `success`. `skipped`
  there means "not checked", not "passed".
- Documentation-only changes (`**/*.md`, `docs/**`, `.agents/**`) do not start
  `pr-checks.yml`. Do not add code to a docs PR to make CI run.
- Any new `pull_request` workflow must declare a `paths:` filter narrower than
  the whole repository **and** a `concurrency:` group with
  `cancel-in-progress: true`, so a new push cancels the previous run.
  **One exception, and only one:** a workflow whose check is *required* on
  `main` must not be path-filtered. GitHub marks a required context satisfied
  only when a check run reports it, so a path-filtered required check leaves
  every PR outside its paths stuck on "Expected — waiting for status". That is
  why `runner-policy.yml` runs on every pull request. If you make a check
  required, remove its `paths:` filter in the same change.
- Do not remove these guards to make a check run sooner. Ask instead.

Because the repository is public:

- **Never use `pull_request_target`.** It runs with the base repository's
  secrets against untrusted head code. Plain `pull_request` does not hand
  secrets to fork PRs, which is what keeps `NEXTAUTH_SECRET` safe in
  `pr-checks.yml`.
- Fork pull requests must stay gated behind "Require approval for all external
  contributors" in Settings -> Actions.
- Treat every value in the `production` environment as production-grade. Nothing
  reads it except `deploy.yml` and the operational `workflow_dispatch` jobs.

Check Billing -> Actions usage by SKU weekly. **Any macOS SKU appearing at all
is an incident** — find the workflow that produced it and report it.

Measured numbers and the reasoning are in `docs/ci-cost-policy.md`.

## Warehouse and Accounting modules: work goes card by card

Any work on the Warehouse («Склад») and Accounting («Бухгалтерия») modules
starts with `python3 scripts/erp/next_card.py`: it names exactly one card, no
other card may be taken, and a rule becomes "done" only through the check
against a GitHub run report, never by the session's own word. The process rules
are in `/home/rashad/projects/erp-private/reports/exec/EXECUTION.md` (a private
folder on the server; the text of the rules and cards never enters this
repository — only numbers and short titles do). Commands: `scripts/erp/README.md`.

## Project references

- Architecture: `docs/ARCHITECTURE.md`
- Deployment: `docs/DEPLOYMENT.md`
- Client registry: `clients/registry.json`
- Current product plans live in `docs/` and implementation-plan files, not in a
  handoff file.
