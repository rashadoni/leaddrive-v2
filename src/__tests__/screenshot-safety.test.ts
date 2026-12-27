import { execFileSync, spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, it, expect } from "vitest"
import {
  __REAL_DATA_MARKERS,
  assertDemoTenant,
  createMarker,
  requireDemoTenant,
} from "../../scripts/screenshot-safety.mjs"

/**
 * Guards `public/marketing/`, which Next.js serves to anonymous visitors.
 *
 * On 2026-08-31 all 29 files there turned out to be captures of the live
 * tenant, including three people's names, work e-mails and mobile numbers.
 * A denylist anonymiser already existed and did not stop it: it fails open,
 * and its rule for one real client had a typo, so that rule could never fire
 * and nothing reported it.
 *
 * These tests pin the inverted control: capture proceeds only when the demo
 * tenant is positively confirmed. Every ambiguous case must throw.
 *
 * Every value here is invented. The real ones are digests in the guard and are
 * not written down anywhere in this public repository.
 */
const ROOT = path.resolve(__dirname, "../..")
const DEMO = "Acme Corp"

type Markers = typeof __REAL_DATA_MARKERS
type Kind = Markers[number][0]

/** The real list plus invented values, so a test can see the whole check work. */
const withInvented = (...values: [Kind, string][]): Markers => [
  ...__REAL_DATA_MARKERS,
  ...values.map(([kind, value]) => createMarker(kind, value)),
]
const verdict = (pageText: string, markers: Markers) => () => assertDemoTenant(pageText, DEMO, "page", markers)

