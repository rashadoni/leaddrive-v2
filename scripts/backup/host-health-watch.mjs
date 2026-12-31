#!/usr/bin/env node
// Tell the owner when production's housekeeping stops: the page a person
// reaches stops answering, last night's backup did not run, or the disk is
// filling up.
//
// Why these three. docs/BACKUP_RUNBOOK.md lists what nothing watched: the main
// page from outside, the freshness of yesterday's dump, and free disk space.
// The WAL archive has its own watch, the line and the station have theirs.
// These three had none, and each is noticed on the day it is already too late.
//
// Everything is observed FROM OUTSIDE, and that is the point:
//   * the page is fetched the way a person reaches it — Cloudflare, nginx, the
//     app — so a green pass means somebody can actually get to the login form;
//   * the backups and the disk are read over ssh in one read-only call.
//
// Nothing is installed on production for this. The WAL check runs there because
// a five-minute timer already drives that script and two drivers would race
// for its lock; `systemctl show` and `df` are stateless reads, so a second
// script on production would be machinery for nothing.
//
// Because every verdict is reached HERE, every one of them waits for a second
// pass before it speaks: one bad network minute from this box pages nobody.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CLOUDFLARE_ONLY_PORTS, DOORS_PROGRAM, OPEN_PORTS, assessDoors, lookAtDoors } from './open-doors.mjs'
import { REMIND_MS, decide, isBoxOffline, run } from './watch-delivery.mjs'

const PROD_HOST = process.env.LD_HOST_WATCH_HOST ?? 'root@13.140.132.245'
const PROD_KEY = process.env.LD_HOST_WATCH_KEY ?? path.join(process.env.HOME ?? '', '.ssh/leaddrive_prod_2026_09_09')
const BASE_URL = (process.env.LD_HOST_WATCH_URL ?? 'https://app.leaddrivecrm.org').replace(/\/$/, '')
const SSH_TIMEOUT_MS = 30_000
const PAGE_TIMEOUT_MS = Number(process.env.LD_HOST_WATCH_PAGE_TIMEOUT_MS ?? 20_000)
// The page is server-rendered and goes through Cloudflare. 0.3–1.0 s is the
// normal range measured on 2026-11-02; six seconds means the single Node thread
// is busy, which is the shape every slowness incident here has had.
const PAGE_SLOW_MS = Number(process.env.LD_HOST_WATCH_PAGE_SLOW_MS ?? 6_000)

// What is watched is what actually runs on this production host, and only that.
//
// The schedule that runs is pgBackRest's (ops/systemd/leaddrive-wal-backup.*,
// live since 2026-11-01), so it is watched through its own timer and service: a
// backup that writes somewhere else is still a backup, but a timer that is gone
// is not.
//
// The four units of the commissioning chain — leaddrive-postgres-backup,
// leaddrive-secrets-snapshot, leaddrive-runtime-files-snapshot and
// leaddrive-log-ship — are deliberately NOT here. Measured on production on
// 2026-11-02: the first two are `disabled`, the third is not installed, and
// log shipping is enabled but cannot work until the runbook's log evidence is
// finished. That is the documented state of an uncommissioned host (the
// recovery gate runs in plain mode), not an incident, and a watch that reds on
// a chosen gap reds for ever — after which nobody reads it. Put each one back
// the day its activation is finished; the runbook's own stop conditions
// require all four to be loaded, enabled and active before that gate counts
// as closed.
//
// `recordedBy`: where the job's last result is written down apart from systemd.
// systemd keeps a service's exit time in memory, so after any restart of the
// server the unit reads as never having run, until its next scheduled run. On
// 2026-11-23 Contabo's host migration restarted production at 18:34, and this
// watch called a backup taken that same morning «ни разу не отработал», with a
// reminder every hour through the night.
export const WATCHED_JOBS = [
  { unit: 'leaddrive-wal-backup', what: 'бэкап pgBackRest', warnHours: 30, critHours: 50, recordedBy: 'pgbackrest' },
]

// The newest backup in the repository as "<stop epoch> <1 if it has errors>".
// Asked only while systemd has no answer: this read goes to object storage,
// and the probe runs every five minutes. --log-level-console=info because at the
// production config's `warn` pgBackRest prints nothing for `info`.
const PGBACKREST_NEWEST = [
  'import json, sys',
  'b = sorted((x["timestamp"]["stop"], int(bool(x.get("error", False)))) for s in json.load(sys.stdin) for x in s.get("backup", []))',
  'print(*b[-1]) if b else None',
].join('\n')

