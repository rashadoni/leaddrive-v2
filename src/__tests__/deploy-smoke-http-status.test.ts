/**
 * «The asset returned 200000» — a deploy that landed, reported as one that did not.
 *
 * Run 46508918891 (2026-11-30, da2614477) passed every gate and the deploy
 * itself; production answered on the new release. Its last step, the public
 * smoke, went red:
 *
 *   asset /_next/static/css/46b7305fa7e4491d.css -> 200000
 *   ::error::asset … returned 200000 — page HTML references assets the origin does not serve
 *
 * The step read the status as
 *
 *   CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$URL" || echo "000")
 *
 * curl prints the status it saw even when it then fails. The stylesheet
 * answered 200, its body did not finish inside --max-time, curl left with 28 —
 * and the fallback was glued onto the "200" already printed. A transfer that
 * broke was read as an answer about the asset, with no second try (the page
 * had three). A refused connection read "000000" the same way.
 *
 * What must hold, and what this file RUNS rather than reads — the steps are
 * cut out of deploy.yml and executed under the `bash -e` GitHub gives a step:
 *   - a 200 that curl read to the end passes;
 *   - a 200 whose body broke off is a failed attempt, tried again, and named
 *     for what it was — never as «the origin does not serve»;
 *   - an asset that is really missing (404, or 5xx on every attempt) stays red;
 *   - no response at all is said to be no response.
 * The first half stands curl in by its two outputs (status on stdout, exit
 * code); the second runs the real curl against a local server that cuts a
 * response off mid-body, so the stand-in's premise is itself checked.
 *
 * The same glue stood in seven probes of scripts/server-deploy.sh (the
 * health checks that decide a rollback) and three of scripts/client.sh. Those
 * lines are run here too, each as written.
 */
