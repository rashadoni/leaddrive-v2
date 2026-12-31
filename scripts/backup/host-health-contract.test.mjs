// What the production housekeeping watch must keep doing: notice that the
// login page stopped answering, that last night's backup did not run, and that
// the disk is filling up — and stay quiet otherwise, because a watch nobody
// believes is worse than none.
//
// The verdicts are pure functions, so they are tested on fixtures. The two
// things that cannot be faked without losing the point — the shell that runs on
// production and the page fetch — are run for real: the probe program against
// this machine's own systemd and df, the page check against a local server.
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_DIR,
  DEPLOY_BACKUPS_DIR,
  DEPLOY_BACKUPS_WARN_GIB,
  DISK_CRIT_GIB,
  GROWTH_WARN_GIB,
  WATCHED_GROWTH_DIRS,
  assessDeployBackups,
  assessGrowth,
  recordGrowth,
  WATCHED_BACKUP_FILES,
  WATCHED_JOBS,
  WATCHED_MOUNTS,
  WHATSAPP_KEYS_DB,
  WHATSAPP_KEYS_SQL,
  WHATSAPP_KEYS_STALE_HOURS,
  assessWhatsAppKeys,
  assessBackupFiles,
  assessDisks,
  assessUploadsOffsite,
  assessJobs,
  assessPage,
  checkPage,
  parseProbe,
  probeProgram,
} from './host-health-watch.mjs';
import {
  CLOUDFLARE_RANGES,
  DANGEROUS_PORTS,
  DOORS_PROGRAM,
  OPEN_PORTS,
  assessDoors,
  knockPorts,
  newCloudflareRanges,
  openAddresses,
  publicPort,
  unexpectedListeners,
} from './open-doors.mjs';
import { decide } from './watch-delivery.mjs';

const HOUR = 3600_000;
const NOW = Date.parse('2026-11-02T12:00:00Z');

const WATCHED = WATCHED_JOBS[0];
const DUMP = WATCHED_BACKUP_FILES.find((f) => f.key === 'dump');
const SECRETS = WATCHED_BACKUP_FILES.find((f) => f.key === 'secrets');

function probe({ jobs = [], disks = [], files = [], dir = '', newest = '', offsite = null, now = NOW } = {}) {
  return parseProbe(
    [
      `now=${Math.round(now / 1000)}`,
      ...(offsite ? Object.entries({ offsite: 'present', ...offsite }).map(([k, v]) => `${k}=${v}`) : []),
      ...(dir ? [`backupdir=${dir}`] : []),
      ...(newest ? [`newest=${newest}`] : []),
      ...files.map((f) => `file=${f.key} found=${f.found ?? ''}`),
      ...jobs.map((j) => `unit=${j.unit} load=${j.load ?? 'loaded'} enabled=${j.enabled ?? 'enabled'} result=${j.result ?? 'success'} finished=${j.finished ?? ''} recorded=${j.recorded ?? ''} recordederror=${j.recordederror ?? ''}`),
      ...disks.map((d) => `disk=${d.mount} fs=${d.fs} total=${d.total} avail=${d.avail}`),
      '',
    ].join('\n'),
  );
}

const job = (overrides) => ({ unit: WATCHED.unit, ...overrides });
const agoHours = (h, now = NOW) => Math.round((now - h * HOUR) / 1000);

test('the program that runs on production only reads', () => {
  const program = probeProgram();
  // The watch holds a root key. Anything that writes, starts or stops belongs
  // in a deploy, not in a watch.
  for (const forbidden of [/\brm\b/, /\bsystemctl (start|stop|restart|enable|disable)\b/, /\bmv\b/, /\btee\b/, /\bdd\b/, /\bchmod\b/]) {
    assert.doesNotMatch(program, forbidden, `the probe may not contain ${forbidden}`);
  }
  // Every redirection must go to /dev/null: a probe that writes a file on
  // production is no longer a probe.
  for (const [, target] of program.matchAll(/\d?>\s*(\S+)/g)) {
    assert.equal(target, '/dev/null', `the probe redirects output to ${target}`);
  }
  assert.match(program, /systemctl show/);
  assert.match(program, /df -P/);
});

test('the probe runs on a real system and parses', () => {
  // This machine has no production units, which is exactly the shape worth
  // running: it proves the program survives a unit that is not there.
  const out = execFileSync('bash', ['-c', probeProgram()], { encoding: 'utf8' });
  const parsed = parseProbe(out);
  assert.ok(Number.isFinite(parsed.now), 'the probe did not report production time');
  assert.equal(parsed.jobs.size, WATCHED_JOBS.length);
  assert.ok(parsed.disks.length >= 1, 'no filesystem was reported');
  for (const disk of parsed.disks) {
    assert.ok(Number(disk.total) > 0 && Number(disk.avail) >= 0, `unparseable df line: ${JSON.stringify(disk)}`);
  }
});

test('a unit that is not there is an alarm, however healthy systemd calls it', () => {
  // systemd reports Result=success for a unit that has never run, and for one
  // that does not exist at all. Reading that as health is the whole trap.
  const missing = assessJobs(probe({ jobs: [job({ load: 'not-found', enabled: '', result: 'success' })] }));
  assert.equal(missing.length, 1);
  assert.equal(missing[0].critical, true);
  assert.match(missing[0].text, new RegExp(`таймера ${WATCHED.unit}\\.timer на проде нет`));

  const off = assessJobs(probe({ jobs: [job({ enabled: 'disabled', result: 'success' })] }));
  assert.equal(off[0].critical, true);
  assert.match(off[0].text, /не включён \(disabled\) — расписания нет/);

  const never = assessJobs(probe({ jobs: [job({ result: 'success', finished: '' })] }));
  assert.equal(never[0].critical, true);
  assert.match(never[0].text, /ни разу не отработал/);
});

