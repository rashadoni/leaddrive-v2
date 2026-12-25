/**
 * Every deploy restarts the web process, and for a few seconds nobody listens on :3001. app.leaddrivecrm.org
 * has covered those seconds with the phone line's live slot since 2026-10-29; the companies' own addresses
 * (*.leaddrivecrm.org — people's browsers, the Route Field and Time apps) went straight to :3001 and answered
 * 502, thirty deploys a day.
 *
 * The first half runs the installer on copies of production's own site files. The second half gives the same
 * files to a real nginx, stops the "web process" and looks at who answers: GitHub's ubuntu-24.04 runner has
 * nginx 1.24, the build production runs; elsewhere NGINX_TEST_BIN may name one, without it the half is skipped.
 */
import { execFile, spawn, spawnSync, type ChildProcess } from "node:child_process"
import { randomInt } from "node:crypto"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { createServer, request, type Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

const ROOT = process.cwd()
const INSTALLER = join(ROOT, "scripts/nginx-install-station-routes.sh")
const repo = (path: string) => readFileSync(join(ROOT, path), "utf8")
// Production's files of 2026-12-13, with the Cloudflare guard that day's installer put in.
const LIVE_APP = repo("src/__tests__/fixtures/nginx/app.leaddrivecrm.org.conf")
const LIVE_TENANTS = repo("src/__tests__/fixtures/nginx/wildcard.leaddrivecrm.org.conf")

const STREAM_INCLUDE = "    include snippets/leaddrive-web-routes.conf;"
const DIRECT = "        proxy_pass http://127.0.0.1:3001;"
const THROUGH = "        proxy_pass http://leaddrive_web;"
/** What the companies' site must become: two lines, and not one more. */
const COVERED_TENANTS = LIVE_TENANTS
  .replace("    include snippets/leaddrive-deny-cron.conf;\n", `    include snippets/leaddrive-deny-cron.conf;\n${STREAM_INCLUDE}\n`)
  .replace(DIRECT, THROUGH)

const dirs: string[] = []
function etcNginx(sites: { app?: string; tenants?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "nginx-web-fallback-"))
  dirs.push(dir)
  const at = (path: string) => join(dir, path)
  for (const name of ["etc/sites-enabled", "etc/conf.d", "etc/snippets", "bin", "backups"]) mkdirSync(at(name), { recursive: true })
  const app = at("etc/sites-enabled/app.leaddrivecrm.org"), tenants = at("etc/sites-enabled/wildcard.leaddrivecrm.org")
  writeFileSync(app, sites.app ?? LIVE_APP)
  writeFileSync(tenants, sites.tenants ?? LIVE_TENANTS)
  const program = (name: string, body: string) => {
    writeFileSync(at(`bin/${name}`), `#!/bin/bash\n${body}\n`)
    chmodSync(at(`bin/${name}`), 0o755)
  }
  const env = {
    ...process.env,
    NGINX_SITE: app, NGINX_TENANT_SITE: tenants, NGINX_CONF_D: at("etc/conf.d"), NGINX_SNIPPETS: at("etc/snippets"),
    NGINX_BIN: at("bin/nginx"), SYSTEMCTL_BIN: at("bin/systemctl"), CURL_BIN: at("bin/curl"),
    BACKUP_PARENT: at("backups"), DEPLOY_LOCK_FILE: at("deploy.lock"), LINE_ACTIVE_PORT_FILE: at("line-active-port"),
    SETTLE_SECONDS: "0",
  }
  return { dir, at, program, env, app: () => readFileSync(app, "utf8"), tenants: () => readFileSync(tenants, "utf8") }
}
afterAll(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe("scripts/nginx-install-station-routes.sh on production's own site files", () => {
  /** nginx, systemctl and the live site are stand-ins; `after` is what a company's address answers once its file is changed. */
  function host(options: { app?: string; tenants?: string; nginx?: number; after?: string; asks?: string } = {}) {
    const h = etcNginx(options)
    if (options.asks) Object.assign(h.env, { CHECK_URLS: options.asks })
    h.program("nginx", `echo "nginx $*" >> ${h.at("calls")}; exit ${options.nginx ?? 0}`)
    h.program("systemctl", `echo "systemctl $*" >> ${h.at("calls")}`)
    h.program("curl", `case "$*" in *nginx-check.*) grep -q leaddrive_web ${h.at("etc/sites-enabled/wildcard.leaddrivecrm.org")} && { printf '${options.after ?? "200"}'; exit; } ;; esac; printf 200`)
    const run = (...args: string[]) => {
      const done = spawnSync("bash", [INSTALLER, ...args], { env: h.env, encoding: "utf8" })
      return { status: done.status, out: done.stdout + done.stderr }
    }
    const calls = () => (existsSync(h.at("calls")) ? readFileSync(h.at("calls"), "utf8").trim().split("\n") : [])
    /** Every file under etc/ with its text and the moment it was last written. */
    const files = () => Object.fromEntries(readdirSync(h.at("etc"), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name)).sort().map((path) => [path.slice(h.dir.length), `${statSync(path).mtimeMs} ${readFileSync(path, "utf8")}`]))
    return { ...h, run, calls, files }
  }
  /** app.leaddrivecrm.org as it was before 2026-10-29: straight to :3001, the station too. */
  function appBefore() {
    const h = host()
    expect(h.run("--remove").status).toBe(0)
    expect(h.app()).toContain("  location / { proxy_pass http://127.0.0.1:3001; proxy_http_version 1.1;")
    return h.app()
  }

  it("gives both sites the backup process, and changes two lines of the companies' site", () => {
    const h = host({ app: appBefore() })
    const run = h.run("--apply")
    expect(run.status, run.out).toBe(0)
    expect(h.app()).toBe(LIVE_APP)
    expect(COVERED_TENANTS.split("\n")).toHaveLength(LIVE_TENANTS.split("\n").length + 1)
    expect(h.tenants()).toBe(COVERED_TENANTS)
    // Both name the one upstream; only its file knows the slot.
    expect(readFileSync(h.at("etc/conf.d/leaddrive-web-upstream.conf"), "utf8")).toBe(repo("ops/nginx/leaddrive-web-upstream.conf"))
    expect(readFileSync(h.at("etc/snippets/leaddrive-web-routes.conf"), "utf8")).toBe(repo("ops/nginx/leaddrive-web-routes.conf"))
    expect(h.calls()).toEqual(["nginx -t", "systemctl reload nginx"])
  })

  it("changes nothing the second time, not even a file's date", () => {
    const h = host({ app: appBefore() })
    expect(h.run("--apply").status).toBe(0)
    const once = h.files()
    expect(h.run("--apply").status).toBe(0)
    expect(h.files()).toEqual(once)
    expect(h.run().out).not.toContain("in place: no")
  })

  it("--remove puts both sites back; with --tenants-only the station and app.leaddrivecrm.org keep theirs", () => {
    const before = appBefore()
    const h = host({ app: before })
    expect(h.run("--apply").status).toBe(0)
    expect(h.run("--remove", "--tenants-only").status).toBe(0)
    expect(h.tenants()).toBe(LIVE_TENANTS)
    expect(h.app()).toBe(LIVE_APP)
    expect(h.run("--remove").status).toBe(0)
    expect([h.app(), h.tenants()]).toEqual([before, LIVE_TENANTS])
  })

  it.skipIf(spawnSync("flock", ["--version"]).status !== 0)("--remove works when the addresses are down and in the middle of a deploy: that is when it is needed", async () => {
    const h = host({ tenants: COVERED_TENANTS, after: "502", asks: "https://nginx-check.leaddrivecrm.org/login" })
    // The deploy is moving the slot in the shared file right now; --remove must leave that file to it.
    writeFileSync(h.at("etc/conf.d/leaddrive-web-upstream.conf"), "# the deploy's own version\n")
    const deploy = spawn("flock", ["--no-fork", h.at("deploy.lock"), "sleep", "30"])
    while (spawnSync("flock", ["-n", h.at("deploy.lock"), "true"]).status === 0) await new Promise((resolve) => setTimeout(resolve, 20))
    const started = Date.now()
    const run = h.run("--remove", "--tenants-only")
    deploy.kill()
    expect(run.status, run.out).toBe(0)
    expect(Date.now() - started).toBeLessThan(15_000)
    expect(h.tenants()).toBe(LIVE_TENANTS)
    expect(readFileSync(h.at("etc/conf.d/leaddrive-web-upstream.conf"), "utf8")).toBe("# the deploy's own version\n")
    expect(h.calls()).toEqual(["nginx -t", "systemctl reload nginx"])
  })

  it("--remove puts the file back when nginx refuses the result, and nothing is reloaded", () => {
    const h = host({ tenants: COVERED_TENANTS, nginx: 1 })
    expect(h.run("--remove", "--tenants-only").status).toBe(1)
    expect(h.tenants()).toBe(COVERED_TENANTS)
    expect(h.calls()).toEqual(["nginx -t", "nginx -t"])
  })

  it("--tenants-only does not read or write app.leaddrivecrm.org's file", () => {
    const h = host({ app: "server {\n    # somebody's own version\n}\n" })
    expect(h.run("--apply", "--tenants-only").status).toBe(0)
    expect(h.tenants()).toBe(COVERED_TENANTS)
    expect(h.app()).toBe("server {\n    # somebody's own version\n}\n")
  })

  it("shows the two lines and changes nothing without --apply", () => {
    const h = host()
    const before = h.files()
    const run = h.run()
    expect(run.status).toBe(0)
    expect(run.out).toMatch(/app\.leaddrivecrm\.org: backup for the web process in place: yes/)
    expect(run.out).toMatch(/wildcard\.leaddrivecrm\.org: backup for the web process in place: no/)
    expect(run.out.match(/^[<>] .*$/gm)).toEqual([`> ${STREAM_INCLUDE}`, `< ${DIRECT}`, `> ${THROUGH}`])
    expect(h.files()).toEqual(before)
    expect(h.calls()).toEqual([])
  })

  it.each([
    ["nginx -t refuses", { nginx: 1 }, ["nginx -t", "nginx -t"]],
    ["the companies' address answers differently afterwards", { after: "403" }, ["nginx -t", "systemctl reload nginx", "nginx -t", "systemctl reload nginx"]],
    ["the companies' address stops answering", { after: "502", asks: "https://nginx-check.leaddrivecrm.org/login" }, ["nginx -t", "systemctl reload nginx", "nginx -t", "systemctl reload nginx"]],
  ])("puts every file back by itself when %s", (_case, broken, calls) => {
    const h = host(broken)
    const run = h.run("--apply")
    expect(run.status, run.out).toBe(1)
    expect(run.out).toContain("FATAL")
    expect([h.app(), h.tenants()]).toEqual([LIVE_APP, LIVE_TENANTS])
    expect([...readdirSync(h.at("etc/conf.d")), ...readdirSync(h.at("etc/snippets"))]).toEqual([])
    expect(h.calls()).toEqual(calls)
  })

  it.each([
    ["the anchor is gone", LIVE_TENANTS.replaceAll("    include snippets/leaddrive-deny-cron.conf;\n", ""), "no anchor"],
    ["location / goes somewhere else", LIVE_TENANTS.replace(DIRECT, "        proxy_pass http://127.0.0.1:3999;"), "no web proxy line this script knows"],
    ["two locations go to the web process", LIVE_TENANTS.replace(DIRECT, `${DIRECT}\n    }\n    location /x/ {\n${DIRECT}`), "or several"],
    ["the anchor is only in the port-80 block, where it would cover nothing", LIVE_TENANTS.replace("    include snippets/leaddrive-deny-cron.conf;\n", ""), "different server blocks"],
  ])("refuses before touching anything when %s", (_case, tenants, reason) => {
    const h = host({ tenants })
    const before = h.files()
    const run = h.run("--apply")
    expect(run.status).toBe(1)
    expect(run.out).toContain(reason)
    expect(h.files()).toEqual(before)
    expect(h.calls()).toEqual([])
  })

  it("keeps the slot the last deploy made live", () => {
    const h = host()
    writeFileSync(h.at("line-active-port"), "3005\n")
    expect(h.run("--apply", "--tenants-only").status).toBe(0)
    expect(readFileSync(h.at("etc/conf.d/leaddrive-web-upstream.conf"), "utf8")).toMatch(/^ {4}server 127\.0\.0\.1:3005 backup; # line slot$/m)
    expect(readFileSync(h.at("etc/conf.d/leaddrive-station-upstream.conf"), "utf8")).toMatch(/^ {4}server 127\.0\.0\.1:3005 max_fails=1 fail_timeout=5s;$/m)
  })

  it.skipIf(spawnSync("flock", ["--version"]).status !== 0)("waits for a running deploy, which moves that slot and restarts the web process", async () => {
    const h = host()
    const deploy = spawn("flock", [h.at("deploy.lock"), "sleep", "1.5"])
    const over = new Promise((resolve) => deploy.once("exit", resolve))
    while (spawnSync("flock", ["-n", h.at("deploy.lock"), "true"]).status === 0) await new Promise((resolve) => setTimeout(resolve, 20))
    const run = h.run("--apply", "--tenants-only")
    expect(run.status, run.out).toBe(0)
    expect(run.out).toMatch(/a deploy is running; waiting[\s\S]*before:/)
    expect(h.tenants()).toBe(COVERED_TENANTS)
    await over
  })

  it("fits the repository's own copy of the companies' site, so a server set up from it can be covered too", () => {
    const h = host({ tenants: repo("nginx/wildcard.leaddrivecrm.org.conf") })
    const run = h.run("--apply", "--tenants-only")
    expect(run.status, run.out).toBe(0)
    const tls = h.tenants().split(/^server \{$/m)[1]
    expect(tls).toContain(`${STREAM_INCLUDE}\n`)
    expect(tls).toContain(`    location / {\n${THROUGH}\n        client_max_body_size 20m;\n`)
  })

  it("leaves the deploy one shared line to move: Step 7c finds it, and neither site names a slot", () => {
    const h = host()
    writeFileSync(h.at("line-active-port"), "3004\n")
    expect(h.run("--apply").status).toBe(0)
    const sites = [h.app(), h.tenants()]
    expect(pointNginx(h, "3005").status).toBe(0)
    expect(readFileSync(h.at("etc/conf.d/leaddrive-web-upstream.conf"), "utf8").match(/^ {4}server .*$/gm)).toEqual([
      "    server 127.0.0.1:3001 max_fails=1 fail_timeout=3s;", "    server 127.0.0.1:3005 backup; # line slot"])
    expect([h.app(), h.tenants()]).toEqual(sites)
    expect(sites.join("\n")).not.toMatch(/127\.0\.0\.1:300[4-9]/)
  })
})

/** `line_point_nginx` exactly as Step 7c of the deploy runs it. */
function pointNginx(h: ReturnType<typeof etcNginx>, port: string) {
  const step = /^line_point_nginx\(\) \{\n[\s\S]*?\n\}$/m.exec(repo("scripts/server-deploy.sh"))?.[0] ?? ""
  expect(step).toContain("WEB_NGINX_UPSTREAM")
  return spawnSync("bash", ["-c", `log() { echo "$*"; }\n${step}\nline_point_nginx ${port}`], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${h.at("bin")}:${process.env.PATH}`,
      LINE_NGINX_UPSTREAM: h.at("etc/conf.d/leaddrive-station-upstream.conf"), WEB_NGINX_UPSTREAM: h.at("etc/conf.d/leaddrive-web-upstream.conf") },
  })
}

const NGINX = [process.env.NGINX_TEST_BIN, "/usr/sbin/nginx", "/usr/local/sbin/nginx"].find((path) => path && existsSync(path))

describe.skipIf(!NGINX || spawnSync("curl", ["--version"]).status !== 0)("a real nginx with these files, while the web process restarts", () => {
  const APP = "app.leaddrivecrm.org", COMPANY = "nginx-check.leaddrivecrm.org"
  // A loopback address of this run's own, and ports below the range the system hands out: the web process
  // goes down and comes back on the same port while other test files open sockets by the hundred.
  const IP = `127.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`
  const PORT = { front: 20_443, http: 20_080, web: 23_001, slotA: 23_004, slotB: 23_005 }

  /** One of production's Node processes: says who it is, remembers what it was asked. */
  function processStub(name: string, port: number) {
    let server: Server | undefined
    const stub = {
      seen: [] as string[],
      async up() {
        if (server) return
        server = createServer((req, res) => {
          let bytes = 0
          req.on("data", (chunk: Buffer) => { bytes += chunk.length })
          req.on("end", () => { stub.seen.push(`${req.method} ${req.url} ${bytes}`); res.end(name) })
        })
        await new Promise<void>((resolve, reject) => server!.once("error", reject).listen(port, IP, resolve))
      },
      async down() {
        const stopping = server
        server = undefined
        stopping?.closeAllConnections()
        await new Promise((resolve) => (stopping ? stopping.close(resolve) : resolve(undefined)))
      },
    }
    return stub
  }
  const web = processStub("web", PORT.web), slotA = processStub("slot a", PORT.slotA), slotB = processStub("slot b", PORT.slotB)
  const h = etcNginx()
  let nginx: ChildProcess | undefined

  type Ask = { method?: string; body?: string; from?: string; declaredBytes?: number }
  function ask(host: string, path: string, { method = "GET", body, from, declaredBytes }: Ask = {}) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const length = declaredBytes ?? (body === undefined ? undefined : Buffer.byteLength(body))
      const req = request({ host: IP, port: PORT.front, path, method, localAddress: from ?? "127.0.0.1", agent: false,
        headers: { host, ...(length === undefined ? {} : { "content-length": length }) } }, (res) => {
        let text = ""
        res.on("data", (chunk) => { text += chunk })
        res.on("end", () => { req.destroy(); resolve({ status: res.statusCode ?? 0, body: text }) })
      })
      req.on("error", reject)
      if (declaredBytes === undefined) req.end(body)
      else req.flushHeaders()
    })
  }
  /** nginx leaves a refused web process alone for a while, and an old worker may still take a request right after a reload. */
  async function answeredBy(host: string, path: string, body: string) {
    const until = Date.now() + 10_000
    let last = await ask(host, path)
    while (last.body !== body && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 100))
      last = await ask(host, path)
    }
    expect(last).toEqual({ status: 200, body })
  }
  // Never spawnSync here: the installer asks the live addresses, and the answers come from this process.
  const install = (...args: string[]) => new Promise<{ status: number; out: string }>((resolve) => {
    execFile("bash", [INSTALLER, ...args], { env: { ...h.env, SETTLE_SECONDS: "0.5" }, encoding: "utf8" }, (error, stdout, stderr) =>
      resolve({ status: error ? Number(error.code ?? 1) : 0, out: stdout + stderr }))
  })
  /** nginx writes the line after the answer has left, so a quick reader has to wait for it. */
  async function logged(request: string) {
    const until = Date.now() + 5_000
    for (;;) {
      const line = readFileSync(h.at("log/access.log"), "utf8").split("\n").slice(0, -1).findLast((entry) => entry.includes(request) && entry.includes('" 200 '))
      if (line || Date.now() > until) return line ?? ""
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  beforeAll(async () => {
    for (const stub of [web, slotA, slotB]) await stub.up()
    for (const name of ["log", "tmp", "standalone/.next/static", "standalone/public/wallpapers"]) mkdirSync(h.at(name), { recursive: true })
    writeFileSync(h.at("standalone/.next/static/chunk.js"), "from disk")
    writeFileSync(h.at("standalone/public/wallpapers/a.jpg"), "from disk")
    // Production today: everything of ops/nginx is installed, app.leaddrivecrm.org uses it, the companies' site does not.
    for (const name of readdirSync(join(ROOT, "ops/nginx")).filter((entry) => entry.endsWith(".conf"))) {
      cpSync(join(ROOT, "ops/nginx", name), h.at(`etc/${/upstream|log-format|cloudflare-edge\.conf/.test(name) ? "conf.d" : "snippets"}/${name}`))
    }
    writeFileSync(h.at("line-active-port"), "3004\n")
    writeFileSync(h.at("etc/nginx.conf"), `${process.getuid?.() === 0 ? "user root;" : ""}
worker_processes 1;
pid ${h.at("nginx.pid")};
events { worker_connections 256; }
http {
  ${["client_body", "proxy", "fastcgi", "uwsgi", "scgi"].map((kind) => `${kind}_temp_path ${h.at("tmp")}/${kind};`).join(" ")}
  include conf.d/*.conf;
  include sites-enabled/*;
}
`)
    // The files stay production's own, ports included. nginx reads a copy of them with this run's addresses,
    // no TLS, 127.0.0.1 counted as Cloudflare and the web process left alone for 1 s, not 3; the copy is made
    // anew every time nginx reads it.
    h.program("nginx", `set -e
rm -rf ${h.at("run")}; cp -r ${h.at("etc")} ${h.at("run")}
sed -i -E -e 's/127\\.0\\.0\\.1:3001/${IP}:${PORT.web}/' -e 's/127\\.0\\.0\\.1:3004/${IP}:${PORT.slotA}/' -e 's/127\\.0\\.0\\.1:3005/${IP}:${PORT.slotB}/' \\
  -e 's/^( *)listen 443 ssl;/\\1listen ${IP}:${PORT.front};/' -e 's/^( *)listen 80;/\\1listen ${IP}:${PORT.http};/' -e '/^ *(ssl_|include \\/etc\\/letsencrypt)/d' \\
  -e 's#/opt/leaddrive-v2/\\.next/standalone#${h.at("standalone")}#' -e 's#/var/log/nginx#${h.at("log")}#' -e 's#/etc/nginx/errors#${ROOT}/ops/nginx/errors#' \\
  -e 's/ fail_timeout=3s;/ fail_timeout=1s;/' -e 's#^    173\\.245\\.48\\.0/20 1;#&\\n    127.0.0.1/32 1;#' ${h.at("run")}/{sites-enabled,conf.d,snippets}/*
exec ${NGINX} -e ${h.at("log/error.log")} -c ${h.at("run/nginx.conf")} "$@"`)
    h.program("systemctl", `exec ${h.at("bin/nginx")} -s reload`)
    h.program("curl", `args=("$@"); last=$((\${#args[@]} - 1)); args[$last]="\${args[$last]/https:/http:}"
exec "$(PATH="${process.env.PATH}" command -v curl)" --noproxy '*' --connect-to ::${IP}:${PORT.front} "\${args[@]}"`)
    let said = ""
    nginx = spawn(h.at("bin/nginx"), ["-g", "daemon off;"], { stdio: ["ignore", "ignore", "pipe"] })
    nginx.stderr?.on("data", (chunk) => { said += chunk })
    for (let tries = 0; ; tries++) {
      try { await ask(APP, "/login"); break } catch (error) {
        if (tries > 100 || nginx.exitCode !== null) throw new Error(`nginx did not start: ${said || error}`)
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  })
  afterEach(async () => { await web.up() })
  afterAll(async () => {
    nginx?.kill("SIGTERM")
    for (const stub of [web, slotA, slotB]) await stub.down()
  })

  it("today: app.leaddrivecrm.org is answered by the line's slot, a company's address says 502", async () => {
    await answeredBy(COMPANY, "/login", "web")
    await web.down()
    expect(await ask(APP, "/login")).toEqual({ status: 200, body: "slot a" })
    expect((await ask(COMPANY, "/login")).status).toBe(502)
    expect((await ask(COMPANY, "/api/v2/mtm/mobile/location/batch", { method: "POST", body: "{}" })).status).toBe(502)
  })

  it("after the installer the slot answers a company's address too, and gets a phone's POST once and whole", async () => {
    const run = await install("--apply", "--tenants-only")
    expect(run.status, run.out).toBe(0)
    expect(h.tenants()).toBe(COVERED_TENANTS)
    await answeredBy(COMPANY, "/login", "web")
    await web.down()
    slotA.seen = []
    expect(await ask(COMPANY, "/login")).toEqual({ status: 200, body: "slot a" })
    // nginx does not even try the web process for a while (whole seconds: up to two); the next request finds it refused again.
    await new Promise((resolve) => setTimeout(resolve, 2500))
    expect(await ask(COMPANY, "/api/v2/mtm/mobile/location/batch", { method: "POST", body: "x".repeat(300_000) })).toEqual({ status: 200, body: "slot a" })
    expect(slotA.seen).toEqual(["GET /login 0", "POST /api/v2/mtm/mobile/location/batch 300000"])
    // The timed log names both processes: this is how a deploy's seconds are counted afterwards.
    expect(await logged("POST /api/v2/mtm/mobile/location/batch")).toMatch(new RegExp(`"POST /api/v2/mtm/mobile/location/batch HTTP/1\\.1" 200 .* rt=[\\d.]+ urt="[\\d., ]+" ua="${IP}:${PORT.web}, ${IP}:${PORT.slotA}" us="502, 200"$`))
    await web.up()
    await answeredBy(COMPANY, "/login", "web")
  })

  it("keeps who is online with the web process: the event stream never reaches the slot", async () => {
    await answeredBy(COMPANY, "/api/v1/shell/events", "web")
    await web.down()
    slotA.seen = []
    for (const host of [COMPANY, APP]) expect((await ask(host, "/api/v1/shell/events")).status).toBe(502)
    expect(await ask(COMPANY, "/api/v1/shell/events-of-another-kind")).toEqual({ status: 200, body: "slot a" })
    expect(slotA.seen).toEqual(["GET /api/v1/shell/events-of-another-kind 0"])
  })

  it("loses nothing the companies' block had: static files, the body limit, the Cloudflare guard, closed cron", async () => {
    await answeredBy(COMPANY, "/login", "web")
    web.seen = []
    expect(await ask(COMPANY, "/_next/static/chunk.js")).toEqual({ status: 200, body: "from disk" })
    expect(await ask(COMPANY, "/wallpapers/a.jpg")).toEqual({ status: 200, body: "from disk" })
    expect((await ask(COMPANY, "/login", { from: "127.0.0.2" })).status).toBe(403)
    expect((await ask(COMPANY, "/api/cron/mtm-demo-pulse", { method: "POST", body: "" })).status).toBe(404)
    expect((await ask(COMPANY, "/api/v1/upload", { method: "POST", declaredBytes: 21 * 1024 * 1024 })).status).toBe(413)
    expect(web.seen).toEqual([])
    // Above nginx's own 1 MB, below the block's 20 MB.
    expect(await ask(COMPANY, "/api/v1/upload", { method: "POST", body: "x".repeat(3 * 1024 * 1024) })).toEqual({ status: 200, body: "web" })
    expect(web.seen).toEqual([`POST /api/v1/upload ${3 * 1024 * 1024}`])
  })

  it("follows the deploy to the line's new slot on both addresses", async () => {
    expect(pointNginx(h, "3005").status).toBe(0)
    await web.down()
    await answeredBy(COMPANY, "/login", "slot b")
    await answeredBy(APP, "/login", "slot b")
    expect(h.tenants()).toBe(COVERED_TENANTS)
  })

  it("--remove --tenants-only sends the companies' addresses straight to the web process again, and only them", async () => {
    writeFileSync(h.at("line-active-port"), "3005\n")
    await answeredBy(COMPANY, "/login", "web")
    const run = await install("--remove", "--tenants-only")
    expect(run.status, run.out).toBe(0)
    expect(h.tenants()).toBe(LIVE_TENANTS)
    await answeredBy(COMPANY, "/login", "web")
    await web.down()
    expect((await ask(COMPANY, "/login")).status).toBe(502)
    expect(await ask(APP, "/login")).toEqual({ status: 200, body: "slot b" })
  })
})