// The backup the owner actually relies on is made by a host script
// (/usr/local/sbin/leaddrive-backup.sh, since 2026-10-23) and lands here,
// age-encrypted. Its scheduler is not ours to name, so it is watched by what it
// produces: the age of the newest file of each shape.
export const BACKUP_DIR = process.env.LD_HOST_WATCH_BACKUP_DIR ?? '/var/backups/leaddrive'

// The offsite copy of client files (scripts/backup/uploads-offsite-mirror.sh)
// leaves its state here, flat key=value so this watch reads it with the same
// parser as everything else. While the file is absent nothing is said: the copy
// is not installed on every host, and the open gap is recorded in
// docs/BACKUP_RUNBOOK.md rather than shouted at the owner every five minutes.
export const UPLOADS_OFFSITE_STATE = process.env.LD_HOST_WATCH_OFFSITE_STATE ?? '/var/lib/leaddrive-uploads-offsite/state'
export const OFFSITE_WARN_HOURS = 30
export const OFFSITE_CRIT_HOURS = 50
export const WATCHED_BACKUP_FILES = [
  { key: 'dump', glob: '*.dump.age', what: 'ночной дамп базы', warnHours: 30, critHours: 50 },
  { key: 'secrets', glob: 'etc-leaddrive-*.tgz.age', what: 'снимок секретов хоста', warnHours: 30, critHours: 50 },
]

export const WATCHED_MOUNTS = ['/', '/var/lib/leaddrive-v2', '/var/backups/leaddrive', '/opt/leaddrive-v2']

// Absolute floors first, a percentage only as a second and tighter alarm.
// A percentage alone is wrong at both ends: ten per cent of twenty terabytes is
// two terabytes and nobody needs waking, while ten per cent of a small disk is
// gone in a night. What matters is how long there is to react, and the things
// that grow here — call recordings, encrypted files, out-logs — grow in
// gibibytes a day, so gibibytes is the honest unit. The percentage catches the
// case the floors cannot: a disk so small that even 6 GiB is nearly all of it.
// What grows on this disk, measured once an hour (du is the one slow read here).
// 2026-11-13: each deploy copied all client files (8.4 GiB) into the deploy
// backups, five kept — 42 GiB in a day, and the free-space alarm (15 GiB left)
// would have spoken only when the disk was nearly gone. Growth is the earlier
// signal, and naming the folder that grew is what saves the search.
export const DEPLOY_BACKUPS_DIR = '/opt/leaddrive-v2-backups'
export const WATCHED_GROWTH_DIRS = [
  DEPLOY_BACKUPS_DIR,
  '/var/lib/leaddrive-v2/uploads',
  '/var/lib/postgresql',
  '/var/backups/leaddrive',
  '/var/log',
  '/opt/leaddrive-v2/web-releases',
  '/opt/leaddrive-v2/line-releases',
]
// Five deploy backups of a release (~0.8 GiB each, measured 2026-11-14) are
// about 4 GiB; twice that means the deploy is keeping something it should not.
export const DEPLOY_BACKUPS_WARN_GIB = 8
// The whole product grows by about a gibibyte a month (files, recordings, logs);
// ten in a day is never ordinary.
export const GROWTH_WARN_GIB = 10
export const GROWTH_WINDOW_MS = 24 * 3600_000
export const SIZES_EVERY_MS = 3600_000
const GIB = 1024 ** 3

export const DISK_WARN_GIB = 15
export const DISK_CRIT_GIB = 6
export const DISK_WARN_PERCENT = 10
export const DISK_CRIT_PERCENT = 5

// The keys of the WhatsApp numbers. On 2026-12-21 the key of the number LeadDrive writes from for every
// company — sign-in codes, signing codes and links — expired, and for 28 hours nothing said so. Production
// now asks Meta about every number's key once an hour (src/lib/whatsapp-key-watch.ts) and leaves what it
// learned on the number's own row; this watch reads the count of dead keys there, so the owner hears of it in
// Telegram too, and not only in the CRM whose own messages may be the thing that stopped.
//
// One read-only statement, through the same `sudo -u postgres` the backup repository is asked with. It is
// written without a `>` on purpose: the contract test reads every `>` in the probe as a redirection.
export const WHATSAPP_KEYS_DB = process.env.LD_HOST_WATCH_DB ?? 'leaddrive_v2'
export const WHATSAPP_KEYS_SQL = [
  "select format('wakeys=read checked=%s dead=%s platformdead=%s',",
  "coalesce(floor(extract(epoch from max(jsonb_extract_path_text(settings, 'keyWatch', 'checkedAt')::timestamptz)))::bigint::text, ''),",
  "count(*) filter (where jsonb_extract_path_text(settings, 'keyWatch', 'state') = 'dead'),",
  "count(*) filter (where jsonb_extract_path_text(settings, 'keyWatch', 'state') = 'dead' and jsonb_extract_path_text(settings, 'keyWatch', 'platform') = 'true'))",
  `from channel_configs where "channelType" = 'whatsapp' and "isActive"`,
].join(' ')
// The check runs once an hour; six without an answer from Meta about any key is the check itself not running.
export const WHATSAPP_KEYS_STALE_HOURS = 6

