/**
 * Call 5a000669 (TS-1026, pharmacy 443, 2026-12-22): «Vasiriva 15, Vasiriva 15» was written as fifteen boxes of
 * Vasiriva 15 mg and the pharmacy's «bir dənə» went unheard; «Karsil, Karsil» was confirmed aloud and Carbocon stayed
 * on the order. Its own words, as the call's transcript has them.
 */
import { describe, expect, it } from "vitest"

import { dosesAsCounts, productsNamedOver, type CallTurn } from "@/lib/voice-agent/pharmacy/zeytun-said-product"

const VASIRIVA_15 = "aaaaaaaa-0000-4000-8000-000000000015", VASIRIVA_20 = "aaaaaaaa-0000-4000-8000-000000000020"
const CARBOCON = "bbbbbbbb-0000-4000-8000-000000000001", KARSIL_80 = "cccccccc-0000-4000-8000-000000000080"
const KARSIL_35 = "cccccccc-0000-4000-8000-000000000035", BLEMAREN = "dddddddd-0000-4000-8000-000000000001"
const labels: Record<string, string> = {
  [VASIRIVA_15]: "Васирива 15 мг № 30 (Таблетки) (HETERO LABS LTD) (Индия)", [VASIRIVA_20]: "Васирива 20 мг № 30 (Таблетки) (HETERO LABS LTD) (Индия)",
  [CARBOCON]: "Carbocon № 20 (Həb) (Via Luigi Razza) (İtaliya)", [KARSIL_80]: "Karsil 22.5 mq № 80 (Həb) (Sopharma)",
  [KARSIL_35]: "Karsil Forte 90 mq № 30 (Kapsul) (Sopharma)", [BLEMAREN]: "Блемарен № 80 (Шипучие таблетки)",
}
const label = (id: string) => labels[id] ?? null
const turns = (...text: string[]): CallTurn[] => text.map((line) => ({ agent: line.startsWith("A: "), text: line.slice(3) }))
const item = (externalId: string, nameAz: string | null = null) => ({ externalId, name: labels[externalId], nameAz })

describe("a strength taken for a count", () => {
  const call = turns("C: Vasiriva 15, Vasiriva 15.", "A: Hmm... bir saniyə. Vasiriva 15 mq, 15 qutu. Daha?", "C: bir dənə",
    "A: Anlamadım, nə əlavə edək?", "C: Vasiriva 15 milliqram tabletka", "A: Vasiriva tablet formasını qeyd etdim.")
  it("takes the count the pharmacy said right after (TS-1026: fifteen boxes for «bir dənə»)", () => {
    expect(dosesAsCounts([{ externalId: VASIRIVA_15, quantity: 15, spoken: "Vasiriva 15" }], call, label)).toEqual([{ index: 0, quantity: 1 }])
  })
  it("leaves the line to the manager when the pharmacy never said how many", () => {
    const quiet = turns("C: Vasiriva 15.", "A: Vasiriva 15 mq, 15 qutu. Daha?", "C: Ursabil iki dənə.")
    expect(dosesAsCounts([{ externalId: VASIRIVA_15, quantity: 15, spoken: "Vasiriva 15" }], quiet, label)).toEqual([{ index: 0, quantity: null }])
  })
  it("keeps a count the pharmacy said, in digits, words or as an answer", () => {
    const lines = [{ externalId: VASIRIVA_20, quantity: 20, spoken: "Vasiriva 20" }]
    expect(dosesAsCounts(lines, turns("C: Vasiriva 20, 20 qutu.", "A: Vasiriva 20 mq, 20 qutu. Daha?"), label)).toEqual([])
    expect(dosesAsCounts(lines, turns("C: Vasiriva 20 iyirmi qutu.", "A: Vasiriva 20 mq, 20 qutu."), label)).toEqual([])
    expect(dosesAsCounts(lines, turns("C: Vasiriva 20.", "A: Vasiriva 20 mq, neçə qutu?", "C: iyirmi", "A: Vasiriva 20 mq, 20 qutu."), label)).toEqual([])
  })
  it("never looks at a count that is not a number of the product's strength", () => {
    expect(dosesAsCounts([{ externalId: VASIRIVA_15, quantity: 2, spoken: "Vasiriva 15" }], call, label)).toEqual([])
    expect(dosesAsCounts([{ externalId: VASIRIVA_15, quantity: 1, spoken: "Vasiriva 15" }], call, label)).toEqual([])
  })
})

describe("the product the line's words name", () => {
  const lookups = [{ query: "kapsul tabletka", candidates: [item(CARBOCON), item(BLEMAREN)] },
    { query: "Karsil tabletka", candidates: [item(KARSIL_80), item(KARSIL_35)] }]
  const agent = ["Blemaren N80 fışıldayan tablet var, neçə qutu istəyirsiniz?", "Blemaren, 1 qutu. Daha?", "Carbocon № 20 qeyd etdim. Başqa nə əlavə edək?",
    "Karsil 22.5 mq № 80 tablet var, neçə qutu istəyirsiniz?", "Karsil, 1 qutu. Başqa nə əlavə edək?"]
  it("is the one the assistant named last and described (TS-1026: Karsil, not Carbocon)", () => {
    expect(productsNamedOver([{ externalId: BLEMAREN, quantity: 1, spoken: "Blemaren tabletka" },
      { externalId: CARBOCON, quantity: 1, spoken: "Karsil tabletka" }], agent, lookups)).toEqual([{ index: 1, from: CARBOCON, to: KARSIL_80 }])
  })
  it("leaves the line when the assistant last spoke of the saved product, or the words fit more than one", () => {
    const line = [{ externalId: CARBOCON, quantity: 1, spoken: "Karsil tabletka" }]
    expect(productsNamedOver(line, [...agent, "Carbocon, 1 qutu qeyd etdim."], lookups)).toEqual([])
    expect(productsNamedOver(line, agent.slice(0, 3).concat("Karsil, 1 qutu."), lookups)).toEqual([])
  })
  it("leaves a line whose words name its own product, spelling aside", () => {
    expect(productsNamedOver([{ externalId: BLEMAREN, quantity: 1, spoken: "Blemaren tabletka" }], agent, lookups)).toEqual([])
    expect(productsNamedOver([{ externalId: KARSIL_80, quantity: 1, spoken: "Karsıl" }], agent, lookups)).toEqual([])
  })
})