// The real probe program over a stubbed systemd and pgBackRest: what production
// answers after a restart is the shape under test, and neither exists here.
function probeOnHost({ systemdFinished = '', repository = null, repositoryFails = false }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'host-watch-'));
  const asked = path.join(dir, 'repository-asked');
  const stub = (name, body) => {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/bash\n${body}\n`);
    chmodSync(file, 0o755);
  };
  stub('systemctl', `case "$*" in
  *ExecMainExitTimestamp*) printf '%s\\n' '${systemdFinished}' ;;
  *LoadState*) echo loaded ;;
  *UnitFileState*) echo enabled ;;
  *Result*) echo success ;;
esac`);
  // Every argument is checked: a probe that asked for anything but `info`
  // would be running something on production's backup repository.
  // The read of the WhatsApp keys goes through the same sudo and is not the repository: no database here.
  stub('sudo', `case "$*" in "-n -u postgres psql "*) exit 1 ;; esac
: > ${asked}
[ "$*" = "-n -u postgres pgbackrest --log-level-console=info --output=json info" ] || exit 9
${repositoryFails ? 'exit 1' : `cat <<'JSON'\n${JSON.stringify(repository)}\nJSON`}`);
  try {
    const out = execFileSync('bash', ['-c', probeProgram()], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
    });
    return { probe: parseProbe(out), repositoryAsked: existsSync(asked) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const backupRow = (type, stopSeconds, error = false) => ({ type, timestamp: { start: stopSeconds - 600, stop: stopSeconds }, error });
const hoursBeforeNow = (h) => Math.round((Date.now() - h * HOUR) / 1000);

test('a restart of the server is not a backup that never ran', () => {
  const { probe: after, repositoryAsked } = probeOnHost({
    repository: [{ name: 'leaddrive', backup: [backupRow('full', hoursBeforeNow(60)), backupRow('diff', hoursBeforeNow(17))] }],
  });
  assert.equal(repositoryAsked, true);
  assert.deepEqual(assessJobs(after), []);
});

test('after a restart a backup that really stopped still alarms, by the same thresholds', () => {
  const at = (h) => assessJobs(probeOnHost({ repository: [{ name: 'leaddrive', backup: [backupRow('diff', hoursBeforeNow(h))] }] }).probe);
  assert.equal(at(31)[0].critical, false);
  assert.match(at(31)[0].text, /не делался 31 ч/);
  assert.equal(at(51)[0].critical, true);
});

test('after a restart the newest backup decides, and one written with errors is an alarm', () => {
  const problems = assessJobs(probeOnHost({
    repository: [{ name: 'leaddrive', backup: [backupRow('diff', hoursBeforeNow(5), true), backupRow('full', hoursBeforeNow(29))] }],
  }).probe);
  assert.equal(problems[0].critical, true);
  assert.match(problems[0].text, /записан с ошибками \(5 ч назад\)/);
});

test('with no answer from systemd or the repository it stays an alarm', () => {
  for (const host of [
    { repositoryFails: true },
    { repository: [] },
    { repository: [{ name: 'leaddrive', backup: [] }] },
  ]) {
    const problems = assessJobs(probeOnHost(host).probe);
    assert.equal(problems[0]?.critical, true, JSON.stringify(host));
    assert.match(problems[0].text, /ни разу не отработал/);
  }
});

test('while systemd remembers the run, the repository is not asked', () => {
  const { probe: running, repositoryAsked } = probeOnHost({
    systemdFinished: new Date(Date.now() - 2 * HOUR).toUTCString(),
    repository: [{ name: 'leaddrive', backup: [backupRow('diff', hoursBeforeNow(200))] }],
  });
  assert.equal(repositoryAsked, false, 'object storage would be read every five minutes');
  assert.deepEqual(assessJobs(running), []);
});

test('a failed last run is named by its result', () => {
  const failed = assessJobs(probe({ jobs: [job({ result: 'exit-code', finished: agoHours(3) })] }));
  assert.equal(failed[0].critical, true);
  assert.match(failed[0].text, /завершился как exit-code \(3 ч назад\)/);
});

test('one missed night warns, two are an alarm, and a fresh backup is silent', () => {
  const at = (h) => assessJobs(probe({ jobs: [job({ finished: agoHours(h) })] }));
  assert.deepEqual(at(10), []);
  assert.deepEqual(at(29), []);
  assert.equal(at(31).length, 1);
  assert.equal(at(31)[0].critical, false, 'the first missed night is a warning');
  assert.equal(at(51)[0].critical, true, 'the second missed night is an alarm');
});

test('the backup the owner relies on is watched by what it leaves on disk', () => {
  // Its scheduler is a host script, not one of our units, so the files are the
  // only honest evidence that last night happened.
  const files = (hours) => probe({
    dir: 'present',
    newest: `${agoHours(hours)}|leaddrive-20261102.dump.age`,
    files: [
      { key: 'dump', found: `${agoHours(hours)}|leaddrive-20261102.dump.age` },
      { key: 'secrets', found: `${agoHours(hours)}|etc-leaddrive-20261102.tgz.age` },
    ],
  });
  assert.deepEqual(assessBackupFiles(files(4)), []);
  assert.deepEqual(assessBackupFiles(files(29)), []);
  const warned = assessBackupFiles(files(31));
  assert.equal(warned.length, 2);
  assert.equal(warned[0].critical, false);
  assert.match(warned[0].text, /leaddrive-20261102\.dump\.age сделан 31 ч назад/);
  assert.equal(assessBackupFiles(files(51))[0].critical, true);

  // Both shapes must be named, so a chain that half-ran is not read as healthy.
  assert.deepEqual(WATCHED_BACKUP_FILES.map((f) => f.key).sort(), ['dump', 'secrets']);
});

test('a shape that matches nothing names what IS there', () => {
  // If the watch is looking for the wrong name, the owner gets something he can
  // act on instead of a frightening "there is no backup".
  const nothing = assessBackupFiles(
    probe({
      dir: 'present',
      newest: `${agoHours(2)}|snapshot-2026-11-02.sql.gpg`,
      files: [{ key: 'dump', found: '' }, { key: 'secrets', found: `${agoHours(2)}|etc-leaddrive-x.tgz.age` }],
    }),
  );
  assert.equal(nothing.length, 1);
  assert.equal(nothing[0].critical, true);
  assert.match(nothing[0].text, /нет ни одного \*\.dump\.age; самый свежий файл там — snapshot-2026-11-02\.sql\.gpg \(2 ч назад\)/);

  const emptyDir = assessBackupFiles(probe({ dir: 'present', files: [{ key: 'dump', found: '' }, { key: 'secrets', found: '' }] }));
  assert.equal(emptyDir.length, 2);
  assert.match(emptyDir[0].text, /и каталог пуст/);
});

test('a missing backup directory is one alarm, not two', () => {
  const gone = assessBackupFiles(probe({ dir: 'missing' }));
  assert.equal(gone.length, 1);
  assert.equal(gone[0].critical, true);
  assert.match(gone[0].text, new RegExp(`каталога бэкапов ${BACKUP_DIR.replace(/\//g, '\\/')} на проде нет`));
});

