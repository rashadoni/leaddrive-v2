/**
 * The site answers only through Cloudflare (owner, 2026-12-13). The rule itself is rehearsed on a real
 * nginx by scripts/rehearse-cloudflare-edge.sh; here is what that rehearsal cannot see on its own —
 * the list of networks staying one list — and the installer taking a bad change back by itself.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const ROOT = process.cwd()
const INSTALLER = join(ROOT, "scripts/nginx-install-cloudflare-edge.sh")
const EDGE = readFileSync(join(ROOT, "ops/nginx/leaddrive-cloudflare-edge.conf"), "utf8")
const ranges = [...EDGE.matchAll(/^ {4}([0-9a-f.:]+\/\d+) 1;$/gm)].map((match) => match[1])

describe("ops/nginx/leaddrive-cloudflare-edge.conf", () => {
  it("trusts the networks the application trusts, and no others", () => {
    const app = [...readFileSync(join(ROOT, "src/lib/request-ip.ts"), "utf8").matchAll(/^ {2}"([0-9a-f.:]+\/\d+)",$/gm)].map((match) => match[1])
    expect(app.length).toBeGreaterThan(20)
    expect([...ranges].sort()).toEqual([...app].sort())
  })

  it("reads the address of the connection, never the visitor's address a header can replace", () => {
    expect(EDGE).toContain("geo $realip_remote_addr $leaddrive_from_cloudflare {")
    expect(EDGE.replace(/^#.*$/gm, "")).not.toContain("$remote_addr")
  })

  it("lets only the station and the certificate check come directly", () => {
    const rules = [...EDGE.matchAll(/^ {4}"~(.+)" 0;$/gm)].map((match) => new RegExp(match[1]))
    const refused = (request: string) => !rules.some((rule) => rule.test(request))
    for (const path of ["/api/internal/asterisk/call-lifecycle", "/api/internal/voice-agent/line-health?x=1", "/.well-known/acme-challenge/a_B-9"]) {
      expect(refused(`0${path}`), path).toBe(false)
    }
    for (const path of ["/", "/login", "/admin", "/api/v1/admin/tenants", "/api/internal/other", "/api/internal/asterisk/../../../admin",
      "/api/internal/asterisk/..%2f..%2fadmin", "/admin?x=/api/internal/asterisk/x", "http://app.leaddrivecrm.org/login"]) {
      expect(refused(`0${path}`), path).toBe(true)
      expect(refused(`1${path}`), path).toBe(false)
    }
  })
})

describe("scripts/nginx-install-cloudflare-edge.sh", () => {
  let dir: string
  const SITE = "server {\n    include snippets/leaddrive-error-pages.conf;\n    listen 443 ssl;\n}\nserver {\n    include snippets/leaddrive-error-pages.conf;\n    listen 80;\n}\n"
  const at = (name: string) => join(dir, name)
  const program = (name: string, body: string) => { writeFileSync(at(name), `#!/bin/bash\n${body}\n`); chmodSync(at(name), 0o755) }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "cloudflare-edge-"))
    for (const name of ["sites", "conf.d", "snippets"]) mkdirSync(at(name))
    writeFileSync(at("sites/app"), SITE)
    writeFileSync(at("published"), `${ranges.join("\n")}\n`)
    program("nginx", "exit 0")
    program("systemctl", `echo "$*" >> ${at("reloads")}`)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  /** The live site: `edge`, `station`, `direct` are its answers once the guard is in the site file. */
  function install(after: { edge: string; station: string; direct: string }, mode = "--apply") {
    program("curl", `case "$*" in
  *ips-v4*) grep -v : ${at("published")}; exit;;
  *ips-v6*) grep : ${at("published")}; exit;;
esac
guarded=$(grep -c edge-guard ${at("sites/app")})
case "$*" in
  *--resolve*line-health*) [ "$guarded" = 0 ] && printf 200 || printf ${after.station};;
  *--resolve*) [ "$guarded" = 0 ] && printf 200 || printf ${after.direct};;
  *) [ "$guarded" = 0 ] && printf 200 || printf ${after.edge};;
esac`)
    return spawnSync("bash", [INSTALLER, mode], {
      encoding: "utf8",
      env: { ...process.env, NGINX_SITES_DIR: at("sites"), NGINX_CONF_D: at("conf.d"), NGINX_SNIPPETS: at("snippets"), BACKUP_PARENT: dir,
        NGINX_BIN: at("nginx"), SYSTEMCTL_BIN: at("systemctl"), CURL_BIN: at("curl") },
    })
  }
  const site = () => readFileSync(at("sites/app"), "utf8")

  it("guards every server block when people and the phone line still get through", () => {
    const run = install({ edge: "200", station: "200", direct: "403" })
    expect(run.status, run.stdout + run.stderr).toBe(0)
    expect(site().match(/include snippets\/leaddrive-cloudflare-edge-guard\.conf;/g)).toHaveLength(2)
    expect(install({ edge: "200", station: "200", direct: "403" }, "--remove").status).toBe(0)
    expect(site()).toBe(SITE)
  })

  it.each([
    ["visitors are refused, as on 2026-08-29", { edge: "403", station: "200", direct: "403" }],
    ["the phone line is cut off", { edge: "200", station: "403", direct: "403" }],
    ["the origin still answers a stranger", { edge: "200", station: "200", direct: "200" }],
  ])("puts everything back by itself when %s", (_case, after) => {
    const run = install(after)
    expect(run.status).toBe(1)
    expect(site()).toBe(SITE)
    expect(existsSync(at("conf.d/leaddrive-cloudflare-edge.conf"))).toBe(false)
    expect(readFileSync(at("reloads"), "utf8").trim().split("\n")).toEqual(["reload nginx", "reload nginx"])
  })

  it("changes nothing when Cloudflare uses a network this file does not know", () => {
    writeFileSync(at("published"), `${ranges.join("\n")}\n203.0.113.0/24\n`)
    const run = install({ edge: "200", station: "200", direct: "403" })
    expect(run.status).toBe(1)
    expect(run.stdout).toContain("203.0.113.0/24")
    expect(site()).toBe(SITE)
    expect(existsSync(at("reloads"))).toBe(false)
  })

  it("is valid bash, and so is the rehearsal", () => {
    for (const file of [INSTALLER, join(ROOT, "scripts/rehearse-cloudflare-edge.sh")]) execFileSync("bash", ["-n", file])
  })
})
