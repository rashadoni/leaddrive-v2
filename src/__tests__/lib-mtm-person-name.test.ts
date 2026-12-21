import { describe, expect, it } from "vitest"
import { composePersonName, personNameContains, splitPersonName } from "@/lib/mtm/person-name"

describe("a client's name is «Name Surname»", () => {
  it("is composed name first, without the dash of a missing surname", () => {
    expect(composePersonName({ firstName: "Rəna", lastName: "Abbasova" })).toBe("Rəna Abbasova")
    expect(composePersonName({ firstName: "Aytən", lastName: "—", middleName: " " })).toBe("Aytən")
  })

  it.each([
    ["Rəna Abbasova", "Rəna", "Abbasova"],
    ["Abbasova Rəna", "Rəna", "Abbasova"],
    ["Salmanzadə Emin", "Emin", "Salmanzadə"],
    ["Kuliyeva Ramilə Rauf", "Ramilə Rauf", "Kuliyeva"],
    // Both words read as surnames, or neither does: the order stays as written.
    ["Əliyev Məmmədov", "Əliyev", "Məmmədov"],
    ["Leyli Vəli", "Leyli", "Vəli"],
    ["Eva Novak", "Eva", "Novak"],
    ["Aytən", "Aytən", ""],
  ])("reads «%s»", (value, firstName, lastName) => {
    expect(splitPersonName(value)).toEqual({ firstName, lastName })
  })

  it("is searched by its words, in either order", () => {
    expect(personNameContains("Rəna")).toEqual({ displayName: { contains: "Rəna", mode: "insensitive" } })
    expect(personNameContains("Abbasova  Rəna")).toEqual({ AND: [
      { displayName: { contains: "Abbasova", mode: "insensitive" } },
      { displayName: { contains: "Rəna", mode: "insensitive" } },
    ] })
  })
})