describe("screenshot safety guard", () => {
  describe("requireDemoTenant", () => {
    it("refuses to run when the demo org is not configured", () => {
      expect(() => requireDemoTenant({})).toThrow(/SCREENSHOT_DEMO_ORG is required/)
    })

    it("refuses a blank demo org rather than matching everything", () => {
      expect(() => requireDemoTenant({ SCREENSHOT_DEMO_ORG: "   " })).toThrow(
        /SCREENSHOT_DEMO_ORG is required/,
      )
    })

    it("returns the configured org, trimmed", () => {
      expect(requireDemoTenant({ SCREENSHOT_DEMO_ORG: " Acme Corp " })).toBe("Acme Corp")
    })
  })

  describe("assertDemoTenant", () => {
    it("allows a page that shows the demo tenant and nothing real", () => {
      expect(() =>
        assertDemoTenant("Acme Corp — Dashboard. Revenue 847,520 USD\n+994 50 123 45 67 ops@acme.example", DEMO),
      ).not.toThrow()
    })

    it("blocks a page belonging to the live tenant", () => {
      expect(() => assertDemoTenant("Canlı Şirkət LLC — İdarə paneli", DEMO)).toThrow(
        /was not found on the page/,
      )
    })

    // A blank or still-loading page proves nothing about which tenant is
    // logged in, so it must fail rather than sail through the org check.
    // Spelled out rather than table-driven: a mixed string/null/undefined
    // `it.each` table infers a union element type that does not survive
    // strict-mode argument checking.
    it("blocks an empty page instead of assuming it is safe", () => {
      expect(() => assertDemoTenant("", DEMO)).toThrow(/Refusing to capture/)
    })

    it("blocks a null body instead of assuming it is safe", () => {
      expect(() => assertDemoTenant(null, DEMO)).toThrow(/Refusing to capture/)
    })

    it("blocks an undefined body instead of assuming it is safe", () => {
      expect(() => assertDemoTenant(undefined, DEMO)).toThrow(/Refusing to capture/)
    })

    it("names the offending file so a failed run is actionable", () => {
      expect(() => assertDemoTenant("wrong tenant", DEMO, "companies-list.png")).toThrow(
        /companies-list\.png/,
      )
    })
  })

  describe("real-tenant markers", () => {
    it.each<[string, Kind, string, string]>([
      ["a company", "text", '"NÜMUNƏ ƏRZAQ" MMC', 'Satış: "NÜMUNƏ ƏRZAQ" MMC, 12 user'],
      ["the same company in other quotes and case", "text", '"NÜMUNƏ ƏRZAQ" MMC', "«Nümunə  Ərzaq» mmc"],
      ["a name glued to an avatar's initials and a suffix", "text", "Nümunəçi", "NÇNümunəçinin sifarişi"],
      ["a dotted capital I", "text", "Sınaqçı Pharmaceuticals", "SINAQÇI PHARMACEUTİCALS"],
      ["a person", "text", "Sınaq K. Misallı", "Head of Projects\tSınaq K. Misallı"],
      ["an address on a client's domain", "text", "@musteri-a.example", "sinaq.misalli@musteri-a.example"],
      ["a phone number", "phone", "+994 50 000 00 02", "+994 50 000 00 02"],
      ["the same phone number written the local way", "phone", "+994 50 000 00 02", "Mobil: (050) 000-00-02, WhatsApp"],
      ["the same phone number beside another", "phone", "+994 50 000 00 02", "+994 12 111 11 11 +99450 000-00-02"],
      ["a figure from the books", "figure", "912,345", "Gəlir 912,345.67 AZN"],
      ["the same figure with spaces", "figure", "912,345", "Gəlir\u00a0912\u202f345 ₼"],
      ["the same figure in a row of figures", "figure", "912,345", "10 912 345 700 000"],
    ])("blocks %s even when the demo org name is present", (_label, kind, value, onPage) => {
      expect(verdict(`${DEMO}\n${onPage}`, withInvented([kind, value]))).toThrow(/real-tenant data on screen/)
      // The same page is fine while the value is not on the list: the marker did it.
      expect(verdict(`${DEMO}\n${onPage}`, __REAL_DATA_MARKERS)).not.toThrow()
    })

    it.each<[string, Kind, string, string]>([
      ["words that only touch", "text", "salam", "bu masa lampa ilədir"],
      ["a longer number that ends the same way", "figure", "12,345", "912,345"],
      ["another phone number", "phone", "+994 50 000 00 02", "+994 50 000 00 03"],
    ])("does not take %s for a marker", (_label, kind, value, onPage) => {
      expect(verdict(`${DEMO}\n${onPage}`, withInvented([kind, value]))).not.toThrow()
    })

    // These runs write to public CI logs: the refusal must not publish the value.
    it("says what was found and where, but never the value", () => {
      const markers = withInvented(["text", "Sınaq K. Misallı"], ["phone", "+994 50 000 00 02"])
      let message = ""
      try {
        assertDemoTenant(`${DEMO}\n\nSınaq K. Misallı\n050 000 00 02`, DEMO, "ai-contact-detail.png", markers)
      } catch (error) {
        message = (error as Error).message
      }
      expect(message).toMatch(/ai-contact-detail\.png/)
      expect(message).toMatch(/name or address on line 3 of the page text/)
      expect(message).toMatch(/phone number on line 4 of the page text/)
      expect(message).not.toMatch(/Misall|Sınaq|000 00 02/)
    })

    it("checks the list the guard ships with, not only one a test passes", () => {
      expect(__REAL_DATA_MARKERS.length).toBe(56)
      expect(new Set(__REAL_DATA_MARKERS.map(([kind, , digest]) => kind + digest)).size).toBe(56)
      expect(() => assertDemoTenant(DEMO, DEMO)).not.toThrow()
    })
  })

  // A list of digests cannot be read by eye, so a broken one must stop the run:
  // finding nothing would look exactly like a clean page.
  describe("a list that could not have found anything", () => {
    const refusal = /list of real-tenant markers cannot be trusted/
    const broken = (value: unknown) => verdict(DEMO, value as Markers)

    it("refuses when the list is missing", () => {
      expect(broken(null)).toThrow(refusal)
      expect(broken({})).toThrow(refusal)
    })

    it("refuses when the list is empty or cut short", () => {
      expect(broken([])).toThrow(refusal)
      expect(broken(__REAL_DATA_MARKERS.slice(0, 40))).toThrow(refusal)
    })

    it.each<Kind>(["text", "figure", "phone"])("refuses when every %s entry is gone", (kind) => {
      expect(broken(__REAL_DATA_MARKERS.filter((marker) => marker[0] !== kind))).toThrow(refusal)
    })

    it("refuses an entry written out instead of digested", () => {
      expect(broken([...__REAL_DATA_MARKERS, "Nümunə Ərzaq MMC"])).toThrow(refusal)
      expect(broken([...__REAL_DATA_MARKERS, ["text", 16, "Nümunə Ərzaq MMC"]])).toThrow(refusal)
      expect(broken([...__REAL_DATA_MARKERS, ["name", 16, "0123456789abcdef"]])).toThrow(refusal)
    })

    // Changing how a page is read disables every digest at once. The canaries in
    // the guard exist for that, so break the reading and see them speak.
    it.each([
      ["the salt", 'const SALT = "leaddrive-screenshot-marker-v1"', 'const SALT = "v2"', "text"],
      ["the case folding", "    .toLowerCase()\n", "", "text"],
      ["the figure separators", 'join(",")', 'join(" ")', "figure"],
      ["the phone prefix", "(?:(?:00)?994|0)?", "(?:(?:00)?994)?", "phone"],
    ])("refuses after %s changes under the digests", (_label, from, to, kind) => {
      const source = readFileSync(path.join(ROOT, "scripts/screenshot-safety.mjs"), "utf8")
      expect(source.split(from)).toHaveLength(2)
      const run = spawnSync(process.execPath, ["--input-type=module"], {
        input: `${source.replace(from, to)}\nassertDemoTenant("Acme Corp", "Acme Corp")\n`,
        encoding: "utf8",
      })
      expect(run.status).not.toBe(0)
      expect(run.stderr).toMatch(new RegExp(`the ${kind} canary is no longer recognised`))
    })
  })

  // Until 2026-12-27 one script masked real names first and called the guard
  // after: the live tenant had already been renamed to the demo one by then.
  it("no guarded script rewrites the page it is about to check", () => {
    const guarded = execFileSync("git", ["grep", "-l", "from ['\"]./screenshot-safety.mjs['\"]", "--", "scripts"], {
      cwd: ROOT,
      encoding: "utf8",
    }).trim().split("\n")
    expect(guarded).toContain("scripts/capture-screenshots.mjs")
    for (const file of guarded) {
      expect(readFileSync(path.join(ROOT, file), "utf8"), file).not.toMatch(
        /createTreeWalker|\.(?:textContent|innerText|innerHTML)\s*=[^=]/,
      )
    }
  })

  describe("scripts/screenshot-marker.mjs", () => {
    const add = (kind: string, value: string) =>
      spawnSync(process.execPath, [path.join(ROOT, "scripts/screenshot-marker.mjs"), kind], { input: value, encoding: "utf8" })

    it("turns a value from stdin into a list entry without repeating the value", () => {
      const { status, stdout } = add("phone", "+994 50 000 00 02\n")
      expect(status).toBe(0)
      expect(JSON.parse(stdout.trim().replace(/,$/, ""))).toEqual(createMarker("phone", "050 000 00 02"))
      expect(stdout).not.toContain("000")
    })

    it("refuses what would match everything or nothing", () => {
      expect(add("text", "MMC").status).toBe(1)
      expect(add("phone", "nömrə yoxdur").status).toBe(1)
      expect(add("name", "Nümunə Ərzaq").status).toBe(1)
    })
  })
})