import { spawn, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

const ROOT = process.cwd()
const workflow = readFileSync(join(ROOT, ".github/workflows/deploy.yml"), "utf8")

const PING_STEP = "Post-deploy ping (public DB-path probe)"
const SMOKE_STEP = "Post-deploy feature smoke (login page + hashed assets)"

const CSS = "/_next/static/css/46b7305fa7e4491d.css"
const JS = "/_next/static/chunks/webpack-b36389c6472ddbbd.js"
const LOGIN_HTML =
  `<!DOCTYPE html><html><head><link rel="stylesheet" href="${CSS}" data-precedence="next"/>` +
  `<script src="${JS}" async=""></script></head><body></body></html>`

/** A step's `run: |` block as the runner receives it: cut out of deploy.yml and dedented. */
function stepScript(name: string): string {
  const lines = workflow.split("\n")
  const at = lines.indexOf(`      - name: ${name}`)
  if (at < 0) throw new Error(`deploy.yml no longer has the step «${name}»`)
  const end = lines.findIndex((line, index) => index > at && /^ {0,6}\S/.test(line))
  const runAt = lines.findIndex((line, index) => index > at && line === "        run: |")
  if (runAt < 0 || (end >= 0 && runAt > end)) throw new Error(`the step «${name}» no longer has a run block`)
  const body: string[] = []
  for (const line of lines.slice(runAt + 1)) {
    if (line !== "" && !line.startsWith("          ")) break
    body.push(line.slice(10))
  }
  return body.join("\n")
}

/** The step with the one expression GitHub fills in before bash sees it. */
function runnable(name: string, baseUrl: string): string {
  const script = stepScript(name).replaceAll("${{ secrets.NEXTAUTH_URL }}", baseUrl)
  expect(script, "the step uses an expression this test does not fill in").not.toContain("${{")
  return script
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** What one curl invocation gets. No status: the server never answered. */
interface Answer {
  status?: number
  /** curl's own exit code; 0 when it read the response to the end. */
  exit?: number
  body?: string
}
/** Per path, one answer per attempt; the last one repeats. */
type Plan = Record<string, Answer[]>

const whole = (body = "ok"): Answer => ({ status: 200, body })
/** Answered 200, then the body did not finish inside --max-time. */
const stalled: Answer = { status: 200, exit: 28 }
const refused: Answer = { exit: 7 }
const answered = (status: number): Answer => ({ status, body: "" })

// curl by its two outputs: the status it saw goes to -w whether or not it then
// fails, and the exit code says whether the transfer finished.
const FAKE_CURL = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs"
const [planFile, callsFile, ...args] = process.argv.slice(2)
let out = null, format = "", url = ""
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === "-o") out = args[++i]
  else if (arg === "-w") format = args[++i]
  else if (arg === "--max-time") i++
  else if (!arg.startsWith("-")) url = arg
}
const { pathname, search } = new URL(url)
const calls = readFileSync(callsFile, "utf8").split("\\n").filter(Boolean)
const nth = calls.filter((call) => call.split("?")[0] === pathname).length
appendFileSync(callsFile, pathname + search + "\\n")
const answers = JSON.parse(readFileSync(planFile, "utf8"))[pathname]
if (!answers) { console.error("fake curl: nothing planned for " + pathname); process.exit(99) }
const answer = answers[Math.min(nth, answers.length - 1)]
if (answer.status && out && out !== "/dev/null") writeFileSync(out, answer.body ?? "")
process.stdout.write(format.replaceAll("%{http_code}", answer.status ? String(answer.status) : "000"))
if (answer.exit) console.error("curl: (" + answer.exit + ") the transfer did not finish")
process.exit(answer.exit ?? 0)
`

interface Sandbox {
  env: NodeJS.ProcessEnv
  script: (source: string) => string
  calls: () => string[]
  sleeps: () => string[]
}

/** A runner's temp directory and PATH. `plan` stands curl in; without it the real curl runs. */
function sandbox(plan?: Plan): Sandbox {
  const root = mkdtempSync(join(tmpdir(), "deploy-smoke-"))
  dirs.push(root)
  const bin = join(root, "bin")
  const temp = join(root, "runner-temp")
  mkdirSync(bin)
  mkdirSync(temp)
  const calls = join(root, "calls")
  const sleeps = join(root, "sleeps")
  writeFileSync(calls, "")
  writeFileSync(sleeps, "")
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  // The pauses between attempts are recorded, not waited out.
  stub("sleep", `echo "$1" >> "${sleeps}"`)
  if (plan) {
    writeFileSync(join(root, "plan.json"), JSON.stringify(plan))
    writeFileSync(join(root, "fake-curl.mjs"), FAKE_CURL)
    stub("curl", `exec "${process.execPath}" "${join(root, "fake-curl.mjs")}" "${join(root, "plan.json")}" "${calls}" "$@"`)
  }
  const read = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean)
  return {
    env: {
      // Nothing of this machine's environment but PATH; NODE_ENV only because the type asks for it.
      NODE_ENV: "test",
      PATH: `${bin}:${process.env.PATH ?? "/usr/bin:/bin"}`,
      // No ~/.curlrc and no proxy of the machine the test runs on.
      HOME: root,
      NO_PROXY: "*",
      RUNNER_TEMP: temp,
      GITHUB_SHA: "da2614477c2f3ec37489141c3cbd8410fbaafb54",
    },
    script: (source) => {
      const file = join(root, "step.sh")
      writeFileSync(file, source)
      return file
    },
    calls: () => read(calls),
    sleeps: () => read(sleeps),
  }
}

/** Run a step the way GitHub does: `bash -e <file>`. Not spawnSync — the local server has to answer meanwhile. */
function runStep(file: string, env: NodeJS.ProcessEnv): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", ["-e", file], { env, stdio: ["ignore", "pipe", "pipe"] })
    let out = ""
    child.stdout.on("data", (chunk) => (out += chunk))
    child.stderr.on("data", (chunk) => (out += chunk))
    child.on("error", reject)
    child.on("close", (status) => resolve({ status, out }))
  })
}

async function step(name: string, plan: Plan) {
  const box = sandbox(plan)
  const run = await runStep(box.script(runnable(name, "https://crm.example/")), box.env)
  const calls = box.calls()
  return { ...run, calls, sleeps: box.sleeps(), asked: (path: string) => calls.filter((call) => call.split("?")[0] === path).length }
}

const line = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$`, "m")

