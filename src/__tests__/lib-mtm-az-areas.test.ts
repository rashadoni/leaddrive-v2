import { describe, expect, it } from "vitest"
import { AZ_AREAS, areaFacets, azAreasIn, findAzArea, foldAreaText } from "@/lib/mtm/az-areas"

/**
 * The cities and districts behind «Şəhər və ya rayon» (owner 2026-12-25: a
 * choice from the districts there are, and the whole list of regions).
 */
describe("the list of Azerbaijan's areas", () => {
  it("holds Baku's twelve districts, the cities and every district, each once", () => {
    expect(AZ_AREAS.filter((area) => area.kind === "bakuDistrict")).toHaveLength(12)
    const names = AZ_AREAS.map((area) => foldAreaText(area.name))
    expect(new Set(names).size).toBe(names.length)
    for (const name of ["Bakı", "Gəncə", "Sumqayıt", "Yasamal", "Xətai", "Quba", "Qubadlı", "Şərur", "İsmayıllı", "Xırdalan"]) {
      expect(findAzArea(name)?.name).toBe(name)
    }
    expect(AZ_AREAS.length).toBeGreaterThanOrEqual(85)
  })

  it("finds an area however its name was written", () => {
    expect(findAzArea("xetai")?.name).toBe("Xətai")
    expect(findAzArea("  YASAMAL ")?.name).toBe("Yasamal")
    expect(findAzArea("ismayilli")?.name).toBe("İsmayıllı")
    expect(findAzArea("Yasamal küçəsi")).toBeNull()
  })

  it("reads the areas out of what a person typed", () => {
    expect(azAreasIn("Bakı ş., Yasamal r-nu").map((area) => area.name)).toEqual(["Bakı", "Yasamal"])
    expect(azAreasIn("Ясамальский район").map((area) => area.name)).toEqual(["Yasamal"])
    expect(azAreasIn("Насиминский р-н").map((area) => area.name)).toEqual(["Nəsimi"])
    expect(azAreasIn("Qubadlı").map((area) => area.name)).toEqual(["Qubadlı"])
    expect(azAreasIn("Qubada").map((area) => area.name)).toEqual(["Quba"])
    // A settlement that only begins with a name is not that name.
    expect(azAreasIn("Bakıxanov")).toEqual([])
  })

  it("offers the areas clients are in, and keeps what names no area as written", () => {
    expect(areaFacets(["Yasamal r.", "Bakı", "Ясамальский р-н", "Bakıxanov", "bakıxanov", "", null, "12"])).toEqual({
      known: ["Bakı", "Yasamal"],
      other: ["Bakıxanov"],
    })
  })
})