/**
 * The one command that runs on production. Read-only by construction: it asks
 * systemd what it already knows and df how much room is left. The host does the
 * date arithmetic, because systemd prints timestamps in the host's own zone
 * (production runs Europe/Berlin) and `Date.parse` cannot be trusted with
 * "Mon 2026-11-02 02:15:31 CET".
 */
export function probeProgram(jobs = WATCHED_JOBS, mounts = WATCHED_MOUNTS, backupDir = BACKUP_DIR, files = WATCHED_BACKUP_FILES, sizeDirs = []) {
  return [
    'set -u',
    "printf 'now=%s\\n' \"$(date -u +%s)\"",
    // The backup files, newest first. `newest` is the newest file of ANY name:
    // when a shape finds nothing, the message can name what IS there instead
    // of leaving the owner with "no dump" and no idea whether the watch is
    // simply looking for the wrong name.
    `if [ -f ${UPLOADS_OFFSITE_STATE} ]; then cat ${UPLOADS_OFFSITE_STATE}; fi`,
    `if [ -d ${backupDir} ]; then`,
    "  printf 'backupdir=present\\n'",
    `  printf 'newest=%s\\n' "$(find ${backupDir} -maxdepth 1 -type f -printf '%T@ %f\\n' 2>/dev/null | sort -nr | head -1 | tr ' ' '|')"`,
    ...files.flatMap((file) => [
      `  printf 'file=${file.key} found=%s\\n' "$(find ${backupDir} -maxdepth 1 -type f -name '${file.glob}' -printf '%T@ %f\\n' 2>/dev/null | sort -nr | head -1 | tr ' ' '|')"`,
    ]),
    'else',
    "  printf 'backupdir=missing\\n'",
    'fi',
    // What production's hourly look at the WhatsApp keys left behind. Silent where there is no such database.
    `timeout 10 sudo -n -u postgres psql -d ${WHATSAPP_KEYS_DB} -Atqc "${WHATSAPP_KEYS_SQL.replaceAll('"', '\\"')}" 2>/dev/null || true`,
    `for unit in ${jobs.map((job) => job.unit).join(' ')}; do`,
    '  stamp="$(systemctl show -p ExecMainExitTimestamp --value "$unit.service" 2>/dev/null || true)"',
    '  finished=""',
    '  if [ -n "$stamp" ]; then finished="$(date -d "$stamp" +%s 2>/dev/null || true)"; fi',
    '  recorded=""',
    ...jobs.filter((job) => job.recordedBy === 'pgbackrest').flatMap((job) => [
      `  if [ -z "$finished" ] && [ "$unit" = "${job.unit}" ]; then`,
      `    recorded="$(timeout 15 sudo -n -u postgres pgbackrest --log-level-console=info --output=json info 2>/dev/null | python3 -I -c '${PGBACKREST_NEWEST}' 2>/dev/null || true)"`,
      '  fi',
    ]),
    "  printf 'unit=%s load=%s enabled=%s result=%s finished=%s recorded=%s recordederror=%s\\n' \"$unit\" \\",
    '    "$(systemctl show -p LoadState --value "$unit.timer" 2>/dev/null || echo unknown)" \\',
    '    "$(systemctl show -p UnitFileState --value "$unit.timer" 2>/dev/null || echo unknown)" \\',
    '    "$(systemctl show -p Result --value "$unit.service" 2>/dev/null || echo unknown)" \\',
    '    "$finished" "${recorded%% *}" "${recorded##* }"',
    'done',
    `for mount in ${mounts.join(' ')}; do`,
    '  df -P -- "$mount" 2>/dev/null | awk -v m="$mount" \'NR==2 {printf "disk=%s fs=%s total=%s avail=%s\\n", m, $1, $2, $4}\'',
    'done',
    // What the server listens on, and whether its firewall is up (open-doors.mjs).
    ...DOORS_PROGRAM,
    // Sizes only when asked (once an hour): du walks every file.
    ...(sizeDirs.length
      ? [
          `for dir in ${sizeDirs.join(' ')}; do`,
          '  if [ -d "$dir" ]; then printf \'size=%s bytes=%s\\n\' "$dir" "$(du -sxb -- "$dir" 2>/dev/null | cut -f1)"; fi',
          'done',
        ]
      : []),
  ].join('\n')
}