describe("the public smoke after a deploy: login page and its hashed assets", () => {
  const smoke = (plan: Plan) => step(SMOKE_STEP, plan)
  const page = { "/login": [whole(LOGIN_HTML)] }

  it("passes when the page and both assets answer 200 and curl reads them to the end", async () => {
    const run = await smoke({ ...page, [CSS]: [whole()], [JS]: [whole()] })
    expect(run.out).toContain("Feature smoke passed: page 200, CSS + JS assets 200")
    expect(run.status).toBe(0)
    // The page is asked past the CDN's cache, once; each asset once; no pauses.
    expect(run.calls).toEqual(["/login?smoke=da2614477c2f", CSS, JS])
    expect(run.sleeps).toEqual([])
  })

  it("the incident: the stylesheet answers 200, its body stalls once — tried again, and the deploy is green", async () => {
    const run = await smoke({ ...page, [CSS]: [stalled, whole()], [JS]: [whole()] })
    expect(run.out).toMatch(line(`attempt 1/3: asset ${CSS} -> HTTP 200, then curl exit 28 before the response finished`))
    expect(run.out).toMatch(line(`attempt 2/3: asset ${CSS} -> HTTP 200`))
    expect(run.out).not.toContain("200000")
    expect(run.out).not.toContain("::error::")
    expect(run.status).toBe(0)
    expect(run.asked(CSS)).toBe(2)
    expect(run.sleeps).toEqual(["10"])
  })

  it("a body that never finishes is red, and is not called a missing asset", async () => {
    const run = await smoke({ ...page, [CSS]: [stalled], [JS]: [whole()] })
    expect(run.status).toBe(1)
    expect(run.out).toContain(
      `::error::asset ${CSS} was not fetched in 3 attempts — last: HTTP 200, then curl exit 28 before the response finished`,
    )
    expect(run.out).not.toContain("does not serve")
    expect(run.out).not.toContain("200000")
    expect(run.out).not.toContain("Feature smoke passed")
    expect(run.asked(CSS)).toBe(3)
    expect(run.sleeps).toEqual(["10", "10"])
  })

  it("an asset the origin does not have stays red: 404 on every attempt", async () => {
    const run = await smoke({ ...page, [CSS]: [answered(404)], [JS]: [whole()] })
    expect(run.status).toBe(1)
    expect(run.out).toMatch(line(`attempt 3/3: asset ${CSS} -> HTTP 404`))
    expect(run.out).toContain(`::error::asset ${CSS} returned 404 — page HTML references assets the origin does not serve`)
    expect(run.out).not.toContain("Feature smoke passed")
    expect(run.asked(CSS)).toBe(3)
    // The first failure ends the step; the script is not asked for.
    expect(run.asked(JS)).toBe(0)
  })

  it("the second asset is held to the same rule as the first", async () => {
    const run = await smoke({ ...page, [CSS]: [whole()], [JS]: [answered(404)] })
    expect(run.status).toBe(1)
    expect(run.out).toContain(`::error::asset ${JS} returned 404 — page HTML references assets the origin does not serve`)
  })

  it("a 5xx that outlasts the attempts is red; one that clears is not", async () => {
    const down = await smoke({ ...page, [CSS]: [answered(503)], [JS]: [whole()] })
    expect(down.status).toBe(1)
    expect(down.out).toContain(`::error::asset ${CSS} returned 503 — page HTML references assets the origin does not serve`)

    const cleared = await smoke({ ...page, [CSS]: [answered(503), answered(503), whole()], [JS]: [whole()] })
    expect(cleared.status).toBe(0)
    expect(cleared.asked(CSS)).toBe(3)
  })

  it("no response at all is said to be no response", async () => {
    const run = await smoke({ ...page, [CSS]: [refused], [JS]: [whole()] })
    expect(run.status).toBe(1)
    expect(run.out).toMatch(line(`attempt 1/3: asset ${CSS} -> no response (curl exit 7)`))
    expect(run.out).toContain(`::error::asset ${CSS} was not fetched in 3 attempts — last: no response (curl exit 7)`)
    expect(run.out).not.toContain("does not serve")
    expect(run.out).not.toContain("000000")
  })

  it("the page itself: a broken transfer is tried again, a page that keeps failing is red", async () => {
    const recovered = await smoke({ "/login": [stalled, whole(LOGIN_HTML)], [CSS]: [whole()], [JS]: [whole()] })
    expect(recovered.out).toMatch(line("attempt 1/3: /login -> HTTP 200, then curl exit 28 before the response finished"))
    expect(recovered.status).toBe(0)

    const down = await smoke({ "/login": [answered(502)], [CSS]: [whole()], [JS]: [whole()] })
    expect(down.status).toBe(1)
    expect(down.out).toContain("::error::/login did not answer 200 after 3 attempts — last: HTTP 502")
    expect(down.asked(CSS)).toBe(0)
  })

  it("a page that names no stylesheet is still red", async () => {
    const run = await smoke({ "/login": [whole("<html><head></head></html>")], [CSS]: [whole()], [JS]: [whole()] })
    expect(run.status).toBe(1)
    expect(run.out).toContain("::error::no CSS asset URL found in login HTML")
  })
})

