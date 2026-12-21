import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

/**
 * The Contracts module formats every date a person reads through src/lib/format-date.ts (2026-12-07). Chromium and
 * prod Node carry no Azerbaijani ICU data, so a direct Intl call inside an Azerbaijani screen printed
 * «2027-02-28 tarixində bitir», «2026-12-07 ləğv edildi» and «2026 M12 22»: found while filming the module's
 * guides. The same gate as the MTM one (mtm-date-formatting-contract.test.ts): ESLint is not part of CI.
 * A machine value (YYYY-MM-DD for an <input type="date">) is built with toISOString, which this does not flag.
 */
const ROOTS = [
  "src/components/contracts",
  "src/app/(dashboard)/contracts",
  "src/app/sign",
  "src/app/(dashboard)/settings/approval-delegates",
  "src/app/(dashboard)/settings/approval-rules",
  "src/app/(dashboard)/settings/intake-forms",
]
const FORBIDDEN = [/\.toLocaleDateString\(/, /\.toLocaleTimeString\(/, /new Intl\.DateTimeFormat\(/, /\bformat\.dateTime\(/]
const ALLOW_MARKER = "eslint-disable-next-line no-restricted-syntax"

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) sources(path, out)
    else if (/\.tsx?$/.test(entry)) out.push(path)
  }
  return out
}

describe("Contracts module date formatting", () => {
  it.each(ROOTS)("%s formats dates only through the shared helper", (root) => {
    const offenders: string[] = []
    for (const file of sources(root)) {
      const lines = readFileSync(file, "utf8").split("\n")
      lines.forEach((line, index) => {
        if (!FORBIDDEN.some((pattern) => pattern.test(line))) return
        if ((lines[index - 1] ?? "").includes(ALLOW_MARKER)) return
        offenders.push(`${file}:${index + 1}`)
      })
    }
    expect(offenders).toEqual([])
  })
})