// "<epoch>.<fraction>|<name>" as the probe prints it, or nothing at all.
function splitFound(value) {
  if (!value) return null
  const [stamp, name] = value.split('|')
  const at = Number(stamp) * 1000
  if (!Number.isFinite(at) || at <= 0) return null
  return { at, name: name ?? '' }
}

export function parseProbe(text) {
  const out = { now: NaN, jobs: new Map(), disks: [], files: new Map(), backupDir: '', newest: null, offsite: {}, sizes: new Map(), waKeys: null, listeners: [], firewall: '' }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const fields = Object.fromEntries(
      line
        .trim()
        .split(' ')
        .map((pair) => {
          const at = pair.indexOf('=')
          return at < 0 ? [pair, ''] : [pair.slice(0, at), pair.slice(at + 1)]
        }),
    )
    if (fields.now !== undefined) out.now = Number(fields.now) * 1000
    else if (fields.wakeys !== undefined) out.waKeys = fields
    else if (fields.listen !== undefined) out.listeners.push({ listen: fields.listen, by: fields.by })
    else if (fields.firewall !== undefined) out.firewall = fields.firewall
    else if (fields.unit !== undefined) out.jobs.set(fields.unit, fields)
    else if (fields.disk !== undefined) out.disks.push(fields)
    else if (fields.size !== undefined) {
      const bytes = Number(fields.bytes)
      if (fields.bytes !== '' && Number.isFinite(bytes)) out.sizes.set(fields.size, bytes)
    }
    // The offsite state is a file of its own, so each of its keys arrives on
    // its own line — not one line with every field, like the others here.
    else if (Object.keys(fields).some((key) => key.startsWith('offsite'))) Object.assign(out.offsite, fields)
    else if (fields.backupdir !== undefined) out.backupDir = fields.backupdir
    else if (fields.newest !== undefined) out.newest = splitFound(fields.newest)
    else if (fields.file !== undefined) out.files.set(fields.file, splitFound(fields.found))
  }
  return out
}

function hours(ms) {
  return Math.round(ms / 3600_000)
}

/** Verdicts about the nightly chain. */
export function assessJobs(probe, jobs = WATCHED_JOBS) {
  const problems = []
  // Production's own clock, so a wrong clock on this box cannot invent an age.
  const now = Number.isFinite(probe.now) ? probe.now : Date.now()
  for (const job of jobs) {
    const key = `job:${job.unit}`
    const seen = probe.jobs.get(job.unit)
    if (!seen) {
      problems.push({ key, critical: true, text: `прод не ответил про ${job.what} (${job.unit})` })
      continue
    }
    if (seen.load !== 'loaded') {
      problems.push({ key, critical: true, text: `${job.what}: таймера ${job.unit}.timer на проде нет (${seen.load || 'пусто'})` })
      continue
    }
    if (seen.enabled !== 'enabled' && seen.enabled !== 'enabled-runtime') {
      problems.push({ key, critical: true, text: `${job.what}: таймер ${job.unit}.timer не включён (${seen.enabled || 'пусто'}) — расписания нет` })
      continue
    }
    let finished = Number(seen.finished) * 1000
    if (!seen.finished || !Number.isFinite(finished) || finished <= 0) {
      // A unit that never ran reports Result=success, and so does one whose
      // server restarted since its last run: systemd has forgotten it. The
      // job's own record tells the two apart, and its age is then judged by the
      // same thresholds, so a backup that really stopped still alarms.
      const recorded = Number(seen.recorded) * 1000
      if (!seen.recorded || !Number.isFinite(recorded) || recorded <= 0) {
        problems.push({ key, critical: true, text: `${job.what}: ${job.unit}.service ни разу не отработал` })
        continue
      }
      if (seen.recordederror !== '0') {
        problems.push({ key, critical: true, text: `${job.what}: последний бэкап в хранилище записан с ошибками (${hours(now - recorded)} ч назад)` })
        continue
      }
      finished = recorded
    } else if (seen.result !== 'success') {
      problems.push({ key, critical: true, text: `${job.what}: последний запуск завершился как ${seen.result} (${hours(now - finished)} ч назад)` })
      continue
    }
    const age = now - finished
    if (age > job.critHours * 3600_000) {
      problems.push({ key, critical: true, text: `${job.what} не делался ${hours(age)} ч (порог ${job.critHours} ч)` })
    } else if (age > job.warnHours * 3600_000) {
      problems.push({ key, critical: false, text: `${job.what} не делался ${hours(age)} ч (порог ${job.warnHours} ч)` })
    }
  }
  return problems
}