describe("the public ping after a deploy", () => {
  const ping = (answers: Answer[]) => step(PING_STEP, { "/api/v1/ping": answers })

  it("passes on a 200 read to the end, and shows what the app answered", async () => {
    const run = await ping([whole('{"ok":true}')])
    expect(run.out).toMatch(line("attempt 1/5: /api/v1/ping -> HTTP 200"))
    expect(run.out).toContain('{"ok":true}')
    expect(run.status).toBe(0)
    expect(run.sleeps).toEqual([])
  })

  it("a 200 whose body broke off is one failed attempt, not «200000»", async () => {
    const run = await ping([stalled, whole('{"ok":true}')])
    expect(run.out).toMatch(line("attempt 1/5: /api/v1/ping -> HTTP 200, then curl exit 28 before the response finished"))
    expect(run.out).not.toContain("200000")
    expect(run.status).toBe(0)
    expect(run.asked("/api/v1/ping")).toBe(2)
  })

  it("stays red when the app does not answer 200 in five attempts, and says what it did answer", async () => {
    const missing = await ping([answered(404)])
    expect(missing.status).toBe(1)
    expect(missing.out).toContain("::error::/api/v1/ping did not answer 200 after 5 attempts — last: HTTP 404")
    expect(missing.asked("/api/v1/ping")).toBe(5)
    expect(missing.sleeps).toEqual(["10", "10", "10", "10"])

    const silent = await ping([refused])
    expect(silent.status).toBe(1)
    expect(silent.out).toContain("::error::/api/v1/ping did not answer 200 after 5 attempts — last: no response (curl exit 7)")
    expect(silent.out).not.toContain("000000")
  })
})

