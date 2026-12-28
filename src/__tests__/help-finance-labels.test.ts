/**
 * The help of the «Finance» panel and of «Bank» names every button exactly as the screen does (rewritten 2026-12-27 with
 * the screens): a renamed button without its article is a red test, not a reader looking for what is not there.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const wordsIn = (node: unknown): string[] => (typeof node === "string" ? [node] : node && typeof node === "object" ? Object.values(node).flatMap(wordsIn) : [])

describe("the help of the panel, of «Bank» and of «E-qaimə»", () => {
  for (const locale of ["az", "ru", "en"]) {
    it(`names what is on the screen (${locale})`, () => {
      const messages = JSON.parse(readFileSync(`messages/${locale}.json`, "utf8"))
      const onScreen = new Set([...wordsIn(messages.bankBoard), ...wordsIn(messages.finance.panel), messages.nav.finance, "Excel", ...wordsIn(messages.financeBooks), ...wordsIn(messages.eqaimeBoard)])
      for (const slug of ["finance-bank", "finance-overview", "finance-e-qaime"]) {
        const article = readFileSync(`src/content/help/${slug}/${locale}.tsx`, "utf8")
        const named = [...article.matchAll(/<HelpKey>([^<]+)<\/HelpKey>|term="([^"]+)"/g)].map((match) => (match[1] ?? match[2]).replaceAll("&apos;", "'"))
        expect(named.length, slug).toBeGreaterThan(12)
        expect(named.filter((name) => !onScreen.has(name)), slug).toEqual([])
      }
    })
  }
})