/**
 * Verdicts about the backup files the host script leaves behind. A shape that
 * matches nothing is an alarm that names the newest file there is, so a watch
 * looking for the wrong name says something useful instead of something scary.
 */
export function assessBackupFiles(probe, files = WATCHED_BACKUP_FILES, dir = BACKUP_DIR) {
  if (!probe.backupDir) return []
  const now = Number.isFinite(probe.now) ? probe.now : Date.now()
  if (probe.backupDir !== 'present') {
    return [{ key: 'backupdir', critical: true, text: `каталога бэкапов ${dir} на проде нет` }]
  }
  const problems = []
  for (const file of files) {
    const key = `backup:${file.key}`
    const found = probe.files.get(file.key)
    if (!found) {
      const instead = probe.newest
        ? `самый свежий файл там — ${probe.newest.name} (${hours(now - probe.newest.at)} ч назад)`
        : `и каталог пуст`
      problems.push({ key, critical: true, text: `${file.what}: в ${dir} нет ни одного ${file.glob}; ${instead}` })
      continue
    }
    const age = now - found.at
    if (age > file.critHours * 3600_000) {
      problems.push({ key, critical: true, text: `${file.what} ${found.name} сделан ${hours(age)} ч назад (порог ${file.critHours} ч)` })
    } else if (age > file.warnHours * 3600_000) {
      problems.push({ key, critical: false, text: `${file.what} ${found.name} сделан ${hours(age)} ч назад (порог ${file.warnHours} ч)` })
    }
  }
  return problems
}

/**
 * Verdicts about the offsite copy of client files, and about the disk it reads.
 * Silent until the copy is installed; after that, a copy that stopped is an
 * alarm — the whole reason it exists is that the database comes back from
 * object storage and the files it points at did not — and a client's file
 * lying plain on that disk is a warning.
 */
export function assessUploadsOffsite(probe) {
  const state = probe.offsite ?? {}
  if (state.offsite !== 'present') return []
  const problems = []
  const copy = assessOffsiteCopy(state, probe)
  if (copy) problems.push(copy)
  // Not about the copy: everything is age-encrypted on the way out either way.
  // The mirror walks the whole tree, so it is the one thing here that looks at
  // the disk and can tell that a client's file is lying on it plain — which
  // tenant-file-readers-guard.test.ts cannot see, because it reads code. The
  // journal of the mirror's own run names the directories.
  const plain = Number(state.offsite_plain_unexpected)
  if (Number.isFinite(plain) && plain > 0) {
    problems.push({
      key: 'uploads-plain',
      critical: false,
      text: `на диске ${plain} незашифрованных файл(ов) клиентов (журнал leaddrive-uploads-offsite назовёт каталоги)`,
    })
  }
  return problems
}

/** One verdict about the copy itself, or null while it is healthy. */
function assessOffsiteCopy(state, probe) {
  const now = Number.isFinite(probe.now) ? probe.now : Date.now()
  const ranAt = Number(state.offsite_ran_at) * 1000
  const pending = Number(state.offsite_pending)
  const backlog = Number.isFinite(pending) && pending > 0 ? `, в очереди ${pending} файл(ов)` : ''
  if (!Number.isFinite(ranAt) || ranAt <= 0) {
    return { key: 'offsite', critical: true, text: 'копия файлов клиентов оставила состояние без времени прогона' }
  }
  const age = now - ranAt
  if (age > OFFSITE_CRIT_HOURS * 3600_000) {
    return { key: 'offsite', critical: true, text: `копия файлов клиентов не делалась ${hours(age)} ч (порог ${OFFSITE_CRIT_HOURS} ч)${backlog}` }
  }
  if (age > OFFSITE_WARN_HOURS * 3600_000) {
    return { key: 'offsite', critical: false, text: `копия файлов клиентов не делалась ${hours(age)} ч (порог ${OFFSITE_WARN_HOURS} ч)${backlog}` }
  }
  if (state.offsite_status === 'crit') {
    return { key: 'offsite', critical: true, text: `копия файлов клиентов не отправила ни одного файла (отказов ${state.offsite_failures ?? '?'})${backlog}` }
  }
  if (state.offsite_status === 'warn') {
    return { key: 'offsite', critical: false, text: `копия файлов клиентов прошла с отказами (${state.offsite_failures ?? '?'})${backlog}` }
  }
  return null
}

