/**
 * The release artifact has to reach production over a path that loses packets.
 *
 * The deploy pushes ~195 MB from a GitHub-hosted runner in North America to
 * production in Europe over ONE ssh connection (on purpose — «Setup SSH» in
 * deploy.yml says why). On 2026-11-30, from about 18:30 UTC, that path started
 * dropping packets. Forty deploys in a row had staged the artifact in 11–56
 * seconds; the next two took 61 and 39 minutes, with the single
 * production-deploy lock held all that time and every release behind them
 * waiting. Production was healthy (34 MB/s from European hosts, idle disk and
 * CPU); the same evening one stream on that path made 164 KB/s and eight
 * streams 3.1 MB/s together — a rate set by loss, not by capacity.
 *
 * The kernel's default sender, CUBIC, halves a flow's rate at every loss. BBR
 * does not, and the sender is the runner — so the deploy asks the runner for
 * BBR before it opens its ssh connection (scripts/ci/prefer-loss-tolerant-tcp.sh).
 *
 * What must hold, and what this file runs rather than reads:
 *   - a stock runner ends up on BBR;
 *   - a runner that cannot (no module, no sudo, no sysctl) is left exactly as
 *     it was and the deploy goes on — this must never be the reason a release
 *     does not land;
 *   - the switch happens BEFORE the connection is opened: the choice binds to a
 *     socket when it is created, so switching afterwards changes nothing.
 *
 * The script is run for real, under the `bash -eo pipefail` GitHub gives a
 * step; only `sudo`, `modprobe` and `sysctl` are stood in for, and PATH holds
 * nothing else, so the test cannot touch the machine it runs on.
 */
import { spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"

const SCRIPT = join(process.cwd(), "scripts/ci/prefer-loss-tolerant-tcp.sh")
const workflow = readFileSync(join(process.cwd(), ".github/workflows/deploy.yml"), "utf8")

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface Runner {
  /** What `sysctl -n net.ipv4.tcp_congestion_control` answers at the start. */
  sender: string
  /** tcp_bbr can be loaded. */
  module?: boolean
  /** Passwordless sudo works. */
  sudo?: boolean
  /** The sysctl binary exists. */
  sysctl?: boolean
  /** The kernel takes the write but the value does not change. */
  writeIgnored?: boolean
}

/** A runner made of three stand-ins that keep their state in files. */
function runner(options: Runner) {
  const root = mkdtempSync(join(tmpdir(), "loss-tolerant-tcp-"))
  dirs.push(root)
  const bin = join(root, "bin")
  const state = join(root, "state")
  mkdirSync(bin)
  mkdirSync(state)
  writeFileSync(join(state, "sender"), `${options.sender}\n`)
  // The workflow calls `bash <script>`; the shell is the one real thing on PATH.
  symlinkSync("/bin/bash", join(bin, "bash"))

  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  // Only builtins inside the stand-ins: PATH has nothing but this directory.
  stub(
    "sudo",
    [
      `echo "sudo $*" >> "${state}/calls"`,
      options.sudo === false ? 'echo "sudo: a password is required" >&2; exit 1' : "",
      '[ "$1" = "-n" ] && shift',
      'exec "$@"',
    ].join("\n"),
  )
  stub(
    "modprobe",
    options.module === false
      ? 'echo "modprobe: FATAL: Module $1 not found" >&2; exit 1'
      : `: > "${state}/module-$1"`,
  )
  if (options.sysctl !== false) {
    stub(
      "sysctl",
      [
        'if [ "$1" = "-n" ]; then read -r value < "' + state + '/sender"; echo "$value"; exit 0; fi',
        // A write: the kernel refuses an algorithm whose module is not loaded.
        'wanted="${2#net.ipv4.tcp_congestion_control=}"',
        `[ -e "${state}/module-tcp_$wanted" ] || { echo "sysctl: invalid argument" >&2; exit 255; }`,
        options.writeIgnored ? "exit 0" : `echo "$wanted" > "${state}/sender"`,
      ].join("\n"),
    )
  }

  /** Run `command` as a workflow step would: bash -eo pipefail, from the repository root. */
  const step = (command: string) => {
    const result = spawnSync("/bin/bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", command], {
      encoding: "utf8",
      cwd: process.cwd(),
      env: { PATH: bin },
      timeout: 20_000,
    })
    return { status: result.status, out: `${result.stdout}${result.stderr}` }
  }
  return {
    step,
    sender: () => readFileSync(join(state, "sender"), "utf8").trim(),
    calls: () => (existsSync(join(state, "calls")) ? readFileSync(join(state, "calls"), "utf8").trim().split("\n") : []),
  }
}

/** The lines «Setup SSH» runs for this, exactly as the workflow has them. */
const stepLines = (() => {
  const start = workflow.indexOf("          if [ -f scripts/ci/prefer-loss-tolerant-tcp.sh ]; then")
  const end = workflow.indexOf("          fi\n", start)
  if (start < 0 || end < 0) throw new Error("deploy.yml no longer calls scripts/ci/prefer-loss-tolerant-tcp.sh from a guarded block")
  return workflow
    .slice(start, end + "          fi\n".length)
    .split("\n")
    .map((line) => line.replace(/^ {10}/, ""))
    .join("\n")
})()