test('an unanswered probe makes no claim about the backups', () => {
  // A probe that said nothing about the directory must not be read as "no
  // backups": that is how a watch invents an incident out of a network blip.
  assert.deepEqual(assessBackupFiles(probe({})), []);
});

test('the age is measured by production clock, not by this box', () => {
  // A watch that trusts its own clock turns a drifting workstation into a
  // nightly false alarm.
  const productionNow = NOW - 40 * HOUR;
  const parsed = probe({
    now: productionNow,
    jobs: [job({ finished: Math.round((productionNow - 2 * HOUR) / 1000) })],
    dir: 'present',
    files: [
      { key: 'dump', found: `${Math.round((productionNow - 2 * HOUR) / 1000)}|d.dump.age` },
      { key: 'secrets', found: `${Math.round((productionNow - 2 * HOUR) / 1000)}|etc-leaddrive-x.tgz.age` },
    ],
  });
  assert.deepEqual(assessJobs(parsed), [], 'the box clock was used instead of production time');
  assert.deepEqual(assessBackupFiles(parsed), [], 'the box clock was used instead of production time');
});

test('free space is judged per filesystem, by percent and by gibibytes', () => {
  const gib = 1024 * 1024;
  // Several watched paths on one filesystem must speak once, not four times.
  const shared = assessDisks(
    probe({
      disks: [
        { mount: '/', fs: '/dev/sda1', total: 600 * gib, avail: 3 * gib },
        { mount: '/var/lib/leaddrive-v2', fs: '/dev/sda1', total: 600 * gib, avail: 3 * gib },
      ],
    }),
  );
  assert.equal(shared.length, 1, 'one filesystem, one verdict');
  assert.equal(shared[0].critical, true);
  assert.match(shared[0].text, /\/dev\/sda1 \(\/\)/);

  // A big disk with a small absolute remainder: the percentage says fine, the
  // gibibytes do not, and recordings fill the gap in a day.
  const absolute = assessDisks(probe({ disks: [{ mount: '/', fs: '/dev/sda1', total: 20_000 * gib, avail: 2_400 * gib }] }));
  assert.deepEqual(absolute, [], 'two terabytes free is not a problem, whatever the percentage says');
  const tight = assessDisks(probe({ disks: [{ mount: '/', fs: '/dev/sdb1', total: 100 * gib, avail: 7 * gib }] }));
  assert.equal(tight[0].critical, false, 'seven percent of a hundred gibibytes is a warning');
  const empty = assessDisks(probe({ disks: [{ mount: '/', fs: '/dev/sdc1', total: 100 * gib, avail: (DISK_CRIT_GIB - 1) * gib }] }));
  assert.equal(empty[0].critical, true);
  assert.deepEqual(assessDisks(probe({ disks: [{ mount: '/x', fs: 'none', total: 0, avail: 0 }] })), []);
});

test('the offsite copy of client files is silent until it exists', () => {
  // It is not installed on every host, and the open gap is recorded in the
  // runbook. A watch that reds on a decision not yet taken is noise.
  assert.deepEqual(assessUploadsOffsite(probe({})), []);
});

test('an offsite copy that stopped is an alarm', () => {
  const at = (hours, extra = {}) => assessUploadsOffsite(
    probe({ offsite: { offsite_ran_at: agoHours(hours), offsite_status: 'ok', offsite_pending: 0, ...extra } }),
  );
  assert.deepEqual(at(5), []);
  assert.deepEqual(at(29), []);
  assert.equal(at(31)[0].critical, false);
  assert.match(at(31)[0].text, /не делалась 31 ч/);
  assert.equal(at(51)[0].critical, true);

  // The backlog is named in the message, because "no copy for two days" reads
  // differently when four thousand files are still waiting.
  assert.match(at(51, { offsite_pending: 4000 })[0].text, /в очереди 4000 файл/);

  // Its own verdict is forwarded even while the file is fresh.
  const refused = assessUploadsOffsite(probe({ offsite: { offsite_ran_at: agoHours(1), offsite_status: 'crit', offsite_pending: 3, offsite_failures: 3 } }));
  assert.equal(refused[0].critical, true);
  assert.match(refused[0].text, /не отправила ни одного файла \(отказов 3\)/);
  const partial = assessUploadsOffsite(probe({ offsite: { offsite_ran_at: agoHours(1), offsite_status: 'warn', offsite_pending: 1, offsite_failures: 1 } }));
  assert.equal(partial[0].critical, false);

  // A state file without a run time is broken, not healthy.
  const broken = assessUploadsOffsite(probe({ offsite: { offsite_ran_at: '', offsite_status: 'ok' } }));
  assert.equal(broken[0].critical, true);
});

