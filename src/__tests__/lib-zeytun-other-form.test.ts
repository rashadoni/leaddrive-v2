import { describe, expect, it } from "vitest"
import { markOtherForms } from "@/lib/voice-agent/pharmacy/zeytun-other-form"

// The three Otrivin of Zeytun's catalog on 2026-12-14, as 1C names them (TS-1022).
const drops = { externalId: "a", name: "Отривин 0,05% 10 мл (Капли) (Novartis-Farma) (Швейцария)",
  nameAz: "Otrivin 0,05% 10 ml (XYLOMETAZOLINE HCL)  (Damcı) (Novartis-Farma) (İsveçrə)" }
const spray = { externalId: "b", name: "Отривин 0,1%  10 мл (Спрей) (Novartis-Farma) (Швейцария)",
  nameAz: "Otrivin 0,1% 10 ml (Sprey) (Novartis-Farma) (İsveçrə)" }
const ment = { externalId: "c", name: "Отривин Мент 0,1% 10 мл (Назальный спрей) (Novartis) (Швейцария)",
  nameAz: "otrivin 10 ml (Burun üçün spray) (Novartis) (İsveçrə)" }

describe("a candidate of another form says so first", () => {
  it("«Otrivin sprey»: the 0,05% drops start with DAMCI, the two sprays stay as 1C names them", () => {
    const [d, s, m] = markOtherForms("Otrivin sprey", [drops, spray, ment])
    expect(d.nameAz).toBe("DAMCI, sprey deyil — Otrivin 0,05% 10 ml (XYLOMETAZOLINE HCL)  (Damcı) (Novartis-Farma) (İsveçrə)")
    expect(d.name).toBe(drops.name)
    expect(d.externalId).toBe("a")
    expect(s).toBe(spray)
    expect(m).toBe(ment)
  })

  it("a request without a form changes nothing", () => {
    expect(markOtherForms("Otrivin 0,05", [drops, spray])).toEqual([drops, spray])
    expect(markOtherForms(null, [drops])).toEqual([drops])
  })

  it("«Otrivin damcı»: the sprays are marked", () => {
    const [d, s] = markOtherForms("Otrivin damcı", [drops, spray])
    expect(d).toBe(drops)
    expect(s.nameAz).toBe("SPREY, damcı deyil — Otrivin 0,1% 10 ml (Sprey) (Novartis-Farma) (İsveçrə)")
  })

  it("a candidate without an Azerbaijani name is marked in its Russian one", () => {
    const [d] = markOtherForms("Otrivin sprey", [{ ...drops, nameAz: null }])
    expect(d.name).toBe("DAMCI, sprey deyil — Отривин 0,05% 10 мл (Капли) (Novartis-Farma) (Швейцария)")
  })
})