describe("deploy: a sender that survives a lossy path", () => {
  it("puts a stock runner on BBR", () => {
    const stock = runner({ sender: "cubic" })
    const result = stock.step(`/bin/bash "${SCRIPT}"`)
    expect(result.status, result.out).toBe(0)
    expect(stock.sender()).toBe("bbr")
    expect(result.out).toContain("tcp congestion control: cubic -> bbr")
    // The module first: without it the kernel refuses the value.
    expect(stock.calls()).toEqual([
      "sudo -n modprobe tcp_bbr",
      "sudo -n sysctl -qw net.ipv4.tcp_congestion_control=bbr",
    ])
  })

  it("leaves a runner that is already on BBR alone", () => {
    const already = runner({ sender: "bbr" })
    const result = already.step(`/bin/bash "${SCRIPT}"`)
    expect(result.status, result.out).toBe(0)
    expect(already.calls(), "nothing to change, so nothing is run as root").toEqual([])
    expect(result.out).toContain("bbr (already)")
  })

  it.each<[string, Runner]>([
    ["the module cannot be loaded", { sender: "cubic", module: false }],
    ["sudo asks for a password", { sender: "cubic", sudo: false }],
    ["there is no sysctl at all", { sender: "cubic", sysctl: false }],
    ["the kernel takes the write and keeps the old sender", { sender: "cubic", writeIgnored: true }],
  ])("goes on with the deploy when %s", (_why, options) => {
    const limited = runner(options)
    const result = limited.step(`/bin/bash "${SCRIPT}"; echo "the step goes on"`)
    expect(result.status, result.out).toBe(0)
    expect(result.out, "the step after it must still run").toContain("the step goes on")
    expect(limited.sender(), "a runner that cannot switch is left as it was").toBe("cubic")
    // Said out loud, as an annotation on the run — not a silent no-op.
    expect(result.out).toMatch(/::notice::BBR is not available on this runner; uploads stay on (cubic|unknown)/)
  })

  it("runs from the workflow's own lines, and a missing script cannot stop the step", () => {
    // As «Setup SSH» calls it.
    const stock = runner({ sender: "cubic" })
    const called = stock.step(`${stepLines}\necho "master opens next"`)
    expect(called.status, called.out).toBe(0)
    expect(stock.sender()).toBe("bbr")
    expect(called.out).toContain("master opens next")

    // A manually dispatched older target: deploy.yml is today's, the checkout
    // predates the script. The same lines, from a directory without it.
    const older = runner({ sender: "cubic" })
    const elsewhere = mkdtempSync(join(tmpdir(), "older-checkout-"))
    dirs.push(elsewhere)
    const result = older.step(`cd "${elsewhere}"\n${stepLines}\necho "master opens next"`)
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain("master opens next")
    expect(older.sender()).toBe("cubic")
  })

  it("switches before the ssh connection is opened, not after", () => {
    // The congestion control binds to a socket when it is created. The master
    // opened by `ssh -f -N` carries every later scp, the artifact included.
    const setup = workflow.indexOf("      - name: Setup SSH\n        if: ${{ steps.ancestry_guard.outputs.skip != 'true' }}")
    const next = workflow.indexOf("      - name: ", setup + 20)
    expect(setup, "the deploy job's Setup SSH step").toBeGreaterThan(-1)
    const step = workflow.slice(setup, next)
    const asked = step.indexOf("bash scripts/ci/prefer-loss-tolerant-tcp.sh")
    const master = step.indexOf("ssh -f -N")
    expect(asked, "Setup SSH must ask for the sender").toBeGreaterThan(-1)
    expect(master, "Setup SSH must still open the master").toBeGreaterThan(-1)
    expect(asked).toBeLessThan(master)
    // And nothing in the job dials production before that step.
    const job = workflow.slice(workflow.lastIndexOf("\n  deploy:", setup), setup)
    expect(job).not.toMatch(/^\s*(ssh|scp) /m)
  })

  it("says how long the copy took, and on which sender", () => {
    // A running job's log cannot be read: from outside, a copy that crawls and
    // a copy that is dead look the same. On 2026-11-30 a crawling one was
    // cancelled as hung. The finished copy states its own speed.
    const stage = workflow.slice(
      workflow.indexOf("      - name: Stage immutable artifact on production disk"),
      workflow.indexOf("      - name: Upload deploy script"),
    )
    expect(stage).toContain('echo "artifact staged: $(stat -c %s "$artifact") bytes in $((SECONDS - started))s')
    expect(stage).toContain("sysctl -n net.ipv4.tcp_congestion_control")
    // Still three attempts and a hard stop when none lands.
    expect(stage).toContain("for attempt in 1 2 3; do")
    expect(stage).toContain("FATAL: could not stage the artifact on production disk")
  })

  it("asks the same of a recovery, inline and never fatally", () => {
    // The recovery job checks out the RECOVERED revision, which may predate the
    // script — so its copy carries the two commands itself.
    const stage = workflow.slice(
      workflow.indexOf("      - name: Stage exact retained recovery artifact on production disk"),
      workflow.indexOf("      - name: Promote retained artifact atomically"),
    )
    const asked = stage.indexOf(
      "{ sudo -n modprobe tcp_bbr && sudo -n sysctl -qw net.ipv4.tcp_congestion_control=bbr; } >/dev/null 2>&1 || true",
    )
    expect(asked).toBeGreaterThan(-1)
    expect(asked).toBeLessThan(stage.indexOf("scp -o ConnectTimeout=30"))

    // Run that very line on a runner that cannot do it: the step goes on.
    const line = stage.slice(asked, stage.indexOf("\n", asked))
    const limited = runner({ sender: "cubic", sudo: false })
    const result = limited.step(`${line}\necho "scp runs next"`)
    expect(result.status, result.out).toBe(0)
    expect(result.out).toContain("scp runs next")
    // And on one that can, it lands on BBR.
    const stock = runner({ sender: "cubic" })
    expect(stock.step(line).status).toBe(0)
    expect(stock.sender()).toBe("bbr")
  })
})