/**
 * Verdicts about the keys of the WhatsApp numbers, from what production's own hourly check wrote down.
 * Silent until that check has run once: before it is deployed, and on a host with no number, there is
 * nothing to read and nothing wrong.
 */
export function assessWhatsAppKeys(probe) {
  const seen = probe?.waKeys
  if (!seen) return []
  const problems = []
  const dead = Number(seen.dead)
  const platformDead = Number(seen.platformdead)
  if (Number.isFinite(platformDead) && platformDead > 0) {
    problems.push({
      key: 'wa-key-platform',
      critical: true,
      text: 'ключ WhatsApp номера LeadDrive больше не принимается Meta: коды входа и подписи не уходят ни одному клиенту. Выпустите новый ключ в Meta и вставьте его у номера в CRM: «Настройки → Каналы»',
    })
  }
  const others = (Number.isFinite(dead) ? dead : 0) - (Number.isFinite(platformDead) ? platformDead : 0)
  if (others > 0) {
    problems.push({
      key: 'wa-key',
      critical: false,
      text: `у ${others} номер(ов) WhatsApp клиентов не работает ключ Meta: сообщения с них не уходят. Администраторам этих компаний CRM уже написала`,
    })
  }
  const checked = Number(seen.checked) * 1000
  if (seen.checked && Number.isFinite(checked) && checked > 0) {
    const now = Number.isFinite(probe.now) ? probe.now : Date.now()
    const age = now - checked
    if (age > WHATSAPP_KEYS_STALE_HOURS * 3600_000) {
      problems.push({
        key: 'wa-key-stale',
        critical: false,
        text: `проверка ключей WhatsApp на проде не получала ответа Meta ${hours(age)} ч (должна раз в час): работают ли ключи, сейчас неизвестно`,
      })
    }
  }
  return problems
}

/** Verdicts about free space, one per filesystem however many paths share it. */
export function assessDisks(probe) {
  const problems = []
  const seen = new Set()
  for (const disk of probe.disks) {
    if (seen.has(disk.fs)) continue
    seen.add(disk.fs)
    const total = Number(disk.total)
    const avail = Number(disk.avail)
    if (!Number.isFinite(total) || !Number.isFinite(avail) || total <= 0) continue
    const gib = avail / 1024 / 1024
    const percent = (avail / total) * 100
    const where = `${disk.fs} (${disk.disk})`
    const much = `${gib.toFixed(1)} ГиБ из ${(total / 1024 / 1024).toFixed(0)} (${percent.toFixed(1)} %)`
    if (gib < DISK_CRIT_GIB || percent < DISK_CRIT_PERCENT) {
      problems.push({ key: `disk:${disk.fs}`, critical: true, text: `на диске ${where} осталось ${much}` })
    } else if (gib < DISK_WARN_GIB || percent < DISK_WARN_PERCENT) {
      problems.push({ key: `disk:${disk.fs}`, critical: false, text: `на диске ${where} осталось ${much}` })
    }
  }
  return problems
}

const gibText = (bytes) => `${(bytes / GIB).toFixed(1)} ГиБ`

/** The deploy's own backups: a release each, not the client files. */
export function assessDeployBackups(probe) {
  const bytes = probe?.sizes?.get(DEPLOY_BACKUPS_DIR)
  if (!Number.isFinite(bytes) || bytes <= DEPLOY_BACKUPS_WARN_GIB * GIB) return []
  return [{
    key: 'deploy-backups',
    critical: false,
    text: `бэкапы деплоя в ${DEPLOY_BACKUPS_DIR} заняли ${gibText(bytes)} (норма до ${DEPLOY_BACKUPS_WARN_GIB}): деплой хранит то, что не должен копировать`,
  }]
}

/**
 * Adds this hour's reading to the history kept on this box: used space of the
 * root filesystem and the size of each watched folder. A day and a bit is kept.
 */
