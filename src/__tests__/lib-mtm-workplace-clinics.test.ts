/**
 * «İş yerini dəyiş» on the phone: which request is the workplace picker, and
 * how what was typed is read. The search itself runs on a real Postgres in
 * mtm-joint-visit-postgres.test.ts («a doctor who moved to another place»).
 */
import { describe, expect, it } from "vitest"
import { foldWorkplaceSearch, workplacePickRequest } from "@/lib/mtm/workplace-clinics"

describe("the words typed in the workplace picker", () => {
  it("read the Azerbaijani letters and both i's as the plain ones", () => {
    expect(foldWorkplaceSearch("  1 Saylı  ŞƏHƏR Poliklinikası ")).toBe("1 sayli seher poliklinikasi")
    expect(foldWorkplaceSearch("İçərişəhər Göz Mərkəzi")).toBe("iceriseher goz merkezi")
    expect(foldWorkplaceSearch("Xəstəxana")).toBe(foldWorkplaceSearch("xestexana"))
  })
})

describe("which request is the picker", () => {
  const ask = (query: string) => new URLSearchParams(query)
  it("is a phone's search with at most a limit beside it", () => {
    expect(workplacePickRequest("mobile", ask("search=1+sayli&limit=20"))).toEqual({ search: "1 sayli", limit: 20 })
    expect(workplacePickRequest("mobile", ask("search=xe"))).toEqual({ search: "xe", limit: 20 })
  })
  it("is never the web, a list with any other parameter, or fewer than two letters", () => {
    expect(workplacePickRequest("web", ask("search=1+sayli&limit=20"))).toBeNull()
    expect(workplacePickRequest("mobile", ask("search=1+sayli&limit=20&page=1"))).toBeNull()
    expect(workplacePickRequest("mobile", ask("search=1+sayli&scope=ALL"))).toBeNull()
    expect(workplacePickRequest("mobile", ask("search=x"))).toBeNull()
    expect(workplacePickRequest("mobile", ask("limit=20"))).toBeNull()
  })
  it("asks for no more than fifty rows", () => {
    expect(workplacePickRequest("mobile", ask("search=klinika&limit=500"))?.limit).toBe(50)
  })
})
