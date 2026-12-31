// Doors of production that must stay shut, looked at from outside every five minutes by the host watch
// (host-health-watch.mjs). Owner, 2026-12-31: many changes a day go through AI sessions, one of them may open
// a port or put a file where anybody can read it, and he wants to hear of it before a stranger finds it.
//
// The questions:
//   * which ports answer a stranger. A list of the usual suspects is not enough — the port nobody thought of is
//     the one that gets opened — so production is also asked what it listens on, and every listener that is
//     neither loopback nor expected is then knocked on from here. One that listens on every address while the
//     firewall still holds it is a warning: a single firewall rule is all that keeps it shut.
//   * whether a file with secrets or the code is served. The BODY decides, not the status: our sites answer an
//     unknown address with a page of their own, and a page is not a leak. What was found is never printed.
//   * whether the web ports are still shut to everybody but Cloudflare and the phone station (scripts/ops/web-ports.sh),
//     and whether the site answers past Cloudflare (ops/nginx/leaddrive-cloudflare-edge*).
//
// It only knocks: a TCP connection is opened and closed, nothing is sent into it. UDP is not looked at.
import net from 'node:net'
import https from 'node:https'

// What listens on purpose. 80 and 443 are for Cloudflare and the phone station only. A new public service is added here in the pull request that opens it.
export const OPEN_PORTS = new Map([
  [22, 'вход на сервер'],
  [80, 'сайт'],
  [443, 'сайт'],
  [5061, 'звонки WhatsApp и станция'],
])

// Knocked on whatever production says about itself: this half works when ssh does not, and sees a port that
// a container publishes through the firewall's own tables, where no process of the host listens.
export const DANGEROUS_PORTS = new Map([
  [21, 'FTP'], [23, 'Telnet'], [25, 'почта'], [2375, 'управление Docker'], [2376, 'управление Docker'],
  [3000, 'программа напрямую'], [3001, 'программа напрямую'], [3002, 'фоновые задачи'], [3004, 'линия заказов'], [3005, 'линия заказов'],
  [3306, 'база MySQL'], [5038, 'управление Asterisk'], [5055, 'служба в Docker'], [5060, 'телефония без шифрования'], [5432, 'база данных'], [6379, 'Redis'],
  [6432, 'база данных'], [8080, 'служебный порт'], [8088, 'управление Asterisk'], [8095, 'посредник звонков'], [8096, 'посредник звонков'],
  [9200, 'Elasticsearch'], [9229, 'отладка Node.js'], [11211, 'Memcached'], [27017, 'база MongoDB'],
])

/** Expected to listen, and never to answer this box: it is neither Cloudflare nor the phone station. */
export const CLOUDFLARE_ONLY_PORTS = [80, 443]

// The ranges the firewall and nginx let in; the test keeps this list equal to ops/nginx/leaddrive-cloudflare-edge.conf.
export const CLOUDFLARE_RANGES = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
]

const APP = 'https://app.leaddrivecrm.org'
const SECRETS = ['/.env', '/.env.production', '/.env.local', '/.git/config', '/.git/HEAD']
export const CLOSED_ADDRESSES = [
  ...[...SECRETS, '/.npmrc', '/.ssh/id_rsa', '/package.json', '/ecosystem.config.cjs', '/server.js', '/prisma/schema.prisma', '/docker-compose.yml',
    '/backup.sql', '/dump.sql', '/api/v1/users', '/api/v1/contacts'].map((address) => `${APP}${address}`),
  ...['https://admin.leaddrivecrm.org', 'https://leaddrivecrm.org', 'https://staffdrive.app', 'https://leaddrive.app']
    .flatMap((site) => SECRETS.map((address) => `${site}${address}`)),
]