export function recordGrowth(history, probe, now) {
  if (!probe?.sizes?.size) return history
  const root = probe.disks.find((disk) => disk.disk === '/')
  const used = root ? (Number(root.total) - Number(root.avail)) * 1024 : NaN
  if (!Number.isFinite(used)) return history
  const sample = { at: now, used, sizes: Object.fromEntries(probe.sizes) }
  return [...history, sample].filter((s) => now - s.at <= GROWTH_WINDOW_MS + 6 * 3600_000)
}

/**
 * The disk grew too much in a day: say by how much and which watched folders
 * grew — or that none did, so the search starts elsewhere.
 */
export function assessGrowth(history) {
  if (!history?.length) return []
  const latest = history[history.length - 1]
  // The reading closest to a day before the latest one, but at least 20 hours old.
  const old = history.filter((s) => latest.at - s.at >= 20 * 3600_000).at(-1)
  if (!old) return []
  const grew = latest.used - old.used
  if (grew <= GROWTH_WARN_GIB * GIB) return []
  const hoursApart = Math.round((latest.at - old.at) / 3600_000)
  const folders = Object.entries(latest.sizes)
    .map(([dir, bytes]) => [dir, bytes - (old.sizes?.[dir] ?? bytes)])
    .filter(([, diff]) => diff >= 0.5 * GIB)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([dir, diff]) => `${dir} +${gibText(diff)}`)
  const where = folders.length ? `больше всего выросли: ${folders.join(', ')}` : 'наблюдаемые папки не выросли — рост в другом месте'
  return [{ key: 'growth', critical: false, text: `за ${hoursApart} ч занято на диске на ${gibText(grew)} больше; ${where}` }]
}

/** The verdict about the page, with ping as the discriminator. */
export function assessPage(page) {
  if (page.ok) {
    if (page.ms > PAGE_SLOW_MS) {
      return [{ key: 'page', critical: false, text: `страница входа открылась за ${(page.ms / 1000).toFixed(1)} с (порог ${PAGE_SLOW_MS / 1000} с)` }]
    }
    return []
  }
  const text = page.pingOk
    ? `страница входа не открывается снаружи (${page.reason}), а /api/v1/ping отвечает: приложение живо, страница — нет`
    : `прод не отвечает снаружи: ${page.reason}`
  return [{ key: 'page', critical: true, text }]
}

