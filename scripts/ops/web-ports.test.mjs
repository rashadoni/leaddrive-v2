// scripts/ops/web-ports.sh against a stand-in ufw that keeps its rules in the file the real one keeps them in, so that
// what is saved, changed and put back is real. The rule texts are what ufw 0.36.2 of production printed on 2026-12-31.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const SCRIPT = path.resolve('scripts/ops/web-ports.sh');
const RANGES = path.resolve('ops/nginx/leaddrive-cloudflare-edge.conf');
const BEFORE = ["ufw allow 22/tcp comment 'ssh'", "ufw allow 80/tcp comment 'http'", "ufw allow 443/tcp comment 'https'", "ufw allow 5061/tcp comment 'wa-sip'", ''].join('\n');
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const UFW = `#!/bin/bash
f="$RULES_DIR/user.rules"
case "$1 $2" in
  "status ") echo "Status: $(cat "$RULES_DIR/power")";;
  "show added") echo "Added user rules (see 'ufw status' for running firewall):"; cat "$f";;
  "reload ") echo reload >> "$RULES_DIR/log";;
  "delete allow") [ -e "$RULES_DIR/stuck" ] || { grep -v "^ufw allow $3 " "$f" > "$f.new"; mv "$f.new" "$f"; };;
  "allow proto") line="ufw allow from $5 to any port $9 proto tcp comment '\${11}'"; grep -qxF "$line" "$f" || echo "$line" >> "$f";;
  "allow 80/tcp") echo "ufw allow 80/tcp comment '$4'" >> "$f";;
  *) echo "unexpected: $*" >&2; exit 2;;
esac
`;
const SYSTEMCTL = `#!/bin/bash
case "$1" in
  is-active) [ -e "$STATE_DIR/timer" ];;
  stop) rm -f "$STATE_DIR/timer";;
esac
`;
const SYSTEMD_RUN = `#!/bin/bash
[ -e "$RULES_DIR/no-timer" ] || { mkdir -p "$STATE_DIR"; printf '%s\\n' "$@" > "$STATE_DIR/timer"; }
`;

function server({ self = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'web-ports-'));
  roots.push(root);
  for (const dir of ['bin', 'ufw', 'state', 'hooks']) mkdirSync(path.join(root, dir));
  for (const [name, text] of [['ufw', UFW], ['systemctl', SYSTEMCTL], ['systemd-run', SYSTEMD_RUN], ...(self ? [['self', '#!/bin/sh\n']] : [])]) {
    writeFileSync(path.join(root, 'bin', name), text);
    chmodSync(path.join(root, 'bin', name), 0o755);
  }
  writeFileSync(path.join(root, 'ufw/user.rules'), BEFORE);
  writeFileSync(path.join(root, 'ufw/user6.rules'), 'six\n');
  writeFileSync(path.join(root, 'ufw/power'), 'active');
  const env = {
    ...process.env, WEB_PORTS_PATH: `${path.join(root, 'bin')}:/usr/bin:/bin`, RULES_DIR: path.join(root, 'ufw'), STATE_DIR: path.join(root, 'state'),
    HOOKS_DIR: path.join(root, 'hooks'), SELF: path.join(root, 'bin/self'), RANGES_FILE: RANGES,
  };
  return {
    root,
    env,
    run: (...args) => { const r = spawnSync('bash', [SCRIPT, ...args], { env, encoding: 'utf8' }); return { status: r.status, out: r.stdout + r.stderr }; },
    rules: () => readFileSync(path.join(root, 'ufw/user.rules'), 'utf8'),
    has: (file) => existsSync(path.join(root, file)),
    put: (file, text = '') => writeFileSync(path.join(root, file), text),
    read: (file) => readFileSync(path.join(root, file), 'utf8'),
  };
}

test('closing lets in Cloudflare and the station, takes the web from everybody else, and touches nothing more', () => {
  const s = server();
  assert.equal(s.run('check').status, 1);
  const closed = s.run('close');
  assert.equal(closed.status, 0, closed.out);
  const rules = s.rules();
  assert.doesNotMatch(rules, /^ufw allow (80|443)/m);
  assert.match(rules, /^ufw allow 22\/tcp/m);
  assert.match(rules, /^ufw allow 5061\/tcp/m);
  assert.equal(rules.match(/to any port 80,443 proto tcp comment 'web: cloudflare'/g).length, 22);
  assert.match(rules, /from 185\.161\.225\.189 to any port 80,443/);
  // The way back is armed before anything changes, and knows which rules to put back.
  assert.match(s.read('state/timer'), /--on-active=300\n[^]*rollback\n.*state\/\d{8}T\d{6}Z/);
  assert.equal(s.run('close').status, 1, 'a second change waits for the first to be kept');
  assert.equal(s.run('keep').status, 0);
  assert.equal(s.has('state/timer'), false);
  assert.equal(s.run('check').status, 0);
  assert.equal(s.run('keep').status, 1);
});

test('rollback puts the very same rules back', () => {
  const s = server();
  s.run('close');
  const back = s.run('rollback');
  assert.equal(back.status, 0, back.out);
  assert.equal(s.rules(), BEFORE);
  assert.match(s.read('ufw/log'), /reload/);
  assert.equal(server().run('rollback').status, 1, 'nothing saved, nothing overwritten');
});

test('it changes nothing without a way back, without a firewall, or without the list of Cloudflare', () => {
  const noTimer = server(); noTimer.put('ufw/no-timer');
  const noSelf = server({ self: false });
  const off = server(); off.put('ufw/power', 'inactive');
  const noList = server(); noList.put('list', '    10.0.0.0/8 1;\n'); noList.env.RANGES_FILE = path.join(noList.root, 'list');
  for (const s of [noTimer, noSelf, off, noList]) {
    const run = s.run('close');
    assert.equal(run.status, 1);
    assert.match(run.out, /FATAL/);
    assert.equal(s.rules(), BEFORE);
  }
});

test('a rule for everybody that would not go is a failure that puts everything back', () => {
  const s = server(); s.put('ufw/stuck');
  const run = s.run('close');
  assert.equal(run.status, 1);
  assert.equal(s.rules(), BEFORE);
  assert.equal(s.has('state/timer'), false);
});

test('a certificate opens port 80 for its minute, and only that', () => {
  const s = server();
  s.run('close'); s.run('keep');
  const closed = s.rules();
  assert.equal(s.run('certbot-open').status, 0);
  assert.match(s.rules(), /^ufw allow 80\/tcp comment 'web: certbot, for a minute'$/m);
  assert.match(s.read('state/timer'), /web-ports-certbot\n--on-active=900\n[^]*certbot-shut/, 'a renewal cut short is shut by a timer');
  assert.equal(s.run('certbot-shut').status, 0);
  assert.equal(s.rules(), closed);
  assert.deepEqual([readdirSync(path.join(s.root, 'hooks/pre')), readdirSync(path.join(s.root, 'hooks/post'))], [['leaddrive-web-ports.sh'], ['leaddrive-web-ports.sh']]);
  // On a server whose web is open the hooks change nothing.
  const open = server();
  open.run('certbot-open'); open.run('certbot-shut');
  assert.equal(open.rules(), BEFORE);
});