/** What the probe on production adds: every TCP listener with its program, and whether the firewall is on. Only reads. */
export const DOORS_PROGRAM = [
  `ss -H -ltnp 2>/dev/null | sed -nE 's/^[^ ]+ +[^ ]+ +[^ ]+ +([^ ]+) +[^ ]+ *(users:\\(\\("([^" ]+).*)?$/listen=\\1 by=\\3/p' | sort -u`,
  `case "$(ufw status 2>/dev/null | head -1)" in *inactive*) echo firewall=off;; *active*) echo firewall=on;; *) echo firewall=unknown;; esac`,
]

/** The port of a listener a stranger could reach, or null for loopback, link-local and private addresses. */
export function publicPort(listen) {
  const at = listen.lastIndexOf(':')
  const port = Number(listen.slice(at + 1))
  const host = listen.slice(0, at).replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/^::ffff:/i, '')
  if (!Number.isInteger(port) || port < 1) return null
  if (host === '::1' || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host)) return null
  if (/^(fe[89ab]|f[cd])[0-9a-f]*:/i.test(host)) return null
  return port
}

/** Listeners production should not have on a public address: port → program. */
export function unexpectedListeners(probe, allowed = OPEN_PORTS) {
  const found = new Map()
  for (const { listen, by } of probe?.listeners ?? []) {
    const port = publicPort(listen)
    if (port !== null && !allowed.has(port) && !found.get(port)) found.set(port, by ?? '')
  }
  return found
}

function knock(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (open) => { socket.destroy(); resolve(open) }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/**
 * Which of `ports` answer from here. Null when not even `control`, a port that is always open, answers: then this
 * box cannot see production, and «nothing is open» would be a guess.
 */
export async function knockPorts(host, ports, { control = 22, timeoutMs = 3_000 } = {}) {
  const [seen, ...answers] = await Promise.all([control, ...ports].map((port) => knock(host, port, timeoutMs)))
  return seen ? new Set(ports.filter((_, index) => answers[index])) : null
}

/** Is this answer the closed thing itself, and not a page, a refusal or a redirect to the sign-in? */
export function isLeak(status, body) {
  if ((status !== 200 && status !== 206) || !body.trim()) return false
  const page = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html)[\s>]/i.test(body)
  // A folder listing is a page too, and shows everything that lies there.
  return !page || /<title>\s*Index of \//i.test(body)
}

/** Addresses that give away what they must not. Reads the beginning of an answer only: a leaked dump may be huge. */
export async function openAddresses(addresses = CLOSED_ADDRESSES, { timeoutMs = 5_000, atOnce = 8 } = {}) {
  const open = []
  let answered = 0
  const queue = [...addresses]
  await Promise.all(Array.from({ length: Math.min(atOnce, queue.length) }, async () => {
    for (let url = queue.shift(); url; url = queue.shift()) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const response = await fetch(url, { signal: controller.signal, redirect: 'manual', headers: { 'user-agent': 'ld-host-watch' } })
        const reader = response.body?.getReader()
        const decoder = new TextDecoder()
        let body = ''
        while (reader && body.length < 4_096) {
          const { done, value } = await reader.read()
          if (done) break
          body += decoder.decode(value, { stream: true })
        }
        answered += 1
        if (isLeak(response.status, body)) open.push(url)
      } catch {
        // No answer is not an open door; the page has a verdict of its own.
      } finally {
        clearTimeout(timer)
        controller.abort()
      }
    }
  }))
  return { open: addresses.filter((url) => open.includes(url)), answered, asked: addresses.length }
}

/** Does the program itself answer when the server is asked by its address, with no Cloudflare in between? */
export function answersPastCloudflare(host, { port = 443, name = new URL(APP).hostname, timeoutMs = 6_000 } = {}) {
  return new Promise((resolve) => {
    // The certificate is not the question here, only who answers.
    const request = https.request({ host, port, servername: name, path: '/login', headers: { host: name, 'user-agent': 'ld-host-watch' }, rejectUnauthorized: false, timeout: timeoutMs }, (response) => {
      let body = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { if (body.length < 200_000) body += chunk })
      response.on('end', () => resolve(response.statusCode === 200 && body.includes('/_next/static/')))
      response.on('error', () => resolve(false))
    })
    request.on('timeout', () => request.destroy())
    request.on('error', () => resolve(false))
    request.end()
  })
}