test('a client file lying plain on the disk is a warning of its own', () => {
  // The only check anywhere that looks at the disk: the code-side guard
  // (tenant-file-readers-guard.test.ts) proves the code seals what it writes,
  // and says nothing about what is already lying there.
  const fresh = (extra) => assessUploadsOffsite(
    probe({ offsite: { offsite_ran_at: agoHours(1), offsite_status: 'ok', offsite_pending: 0, ...extra } }),
  );
  assert.deepEqual(fresh({}), [], 'a state file from before this count must stay silent');
  assert.deepEqual(fresh({ offsite_plain_unexpected: 0 }), []);
  const plain = fresh({ offsite_plain_unexpected: 9 });
  assert.equal(plain.length, 1);
  assert.equal(plain[0].critical, false);
  assert.match(plain[0].text, /9 незашифрованных файл/);

  // It is not the copy's verdict, so both can be said at once.
  const both = assessUploadsOffsite(
    probe({ offsite: { offsite_ran_at: agoHours(60), offsite_status: 'ok', offsite_plain_unexpected: 2 } }),
  );
  assert.deepEqual(both.map((p) => [p.key, p.critical]), [['offsite', true], ['uploads-plain', false]]);
});

test('the probe reads the offsite state only if it is there', () => {
  const program = probeProgram();
  assert.match(program, /if \[ -f \/var\/lib\/leaddrive-uploads-offsite\/state \]; then cat/);
});

test('the page verdict says whether the application is alive', () => {
  assert.deepEqual(assessPage({ ok: true, ms: 900 }), []);
  const slow = assessPage({ ok: true, ms: 7_000 });
  assert.equal(slow[0].critical, false);
  assert.match(slow[0].text, /открылась за 7\.0 с/);

  const down = assessPage({ ok: false, reason: 'код 502', pingOk: false, ms: 300 });
  assert.equal(down[0].critical, true);
  assert.match(down[0].text, /прод не отвечает снаружи: код 502/);

  // The useful alarm: the box answers, the page does not. That is a different
  // call at three in the morning than "production is gone".
  const partial = assessPage({ ok: false, reason: 'код 500', pingOk: true, ms: 300 });
  assert.match(partial[0].text, /приложение живо, страница — нет/);
});

async function serve(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((resolve) => server.close(resolve)) };
}

test('the page check follows the redirect a person follows, and reads the markup', async () => {
  const app = await serve((request, response) => {
    if (request.url === '/') {
      response.writeHead(307, { location: '/login' });
      response.end();
      return;
    }
    if (request.url === '/login') {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<!DOCTYPE html><html><head><link rel="stylesheet" href="/_next/static/css/x.css"/></head><body>LeadDrive</body></html>');
      return;
    }
    response.writeHead(404);
    response.end();
  });
  try {
    const ok = await checkPage(app.base, 5_000);
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.ok(ok.ms >= 0);
  } finally {
    await app.close();
  }
});