describe("the same smoke step with the real curl", () => {
  let server: Server | null = null
  afterEach(async () => {
    server?.closeAllConnections()
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)))
    server = null
  })

  /** A site whose stylesheet answers, attempt by attempt, whole / cut off mid-body / 404. */
  async function site(stylesheet: Array<"whole" | "cut" | "missing">) {
    const seen: string[] = []
    let asked = 0
    server = createServer((req, res) => {
      const { pathname } = new URL(req.url ?? "/", "http://localhost")
      seen.push(pathname)
      if (pathname === "/login") return void res.writeHead(200, { "content-type": "text/html" }).end(LOGIN_HTML)
      if (pathname === JS) return void res.writeHead(200, { "content-type": "text/javascript" }).end("js")
      if (pathname !== CSS) return void res.writeHead(404).end()
      const answer = stylesheet[Math.min(asked++, stylesheet.length - 1)]
      if (answer === "missing") return void res.writeHead(404).end("not found")
      if (answer === "whole") return void res.writeHead(200, { "content-type": "text/css" }).end("body{}")
      // 200, a hundredth of the promised body, and the connection is gone.
      res.writeHead(200, { "content-type": "text/css", "content-length": "100000" })
      res.write("a".repeat(1000))
      setTimeout(() => res.socket?.destroy(), 20)
    })
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve))
    const { port } = server.address() as AddressInfo
    return { url: `http://127.0.0.1:${port}/`, seen }
  }

  async function smoke(baseUrl: string) {
    const box = sandbox()
    const run = await runStep(box.script(runnable(SMOKE_STEP, baseUrl)), box.env)
    return { ...run, sleeps: box.sleeps() }
  }

  it("has a curl to run", () => {
    expect(spawnSync("curl", ["--version"]).status, "the deploy's runner and this test both need curl").toBe(0)
  })

  it("a stylesheet cut off mid-body once: curl says 200 and fails, the step tries again and passes", async () => {
    const { url, seen } = await site(["cut", "whole"])
    const run = await smoke(url)
    // Exit 18 is curl's «transfer closed with outstanding data»: the status was 200 all the same.
    expect(run.out).toMatch(line(`attempt 1/3: asset ${CSS} -> HTTP 200, then curl exit 18 before the response finished`))
    // curl's own words reach the log (-S), with how much had arrived.
    expect(run.out).toContain("curl: (18)")
    expect(run.out).toContain("Feature smoke passed")
    expect(run.status).toBe(0)
    expect(seen).toEqual(["/login", CSS, CSS, JS])
    expect(run.sleeps).toEqual(["10"])
  })

  it("a stylesheet cut off every time is red — as a transfer that broke", async () => {
    const { url, seen } = await site(["cut"])
    const run = await smoke(url)
    expect(run.status).toBe(1)
    expect(run.out).toContain(`::error::asset ${CSS} was not fetched in 3 attempts — last: HTTP 200, then curl exit 18`)
    expect(run.out).not.toContain("does not serve")
    expect(seen.filter((path) => path === CSS)).toHaveLength(3)
  })

  it("a stylesheet that is not there is red — as an asset the origin does not serve", async () => {
    const { url } = await site(["missing"])
    const run = await smoke(url)
    expect(run.status).toBe(1)
    expect(run.out).toContain(`::error::asset ${CSS} returned 404 — page HTML references assets the origin does not serve`)
  })

  it("nothing listening: the page is reported as no response", async () => {
    const { url } = await site(["whole"])
    server!.closeAllConnections()
    await new Promise((resolve) => server!.close(resolve))
    server = null
    const run = await smoke(url)
    expect(run.status).toBe(1)
    expect(run.out).toContain("::error::/login did not answer 200 after 3 attempts — last: no response (curl exit 7)")
  })
})

