import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { DEFAULT_ORGANIZATION_TIMEZONE } from "@/lib/tenant-provisioning"

/**
 * 2026-11-09: пояс не был задан ни у одной организации, и сервер считал время
 * по UTC — голосовые отчёты брали «сегодня» с 4 утра по Баку. Владелец: «Да,
 * пояс Баку». Существующим организациям пояс проставлен на проде; новая
 * получает его при создании — единственным местом, которое их создаёт.
 */
describe("a new organization's time zone", () => {
  it("is Baku until an admin picks another", () => {
    expect(DEFAULT_ORGANIZATION_TIMEZONE).toBe("Asia/Baku")
    const source = readFileSync("src/lib/tenant-provisioning.ts", "utf8")
    const create = source.slice(source.indexOf("tx.organization.create({"), source.indexOf("// 2. Create admin User"))
    // Whatever a self-registered company's settings start with (its trial, lib/trial), the zone is set — and last.
    // — and it is Baku unless the company is abroad (src/lib/country/profile.ts).
    expect(source).toContain("const timezone = abroad ? zoneFor(abroad, input.browserZone) : DEFAULT_ORGANIZATION_TIMEZONE")
    expect(create).toMatch(/settings: \{[^\n]*self\?\.settings \?\? \{\}\), timezone,/)
  })
})