test('a 200 that is not the application is not a healthy page', async () => {
  // This is what a cache or an edge error page looks like: the status is fine
  // and nothing of the app is in the body. A watch that only reads the status
  // calls that green.
  const edge = await serve((request, response) => {
    if (request.url === '/') {
      response.writeHead(307, { location: '/login' });
      response.end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<html><body>Error 1102</body></html>');
  });
  try {
    const verdict = await checkPage(edge.base, 5_000);
    assert.equal(verdict.ok, false);
    assert.match(verdict.reason, /не похож на страницу приложения/);
  } finally {
    await edge.close();
  }
});

test('a redirect that leads somewhere else is not a healthy page', async () => {
  const elsewhere = await serve((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<html>/_next/static/ но это не /login</html>');
  });
  try {
    const verdict = await checkPage(elsewhere.base, 5_000);
    assert.equal(verdict.ok, false);
    assert.match(verdict.reason, /увело не на \/login/);
  } finally {
    await elsewhere.close();
  }
});

test('nothing speaks on the first pass, and the recovery is announced once', () => {
  const problems = assessPage({ ok: false, reason: 'код 502', pingOk: false, ms: 10 });
  const needsTwoRuns = () => true;
  const first = decide(problems, {}, NOW, { needsTwoRuns });
  assert.deepEqual(first.sends, [], 'a single bad pass must not page anybody');
  assert.equal(first.held[0].detail, 'прогон 1 из 2');

  const second = decide(problems, { incidents: first.incidents }, NOW + 5 * 60_000, { needsTwoRuns });
  assert.equal(second.sends.length, 1);
  assert.equal(second.sends[0].critical, true);

  const third = decide(problems, { incidents: second.incidents }, NOW + 10 * 60_000, { needsTwoRuns });
  assert.deepEqual(third.sends, [], 'an alarm repeats hourly, not every pass');
  // The reminder is an hour after the message went out, not after the pass
  // that found the problem.
  const hourLater = decide(problems, { incidents: second.incidents }, NOW + 70 * 60_000, { needsTwoRuns });
  assert.equal(hourLater.sends[0].repeat, true);

  const healthy = decide([], { incidents: second.incidents }, NOW + 15 * 60_000, { needsTwoRuns });
  assert.equal(healthy.recovered, true);
  const after = decide([], { incidents: healthy.incidents }, NOW + 20 * 60_000, { needsTwoRuns });
  assert.equal(after.recovered, false, 'recovery is announced once, not for ever');
});

test('a warning is said once and not repeated until it becomes an alarm', () => {
  const warning = [{ key: 'disk:/dev/sda1', critical: false, text: 'место' }];
  const needsTwoRuns = () => true;
  const ripe = decide(warning, { incidents: { 'disk:/dev/sda1': { streak: 1, reported: false, lastSent: 0, critical: false } } }, NOW, { needsTwoRuns });
  assert.equal(ripe.sends.length, 1);
  const again = decide(warning, { incidents: ripe.incidents }, NOW + 2 * HOUR, { needsTwoRuns });
  assert.deepEqual(again.sends, []);
  assert.equal(again.held[0].reason, 'said-once');
});

test('the uncommissioned chain is deliberately not watched, and says why', () => {
  // Measured on production 2026-11-02: leaddrive-postgres-backup and
  // leaddrive-secrets-snapshot are `disabled`, leaddrive-runtime-files-snapshot
  // is not installed, and log shipping cannot work until the runbook's log
  // evidence is finished. That is the documented state of a host whose recovery
  // gate runs in plain mode. A watch that reds on a chosen gap reds for ever,
  // and then nobody reads it at all.
  for (const unit of ['leaddrive-postgres-backup', 'leaddrive-secrets-snapshot', 'leaddrive-runtime-files-snapshot', 'leaddrive-log-ship']) {
    assert.ok(!WATCHED_JOBS.some((j) => j.unit === unit), `${unit} is not active on production and must not be watched yet`);
  }
  // What IS watched must be a unit the deploy keeps alive.
  assert.deepEqual(WATCHED_JOBS.map((j) => j.unit), ['leaddrive-wal-backup']);
  const source = readFileSync('scripts/backup/host-health-watch.mjs', 'utf8');
  assert.match(source, /commissioning chain .* are deliberately NOT here/s);
  assert.match(source, /Put each one back\s+(\/\/\s+)?the day its activation is finished/i);
});

test('every watched path is absolute and production-owned', () => {
  for (const mount of WATCHED_MOUNTS) assert.match(mount, /^\//);
  assert.ok(WATCHED_MOUNTS.includes('/'), 'the root filesystem must be watched');
});

test('both installers ship the shared delivery module they import', () => {
  // The watches import ./watch-delivery.mjs from their installed copy. An
  // installer that forgets it installs a watch that crashes on every pass.
  for (const installer of ['scripts/backup/install-host-watch.sh', 'scripts/backup/install-wal-watch.sh']) {
    const source = readFileSync(installer, 'utf8');
    assert.match(source, /watch-delivery\.mjs" "\$dest\/watch-delivery\.mjs"/, `${installer} does not install the shared module`);
  }
});

test('the watch tells the owner when it breaks itself', () => {
  const unit = readFileSync('ops/backup/watch/ld-host-watch.service', 'utf8');
  assert.match(unit, /OnFailure=ld-host-watch-failed\.service/);
  const failed = readFileSync('ops/backup/watch/ld-host-watch-failed.service', 'utf8');
  assert.match(failed, /--notify-failure/);
  const timer = readFileSync('ops/backup/watch/ld-host-watch.timer', 'utf8');
  assert.match(timer, /OnCalendar=\*:0\/5/);
  assert.match(timer, /WantedBy=timers\.target/);
});

test('the installer refuses to pretend: no notifier, no key, no watch', () => {
  const source = readFileSync('scripts/backup/install-host-watch.sh', 'utf8');
  assert.match(source, /no Telegram notifier at/);
  assert.match(source, /no production key at/);
  for (const unit of ['ld-host-watch.service', 'ld-host-watch.timer', 'ld-host-watch-failed.service']) {
    assert.ok(source.includes(unit), `${unit} is never installed`);
  }
});

// 2026-11-13: every deploy copied all client files (8.4 GiB) into its own
// backups and kept five — 42 GiB in a day, found by hand. The free-space alarm
// would have spoken only with 15 GiB left. These two speak a day after it starts
// and name the folder.
const GIB = 1024 ** 3;
const sized = (sizes, { total = 193 * GIB, used = 80 * GIB } = {}) =>
  parseProbe(
    [
      `now=${Math.round(NOW / 1000)}`,
      `disk=/ fs=/dev/sda1 total=${Math.round(total / 1024)} avail=${Math.round((total - used) / 1024)}`,
      ...Object.entries(sizes).map(([dir, bytes]) => `size=${dir} bytes=${bytes}`),
      '',
    ].join('\n'),
  );

test('folder sizes are read only when asked, and only by reading', () => {
  assert.doesNotMatch(probeProgram(), /\bdu\b/, 'the five-minute pass must not walk the disk');
  const withSizes = probeProgram(WATCHED_JOBS, WATCHED_MOUNTS, BACKUP_DIR, WATCHED_BACKUP_FILES, WATCHED_GROWTH_DIRS);
  assert.match(withSizes, /du -sxb/);
  for (const [, target] of withSizes.matchAll(/\d?>\s*(\S+)/g)) assert.equal(target, '/dev/null');
  // Run for real: a folder that exists here is measured, one that does not is skipped.
  const out = execFileSync('bash', ['-c', probeProgram([], [], BACKUP_DIR, [], ['/tmp', '/no/such/folder'])], { encoding: 'utf8' });
  const parsed = parseProbe(out);
  assert.ok(parsed.sizes.get('/tmp') >= 0, 'the existing folder was not measured');
  assert.equal(parsed.sizes.has('/no/such/folder'), false);
  assert.ok(WATCHED_GROWTH_DIRS.includes(DEPLOY_BACKUPS_DIR));
});

test('deploy backups that hold more than a few releases are a warning that names the folder', () => {
  assert.deepEqual(assessDeployBackups(sized({ [DEPLOY_BACKUPS_DIR]: 4 * GIB })), []);
  const heavy = assessDeployBackups(sized({ [DEPLOY_BACKUPS_DIR]: 48 * GIB }));
  assert.equal(heavy.length, 1);
  assert.equal(heavy[0].critical, false);
  assert.match(heavy[0].text, /\/opt\/leaddrive-v2-backups/);
  assert.match(heavy[0].text, /48\.0 ГиБ/);
  // Not measured this pass: no claim either way.
  assert.deepEqual(assessDeployBackups(sized({})), []);
  assert.ok(DEPLOY_BACKUPS_WARN_GIB < 42, 'the 2026-11-13 shape must be caught');
});

test('a day of growth beyond the line is named with the folders that grew', () => {
  const at = (h) => NOW - h * HOUR;
  let history = [];
  // The shape of 2026-11-13: client files steady, deploy backups +42 GiB.
  history = recordGrowth(history, sized({ [DEPLOY_BACKUPS_DIR]: 4 * GIB, '/var/lib/leaddrive-v2/uploads': 9 * GIB, '/var/log': 3 * GIB }, { used: 29 * GIB }), at(24));
  history = recordGrowth(history, sized({ [DEPLOY_BACKUPS_DIR]: 20 * GIB, '/var/lib/leaddrive-v2/uploads': 9 * GIB, '/var/log': 3 * GIB }, { used: 45 * GIB }), at(12));
  history = recordGrowth(history, sized({ [DEPLOY_BACKUPS_DIR]: 46 * GIB, '/var/lib/leaddrive-v2/uploads': 9.2 * GIB, '/var/log': 3.1 * GIB }, { used: 71 * GIB }), at(0));
  const [problem] = assessGrowth(history);
  assert.equal(problem.key, 'growth');
  assert.match(problem.text, /за 24 ч занято на диске на 42\.0 ГиБ больше/);
  assert.match(problem.text, /\/opt\/leaddrive-v2-backups \+42\.0 ГиБ/);
  assert.doesNotMatch(problem.text, /uploads|\/var\/log/, 'folders that barely moved are not named');

  // Growth outside the watched folders still speaks, and says where NOT to look.
  const elsewhere = [
    { at: at(24), used: 30 * GIB, sizes: { '/var/log': 3 * GIB } },
    { at: at(0), used: 30 * GIB + (GROWTH_WARN_GIB + 1) * GIB, sizes: { '/var/log': 3 * GIB } },
  ];
  assert.match(assessGrowth(elsewhere)[0].text, /рост в другом месте/);

  // Ordinary growth, and a history younger than a day, are silent.
  assert.deepEqual(assessGrowth([{ at: at(24), used: 30 * GIB, sizes: {} }, { at: at(0), used: 31 * GIB, sizes: {} }]), []);
  assert.deepEqual(assessGrowth([{ at: at(10), used: 30 * GIB, sizes: {} }, { at: at(0), used: 70 * GIB, sizes: {} }]), []);
  assert.deepEqual(assessGrowth([]), []);
});

test('the growth history keeps a day and a bit, and ignores a pass without sizes', () => {
  const at = (h) => NOW - h * HOUR;
  let history = [];
  for (let h = 40; h >= 0; h -= 1) history = recordGrowth(history, sized({ '/var/log': 3 * GIB }), at(h));
  assert.ok(history.length <= 31 && history.length >= 30, `kept ${history.length} hourly readings`);
  assert.equal(history.at(-1).at, NOW);
  const same = recordGrowth(history, parseProbe(`now=${Math.round(NOW / 1000)}\n`), NOW + HOUR);
  assert.equal(same, history, 'a pass that measured no sizes changes nothing');
});

// ── The keys of the WhatsApp numbers ────────────────────────────────────────
// 2026-12-21: the key of the number every sign-in and signing code goes from
// expired, and nothing said so for 28 hours.

const waProbe = (line, now = NOW) => parseProbe([`now=${Math.round(now / 1000)}`, line, ''].join('\n'));

test('the WhatsApp keys are read by one statement that only reads', () => {
  assert.match(WHATSAPP_KEYS_SQL, /^select /);
  assert.doesNotMatch(WHATSAPP_KEYS_SQL, /\b(insert|update|delete|drop|alter|truncate|create|grant|copy)\b|;/i);
  // A `>` in the probe is read as a redirection by the test above, so the statement has none.
  assert.doesNotMatch(WHATSAPP_KEYS_SQL, />/);
  assert.match(probeProgram(), new RegExp(`sudo -n -u postgres psql -d ${WHATSAPP_KEYS_DB} -Atqc "select `));
});

test('the statement reaches psql whole, and its answer is parsed', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'host-watch-wa-'));
  const got = path.join(dir, 'statement');
  const file = path.join(dir, 'sudo');
  // What psql is handed is written down, so the quoting through the remote shell is what is under test.
  writeFileSync(file, `#!/bin/bash
case "$*" in
  "-n -u postgres psql -d ${WHATSAPP_KEYS_DB} -Atqc "*) printf '%s' "\${@: -1}" > ${got}; echo 'wakeys=read checked=1797957780 dead=2 platformdead=1' ;;
  *) exit 9 ;;
esac
`);
  chmodSync(file, 0o755);
  try {
    const out = execFileSync('bash', ['-c', probeProgram()], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    assert.equal(readFileSync(got, 'utf8'), WHATSAPP_KEYS_SQL);
    assert.deepEqual(
      { checked: parseProbe(out).waKeys.checked, dead: parseProbe(out).waKeys.dead, platformdead: parseProbe(out).waKeys.platformdead },
      { checked: '1797957780', dead: '2', platformdead: '1' },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a host with no such database says nothing about the keys', () => {
  // This machine: sudo or postgres is missing, or the database is. The line is simply not there.
  assert.deepEqual(assessWhatsAppKeys(parseProbe(`now=${Math.round(NOW / 1000)}\n`)), []);
});

test('before the hourly check has run once, nothing is said', () => {
  assert.deepEqual(assessWhatsAppKeys(waProbe('wakeys=read checked= dead=0 platformdead=0')), []);
});

test('keys that work and were looked at within the hour are silence', () => {
  assert.deepEqual(assessWhatsAppKeys(waProbe(`wakeys=read checked=${agoHours(1)} dead=0 platformdead=0`)), []);
});

test('the dead key of the number LeadDrive writes from is an alarm that says what stopped and what to do', () => {
  const problems = assessWhatsAppKeys(waProbe(`wakeys=read checked=${agoHours(0)} dead=1 platformdead=1`));
  assert.equal(problems.length, 1);
  assert.equal(problems[0].critical, true);
  assert.match(problems[0].text, /коды входа и подписи не уходят ни одному клиенту/);
  assert.match(problems[0].text, /Настройки → Каналы/);
});

test("a client's dead key is a warning of its own, counted apart from the platform's", () => {
  const both = assessWhatsAppKeys(waProbe(`wakeys=read checked=${agoHours(0)} dead=3 platformdead=1`));
  assert.deepEqual(both.map((p) => [p.key, p.critical]), [['wa-key-platform', true], ['wa-key', false]]);
  assert.match(both[1].text, /у 2 номер/);
  const client = assessWhatsAppKeys(waProbe(`wakeys=read checked=${agoHours(0)} dead=1 platformdead=0`));
  assert.deepEqual(client.map((p) => [p.key, p.critical]), [['wa-key', false]]);
});

test('a check that stopped hearing from Meta is said, by production clock', () => {
  const fresh = assessWhatsAppKeys(waProbe(`wakeys=read checked=${agoHours(WHATSAPP_KEYS_STALE_HOURS - 1)} dead=0 platformdead=0`));
  assert.deepEqual(fresh, []);
  const stale = assessWhatsAppKeys(waProbe(`wakeys=read checked=${agoHours(WHATSAPP_KEYS_STALE_HOURS + 2)} dead=0 platformdead=0`));
  assert.equal(stale.length, 1);
  assert.equal(stale[0].critical, false);
  assert.match(stale[0].text, new RegExp(`${WHATSAPP_KEYS_STALE_HOURS + 2} ч`));
});

// ---- Ports and files that must stay shut (open-doors.mjs) ----

const NOTHING_OPEN = { answering: new Set(), addresses: { open: [], answered: 3, asked: 3 }, pastCloudflare: false };
const PROD_LISTENERS = [
  '0.0.0.0:22 sshd', '[::]:22 sshd', '0.0.0.0:80 nginx', '0.0.0.0:443 nginx', '0.0.0.0:5061 asterisk',
  '127.0.0.1:3001 next-server', '127.0.0.1:5432 postgres', '[::1]:6379 redis-server', '127.0.0.53%lo:53 systemd-resolve',
];
const listening = (lines, firewall = 'on') => parseProbe([
  ...lines.map((line) => `listen=${line.split(' ')[0]} by=${line.split(' ')[1] ?? ''}`), `firewall=${firewall}`,
].join('\n'));

test('production as it stands is silence: four public ports, the rest on loopback', () => {
  assert.deepEqual(assessDoors(listening(PROD_LISTENERS), NOTHING_OPEN), []);
});

test('a port open to the internet is an alarm that names it', () => {
  const [problem, ...rest] = assessDoors(listening([...PROD_LISTENERS, '0.0.0.0:5432 postgres']), { ...NOTHING_OPEN, answering: new Set([5432]) });
  assert.deepEqual(rest, []);
  assert.equal(problem.critical, true);
  assert.match(problem.text, /порт 5432 \(база данных, postgres\) открыт для всего интернета/);
});

test('a port nobody listed is found because the server says what it listens on', () => {
  const probe = listening([...PROD_LISTENERS, '*:7654 node']);
  assert.deepEqual([...unexpectedListeners(probe)], [[7654, 'node']]);
  const [held] = assessDoors(probe, NOTHING_OPEN);
  assert.equal(held.critical, false, 'the firewall still holds it: a warning');
  assert.match(held.text, /порт 7654 \(node\).*только фаервол/);
  const [blind] = assessDoors(probe, { ...NOTHING_OPEN, answering: null });
  assert.match(blind.text, /снаружи не удалось/);
});

test('a port that answers is an alarm even when production is silent over ssh', () => {
  const [problem] = assessDoors(null, { ...NOTHING_OPEN, answering: new Set([6379]) });
  assert.equal(problem.critical, true);
  assert.match(problem.text, /6379 \(Redis\)/);
});

test('loopback and private addresses are not public, every address is', () => {
  for (const shut of ['127.0.0.1:5432', '[::1]:5432', '127.0.0.54:53', '10.88.0.26:5432', '172.17.0.1:80', '192.168.1.2:80', '[fe80::1%eth0]:80', '[::ffff:127.0.0.1]:80']) {
    assert.equal(publicPort(shut), null, shut);
  }
  for (const open of ['0.0.0.0:5432', '*:5432', '[::]:5432', '13.140.132.245:5432', '172.32.0.1:5432', '[2a02::1]:5432']) {
    assert.equal(publicPort(open), 5432, open);
  }
});

test('a firewall that is off is an alarm, and one that cannot be read is said', () => {
  assert.equal(assessDoors(listening(PROD_LISTENERS, 'off'), NOTHING_OPEN)[0].critical, true);
  assert.equal(assessDoors(listening(PROD_LISTENERS, 'unknown'), NOTHING_OPEN)[0].critical, false);
  assert.match(assessDoors(listening([]), NOTHING_OPEN)[0].text, /не сказал, какие порты/);
});

test('the program sees a listener of a real system, and only one that is public', async () => {
  const open = createServer(() => {}), shut = createServer(() => {});
  await new Promise((resolve) => open.listen(0, '0.0.0.0', resolve));
  await new Promise((resolve) => shut.listen(0, '127.0.0.1', resolve));
  try {
    const probe = parseProbe(execFileSync('bash', ['-c', DOORS_PROGRAM.join('\n')], { encoding: 'utf8' }));
    const seen = unexpectedListeners(probe);
    assert.ok(seen.has(open.address().port), 'the public listener is seen');
    assert.match(seen.get(open.address().port), /node|MainThread/);
    assert.ok(probe.listeners.some(({ listen }) => listen === `127.0.0.1:${shut.address().port}`));
    assert.ok(!seen.has(shut.address().port), 'the loopback one is not');
    assert.ok(['on', 'off', 'unknown'].includes(probe.firewall));
  } finally {
    open.close();
    shut.close();
  }
});

test('knocking tells an open port from a shut one, and claims nothing when it is blind', async () => {
  const open = createServer(() => {}), gone = createServer(() => {});
  await new Promise((resolve) => open.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => gone.listen(0, '127.0.0.1', resolve));
  const port = open.address().port, shut = gone.address().port;
  await new Promise((resolve) => gone.close(resolve));
  try {
    assert.deepEqual(await knockPorts('127.0.0.1', [port, shut], { control: port, timeoutMs: 1_000 }), new Set([port]));
    assert.equal(await knockPorts('127.0.0.1', [port], { control: shut, timeoutMs: 1_000 }), null);
  } finally {
    open.close();
  }
});

test('a closed file is judged by what comes back, and its contents are never told', async () => {
  let sent = 0;
  const answers = {
    '/.env': [200, 'text/plain', 'NEXTAUTH_SECRET=do-not-print-me\n'],
    '/page': [200, 'text/plain', '\n<!DOCTYPE html><html><body>Not found</body></html>'],
    '/refused': [403, 'text/plain', 'NEXTAUTH_SECRET=x'],
    '/empty': [200, 'text/plain', ''],
    '/list/': [200, 'text/html', '<html>\n<head><title>Index of /list/</title></head></html>'],
    '/api': [200, 'application/json', '{"success":true,"data":[]}'],
  };
  const site = await serve((request, response) => {
    if (request.url === '/signin') { response.writeHead(307, { location: '/page' }); response.end(); return; }
    if (request.url === '/dump.sql') {
      response.writeHead(200);
      const more = () => { while (!response.destroyed && sent < 500_000_000 && response.write('-- dump\n'.repeat(8_192))) sent += 65_536; };
      response.on('drain', more);
      more();
      return;
    }
    const [status, type, body] = answers[request.url];
    response.writeHead(status, { 'content-type': type });
    response.end(body);
  });
  try {
    const urls = ['/.env', '/page', '/refused', '/empty', '/list/', '/api', '/signin', '/dump.sql'].map((address) => site.base + address);
    const addresses = await openAddresses([...urls, 'http://127.0.0.1:1/.env'], { timeoutMs: 3_000 });
    assert.deepEqual(addresses.open, ['/.env', '/list/', '/api', '/dump.sql'].map((address) => site.base + address));
    assert.equal(addresses.answered, 8, 'an address that does not answer is not counted as looked at');
    assert.ok(sent < 50_000_000, 'only the beginning of a dump is read');
    const [problem] = assessDoors(null, { ...NOTHING_OPEN, addresses });
    assert.equal(problem.critical, true);
    assert.match(problem.text, /\.env/);
    assert.doesNotMatch(problem.text, /do-not-print-me/);
  } finally {
    await site.close();
  }
});

test('the site answering by the address of the server is a warning', () => {
  const [problem] = assessDoors(listening(PROD_LISTENERS), { ...NOTHING_OPEN, pastCloudflare: true });
  assert.equal(problem.critical, false);
  assert.match(problem.text, /мимо Cloudflare/);
});

test('no port is both expected and dangerous, and the installer ships the module', () => {
  for (const port of DANGEROUS_PORTS.keys()) assert.ok(!OPEN_PORTS.has(port), String(port));
  assert.match(readFileSync('scripts/backup/install-host-watch.sh', 'utf8'), /open-doors\.mjs" "\$dest\/open-doors\.mjs"/);
});

test('the web ports answering this box mean the network is open again', () => {
  const [problem, ...rest] = assessDoors(listening(PROD_LISTENERS), { ...NOTHING_OPEN, answering: new Set([80, 443]) });
  assert.deepEqual(rest, []);
  assert.equal(problem.critical, false);
  assert.match(problem.text, /порты сайта \(80, 443\) снова открыты всем/);
});

test('an address Cloudflare has begun to use is an alarm; a list that cannot be read is not', async () => {
  const lists = await serve((request, response) => {
    response.writeHead(request.url === '/down' ? 503 : 200);
    response.end(request.url === '/v4' ? '173.245.48.0/20\n203.0.113.0/24\n' : '2400:cb00::/32\n');
  });
  try {
    const newRanges = await newCloudflareRanges([`${lists.base}/v4`, `${lists.base}/v6`]);
    assert.deepEqual(newRanges, ['203.0.113.0/24']);
    const [problem] = assessDoors(null, { ...NOTHING_OPEN, newRanges });
    assert.equal(problem.critical, true);
    assert.match(problem.text, /203\.0\.113\.0\/24/);
    assert.deepEqual(await newCloudflareRanges([`${lists.base}/down`]), []);
  } finally {
    await lists.close();
  }
  assert.deepEqual(await newCloudflareRanges(['http://127.0.0.1:1/']), []);
});

test('the watch, nginx and the firewall know the same Cloudflare', () => {
  const nginx = [...readFileSync('ops/nginx/leaddrive-cloudflare-edge.conf', 'utf8').matchAll(/^\s+([0-9a-f:.]+\/\d+) 1;$/gm)].map(([, range]) => range);
  assert.ok(nginx.length >= 15);
  assert.deepEqual([...CLOUDFLARE_RANGES].sort(), nginx.sort());
});