describe("status probes outside the workflow", () => {
  /** Non-comment lines of a script that ask curl for a status. */
  const probesOf = (file: string) =>
    readFileSync(join(ROOT, file), "utf8")
      .split("\n")
      .filter((text) => text.includes("%{http_code}") && !text.trimStart().startsWith("#"))

  // X=$(curl … -w '%{http_code}' …) || X="${X:-000}+curl-exit-$?"
  const SERVER_PROBE =
    /^\s*(\w+)="?\$\(curl -s -o \/dev\/null -w '%\{http_code\}' --max-time 10 "[^"]+" 2>\/dev\/null\)"? \|\| \1="\$\{\1:-000\}\+curl-exit-\$\?"$/
  const CLIENT_PROBE =
    /^\s*(\w+)=\$\(\$SSH "curl -s -o \/dev\/null -w '%\{http_code\}' [^"]+"(?: 2>\/dev\/null)?\) \|\| \1="\$\{\1:-000\}\+exit-\$\?"$/

  /** Run each probe line as written, under the script's own flags, and read back what it left in its variable. */
  function valuesOf(lines: string[], form: RegExp, flags: string, answer: { status: string; exit: number }): string[] {
    const root = mkdtempSync(join(tmpdir(), "deploy-probe-"))
    dirs.push(root)
    // curl with `-w '%{http_code}'`: the status on stdout, then its exit code.
    writeFileSync(join(root, "curl"), `#!/bin/bash\nprintf '%s' "$FAKE_STATUS"\nexit "$FAKE_EXIT"\n`)
    chmodSync(join(root, "curl"), 0o755)
    const script = [
      flags,
      "HEALTH_URL=http://127.0.0.1:3001",
      "JOBS_HEALTH_URL=http://127.0.0.1:3002",
      "url=http://127.0.0.1:3004",
      "CSS_URL=/_next/static/css/x.css",
      "port=3001",
      // client.sh runs its curl on the client's server; here the «server» is this shell.
      'SSH="bash -c"',
      ...lines.flatMap((text) => [text.trim(), `printf 'VALUE %s\\n' "$${form.exec(text)![1]}"`]),
      "echo DONE",
    ].join("\n")
    const run = spawnSync("bash", ["-c", script], {
      encoding: "utf8",
      env: {
        NODE_ENV: "test",
        PATH: `${root}:${process.env.PATH ?? "/usr/bin:/bin"}`,
        FAKE_STATUS: answer.status,
        FAKE_EXIT: String(answer.exit),
      },
    })
    expect(run.stdout, run.stderr).toContain("DONE")
    return run.stdout.split("\n").filter((text) => text.startsWith("VALUE ")).map((text) => text.slice(6))
  }

  const cases = [
    { name: "200, read to the end", answer: { status: "200", exit: 0 }, server: "200", client: "200" },
    { name: "307, read to the end", answer: { status: "307", exit: 0 }, server: "307", client: "307" },
    { name: "404", answer: { status: "404", exit: 0 }, server: "404", client: "404" },
    { name: "200, then the body stalls", answer: { status: "200", exit: 28 }, server: "200+curl-exit-28", client: "200+exit-28" },
    { name: "no response", answer: { status: "000", exit: 7 }, server: "000+curl-exit-7", client: "000+exit-7" },
    { name: "curl printed nothing", answer: { status: "", exit: 2 }, server: "000+curl-exit-2", client: "000+exit-2" },
  ]

  describe("scripts/server-deploy.sh — the checks that decide a rollback", () => {
    const probes = probesOf("scripts/server-deploy.sh")

    it("writes every probe in the one form that keeps the status and curl's exit apart", () => {
      // The web health loop (page, CSS, DB), the rollback pair, the jobs process, the line's slot.
      expect(probes.length).toBeGreaterThanOrEqual(7)
      for (const probe of probes) expect(probe).toMatch(SERVER_PROBE)
    })

    it.each(cases)("each probe, run as written: $name", ({ answer, server }) => {
      const values = valuesOf(probes, SERVER_PROBE, "set -euo pipefail", answer)
      expect(values).toEqual(probes.map(() => server))
    })

    it("only a finished transfer can equal an expected status", () => {
      // The callers compare with "200", "307" and "404". A broken transfer must never pass for one.
      for (const exit of [7, 18, 28, 56]) {
        for (const status of ["200", "307", "404"]) {
          for (const value of valuesOf(probes, SERVER_PROBE, "set -euo pipefail", { status, exit })) {
            expect(["200", "307", "404"]).not.toContain(value)
          }
        }
      }
    })
  })

  describe("scripts/client.sh — the operator's status view", () => {
    const probes = probesOf("scripts/client.sh")

    it("writes every probe in the one form", () => {
      expect(probes.length).toBeGreaterThanOrEqual(3)
      for (const probe of probes) expect(probe).toMatch(CLIENT_PROBE)
    })

    it.each(cases)("each probe, run as written: $name", ({ answer, client }) => {
      expect(valuesOf(probes, CLIENT_PROBE, "set -e", answer)).toEqual(probes.map(() => client))
    })
  })

  it("no workflow and no script glues a fallback onto the status curl already printed", () => {
    const files = [
      ...readdirSync(join(ROOT, ".github/workflows")).map((name) => join(".github/workflows", name)),
      ...(readdirSync(join(ROOT, "scripts"), { recursive: true }) as string[])
        .filter((name) => name.endsWith(".sh") && !name.includes("node_modules"))
        .map((name) => join("scripts", name)),
    ].filter((file) => existsSync(join(ROOT, file)))
    expect(files.length).toBeGreaterThan(50)
    const glued: string[] = []
    for (const file of files) {
      readFileSync(join(ROOT, file), "utf8").split("\n").forEach((text, index) => {
        if (text.trimStart().startsWith("#")) return
        if (/%\{http_code\}/.test(text) && /\|\|\s*(echo|printf)\b/.test(text)) glued.push(`${file}:${index + 1}`)
      })
    }
    expect(glued).toEqual([])
  })
})