/** Ranges Cloudflare has begun to use and we do not let in; empty when its list could not be read. */
export async function newCloudflareRanges(urls = ['https://www.cloudflare.com/ips-v4', 'https://www.cloudflare.com/ips-v6'], known = CLOUDFLARE_RANGES) {
  try {
    const lists = await Promise.all(urls.map(async (url) => {
      const response = await fetch(url, { signal: AbortSignal.timeout(6_000) })
      return response.ok ? (await response.text()).split(/\s+/).filter((line) => /^[0-9a-f:.]+\/\d+$/i.test(line)) : []
    }))
    return lists.flat().filter((range) => !known.includes(range))
  } catch {
    return []
  }
}

/** Everything looked at from this box. `probe` is null when production did not answer over ssh. */
export async function lookAtDoors(host, probe) {
  const ports = [...new Set([...CLOUDFLARE_ONLY_PORTS, ...DANGEROUS_PORTS.keys(), ...unexpectedListeners(probe).keys()])]
  const [answering, addresses, pastCloudflare, newRanges] = await Promise.all([knockPorts(host, ports), openAddresses(), answersPastCloudflare(host), newCloudflareRanges()])
  return { answering, addresses, pastCloudflare, newRanges }
}

const TELL = 'Перешлите это сообщение в сессию Claude'

export function assessDoors(probe, seen) {
  const problems = []
  const inside = unexpectedListeners(probe)
  const ports = [...new Set([...(seen.answering ?? []), ...inside.keys()])].filter((port) => !OPEN_PORTS.has(port)).sort((a, b) => a - b)
  for (const port of ports) {
    const what = [DANGEROUS_PORTS.get(port), inside.get(port)].filter(Boolean).join(', ')
    const name = `порт ${port}${what ? ` (${what})` : ''}`
    if (seen.answering?.has(port)) {
      problems.push({ key: `port:${port}`, critical: true, text: `${name} открыт для всего интернета, а должен быть закрыт. ${TELL}` })
    } else {
      problems.push({ key: `port:${port}`, critical: false, text: `${name} готов отвечать всему интернету, ${seen.answering ? 'держит его только фаервол' : 'а проверить его снаружи не удалось'}. ${TELL}` })
    }
  }
  if (probe && !probe.listeners.length) {
    problems.push({ key: 'ports-unread', critical: false, text: 'сервер не сказал, какие порты он слушает: проверяются только порты из списка' })
  }
  if (probe?.firewall === 'off') {
    problems.push({ key: 'firewall', critical: true, text: `фаервол на сервере выключен. ${TELL}` })
  } else if (probe?.firewall === 'unknown') {
    problems.push({ key: 'firewall', critical: false, text: 'не удалось узнать, включён ли фаервол на сервере' })
  }
  if (seen.addresses.open.length) {
    const { open } = seen.addresses
    problems.push({ key: 'files', critical: true, text: `закрытое читается без входа: ${open.slice(0, 5).join(', ')}${open.length > 5 ? ` и ещё ${open.length - 5}` : ''}. ${TELL}` })
  }
  const web = CLOUDFLARE_ONLY_PORTS.filter((port) => seen.answering?.has(port))
  if (web.length) {
    problems.push({ key: 'web-open', critical: false, text: `порты сайта (${web.join(', ')}) снова открыты всем, а не только Cloudflare и станции. ${TELL}` })
  }
  if (seen.newRanges?.length) {
    problems.push({ key: 'cloudflare-ranges', critical: true, text: `Cloudflare начал работать с новых адресов (${seen.newRanges.slice(0, 3).join(', ')}), а сервер их не пускает: сайт может не открываться у части людей. ${TELL}` })
  }
  if (seen.pastCloudflare) {
    problems.push({ key: 'past-cloudflare', critical: false, text: `сайт отвечает по адресу сервера мимо Cloudflare: его защиту можно обойти. ${TELL}` })
  }
  return problems
}
