import { describe, expect, it } from "vitest"
import { shownStage, stagesNamed } from "@/lib/ai/stage-labels"

describe("deal stages as the board names them", () => {
  it("names a default stage in the question's language, a custom one by its own name", () => {
    expect(shownStage("PROPOSAL", "Proposal", "az")).toBe("Təklif")
    expect(shownStage("PROPOSAL", "Proposal", "ru")).toBe("Предложение")
    expect(shownStage("QUALIFIED", "Qualified", "en")).toBe("Qualified")
    expect(shownStage("DEMO_GIVEN", "Demo keçirildi", "ru")).toBe("Demo keçirildi")
  })

  it("finds the stored stage a board label of any language means", () => {
    expect(stagesNamed("Təklif")).toEqual(["PROPOSAL"])
    expect(stagesNamed("предложение")).toEqual(["PROPOSAL"])
    expect(stagesNamed("Danışıqlar")).toEqual(["NEGOTIATION"])
    expect(stagesNamed("Demo keçirildi")).toEqual([])
  })
})
