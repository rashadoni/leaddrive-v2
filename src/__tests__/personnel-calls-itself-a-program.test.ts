/**
 * «Kadr uçotu» is sold as StaffDrive too, and to its client nothing here is a CRM (owner, 2026-12-27: «в модуле hr… говорит
 * в CRM, хотя мы разделили проекты»). The section, the employee's Kabinet and the branch's screen say «program».
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const SECTIONS = /^(personnel[A-Z]?|kabinet|mtmAttendance|attendance)/

function sayings(value: unknown, path: string): [string, string][] {
  if (typeof value === "string") return [[path, value]]
  return value && typeof value === "object" ? Object.entries(value).flatMap(([key, one]) => sayings(one, `${path}.${key}`)) : []
}

describe("the words of the personnel section", () => {
  for (const lang of ["az", "ru", "en"]) {
    it(`never call the program a CRM (${lang})`, () => {
      const all = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8")) as Record<string, unknown>
      const own = Object.keys(all).filter((name) => SECTIONS.test(name)).flatMap((name) => sayings(all[name], name))
      expect(own.length).toBeGreaterThan(1500)
      expect(own.filter(([, text]) => /CRM/i.test(text))).toEqual([])
    })
  }
})