async function readProduction(withSizes = false) {
  const override = process.env.LD_HOST_WATCH_PROBE_CMD
  const program = probeProgram(WATCHED_JOBS, WATCHED_MOUNTS, BACKUP_DIR, WATCHED_BACKUP_FILES, withSizes ? WATCHED_GROWTH_DIRS : [])
  const result = override
    ? await run('sh', ['-c', override], SSH_TIMEOUT_MS)
    : await run(
        'ssh',
        ['-i', PROD_KEY, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', PROD_HOST, program],
        SSH_TIMEOUT_MS,
      )
  if (result.code !== 0) {
    return { error: (result.stderr || result.stdout).trim().split('\n').pop() ?? 'ssh не ответил' }
  }
  return { probe: parseProbe(result.stdout) }
}

async function get(url, timeoutMs) {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow', headers: { 'user-agent': 'ld-host-watch' } })
    const body = await response.text()
    return { status: response.status, finalUrl: response.url, body, ms: Date.now() - started }
  } catch (error) {
    return { error: error?.name === 'AbortError' ? `нет ответа за ${timeoutMs / 1000} с` : String(error?.message ?? error), ms: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Fetches the page a person lands on. `/` answers 307 to `/login`, so the
 * redirect is followed and the destination is where the markup must appear:
 * that whole chain is what a person goes through, and asserting the markup is
 * what tells an app-rendered page from a Cloudflare error page with a 200.
 */
export async function checkPage(baseUrl = BASE_URL, timeoutMs = PAGE_TIMEOUT_MS) {
  const page = await get(`${baseUrl}/`, timeoutMs)
  if (page.error) return { ok: false, reason: page.error, ms: page.ms }
  if (page.status !== 200) return { ok: false, reason: `код ${page.status}`, ms: page.ms }
  if (!page.finalUrl.endsWith('/login')) return { ok: false, reason: `увело не на /login, а на ${page.finalUrl}`, ms: page.ms }
  if (!page.body.includes('/_next/static/')) return { ok: false, reason: 'ответ не похож на страницу приложения', ms: page.ms }
  return { ok: true, ms: page.ms }
}

async function main() {
  const stateDir = process.env.LD_HOST_WATCH_STATE ?? path.join(process.env.HOME ?? '', '.local/state/ld-host-watch')
  const notify = process.env.LD_HOST_WATCH_NOTIFY ?? path.join(process.env.HOME ?? '', 'bin/notify-telegram')
  const prefix = process.env.LD_HOST_WATCH_PREFIX ?? ''
  const dryRun = process.argv.includes('--dry-run')
  mkdirSync(stateDir, { recursive: true, mode: 0o700 })

  if (process.argv.includes('--notify-failure')) {
    // OnFailure of the watch unit: silence must not read as a healthy host.
    const stamp = path.join(stateDir, 'failure-notified')
    if (existsSync(stamp) && Date.now() - Number(readFileSync(stamp, 'utf8')) < 6 * 3600_000) return
    const { code } = await run(notify, [
      `${prefix}⚠️ Сторож прода сам сломался`,
      'Проверка страницы, бэкапов, диска, портов и закрытых файлов не смогла выполниться, поэтому эти тревоги сейчас не придут. Перешли это сообщение в сессию Claude.',
    ], SSH_TIMEOUT_MS)
    if (code === 0) writeFileSync(stamp, String(Date.now()))
    return
  }

  const stateFile = path.join(stateDir, 'state.json')
  const local = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : {}

  const page = await checkPage()
  if (!page.ok) page.pingOk = (await get(`${BASE_URL}/api/v1/ping`, PAGE_TIMEOUT_MS)).status === 200
  const history = Array.isArray(local.growth) ? local.growth : []
  const sizesDue = !history.length || Date.now() - history[history.length - 1].at >= SIZES_EVERY_MS
  const read = await readProduction(sizesDue)
  const growth = read.probe ? recordGrowth(history, read.probe, Date.now()) : history

  // When this box has no network every probe fails at once, and none of those
  // failures says anything about production.
  if (!page.ok && read.error && (await isBoxOffline())) {
    console.log('this box is offline; pass not counted')
    return
  }

  const doors = await lookAtDoors(PROD_HOST.replace(/^.*@/, ''), read.probe ?? null)

  const problems = [
    ...assessPage(page),
    ...assessDoors(read.probe ?? null, doors),
    ...(read.error
      ? [{ key: 'unreachable', critical: true, text: `не удалось прочитать состояние прода по ssh: ${read.error}` }]
      : [...assessJobs(read.probe), ...assessBackupFiles(read.probe), ...assessUploadsOffsite(read.probe), ...assessDisks(read.probe), ...assessDeployBackups(read.probe), ...assessWhatsAppKeys(read.probe)]),
    // From this box's own history: it speaks even in the hour no sizes were read.
    ...assessGrowth(growth),
  ]

  const now = Date.now()
  // Every verdict here is this box's own, so every one waits for a second pass.
  const { incidents, sends, held, recovered } = decide(problems, local, now, { needsTwoRuns: () => true, remindMs: REMIND_MS })

  for (const send of sends) {
    const head = `${prefix}${send.critical ? '🔴' : '⚠️'} Прод${send.repeat ? ' (всё ещё)' : ''}`
    console.log(`${head}: ${send.text}`)
    if (!dryRun) await run(notify, [head, send.text], SSH_TIMEOUT_MS)
  }
  if (recovered) {
    console.log('прод снова в порядке')
    if (!dryRun) await run(notify, [`${prefix}✅ Прод снова в порядке`, 'Страница, бэкапы, диск, порты и закрытые файлы в норме.'], SSH_TIMEOUT_MS)
  }
  if (!sends.length && !recovered) {
    if (!problems.length) {
      const offsite = read.probe?.offsite?.offsite === 'present'
        ? `, копия файлов клиентов свежая${Number(read.probe.offsite.offsite_pending) > 0 ? ` (в очереди ${read.probe.offsite.offsite_pending})` : ''}`
        : ''
      console.log(`страница ${(page.ms / 1000).toFixed(2)} с, бэкапы и диск в порядке${offsite}; наружу открыты только ${[...OPEN_PORTS.keys()].filter((port) => !CLOUDFLARE_ONLY_PORTS.includes(port)).join(' и ')} (сайт — через Cloudflare), закрытых адресов проверено ${doors.addresses.answered} из ${doors.addresses.asked}`)
    } else {
      for (const h of held) console.log(`${h.key}: ${h.detail} — ${h.text}`)
    }
  }

  if (!dryRun) writeFileSync(stateFile, JSON.stringify({ ...local, incidents, growth }), { mode: 0o600 })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
