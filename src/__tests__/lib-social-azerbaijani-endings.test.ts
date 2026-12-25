import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { normalizeSubjectTerm } from "@/lib/social/monitoring-subjects"
import { decideSubjectRelevance } from "@/lib/social/subject-relevance"

/** What the monitoring decides about a post, for a subject that watches one phrase. */
function decide(value: string, text: string, over: { kind?: string; exclusions?: string[] } = {}) {
  const subject = {
    id: "s", organizationId: "o", type: "BRAND", name: value, status: "active", requiredContext: [],
    exclusions: over.exclusions ?? [], sources: [],
    aliases: [{
      id: "a", subjectId: "s", organizationId: "o", kind: over.kind ?? "NAME", value,
      normalizedValue: normalizeSubjectTerm(value), language: null, weight: 1, isNegative: false, isAmbiguous: false,
    }],
  }
  const post = {
    organizationId: "o", platform: "instagram", externalId: "p", sourceType: "post", text,
    sentiment: null, matchedTerm: null, sourceMetadata: {},
  }
  return decideSubjectRelevance([subject] as never, post as never)?.status
}

describe("a phrase as Azerbaijani declines it", () => {
  it.each([
    ["dəm qazı", "Sumqayıtda üç nəfər dəm qazından zəhərlənib"],
    ["dəm qazı", "DƏM QAZI təhlükəsi"],
    ["dəm qazı", "dem qazindan zeherlenme"],
    ["avtomobil qəzası", "Avtomobil qəzasında xəsarət alanlar var"],
    ["torpaq sürüşməsi", "torpaq sürüşməsinin nəticələri"],
    ["yanğın hadisəsi", "yanğın hadisəsinə görə yol bağlanıb"],
    ["bağlı qapı", "bağlı qapıdan içəri keçə bilmədilər"],
    ["radiasiya", "radiasiyanın səviyyəsi normadadır"],
    ["Baku Electronics", "Baku Electronicsdə endirim"],
    ["Araz market", "ARAZ MARKETDƏ YENİ İLƏ ÖZƏL"],
  ])("finds «%s» in «%s»", (value, text) => {
    expect(decide(value, text)).toBe("ACCEPTED")
  })

  it("does not take a longer or a short word for it", () => {
    expect(decide("bağlı qapı", "bağlı qapıçı")).not.toBe("ACCEPTED")
    expect(decide("Oba market", "oba marketing")).not.toBe("ACCEPTED")
    expect(decide("Bravo", "bravodan")).not.toBe("ACCEPTED")
    expect(decide("radiasiya", "radiasiyadan", { kind: "HANDLE" })).not.toBe("ACCEPTED")
  })

  it("an excluded phrase still excludes only itself", () => {
    expect(decide("dəm qazı", "dəm qazı və reklam bölməsindən", { exclusions: ["reklam bölməsi"] })).toBe("ACCEPTED")
    expect(decide("dəm qazı", "dəm qazı və reklam bölməsi", { exclusions: ["reklam bölməsi"] })).toBe("REJECTED")
  })
})
