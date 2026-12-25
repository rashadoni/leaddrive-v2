import { describe, expect, it } from "vitest"
import { brandWords, distinct, notWords, readPage, searchOf } from "@/lib/social/brands/model"

const alias = (kind: string, value: string, isNegative = false) => ({ kind, value, isNegative })

describe("the words of a brand", () => {
  it("are read in the order they are searched, one per spelling, a tag only when nobody writes it as a word", () => {
    const search = { topics: ["Araz Market"], keywords: ["Араз Маркет"], hashtags: ["arazmarket", "arazendirim"] }
    const aliases = [alias("NAME", "Araz"), alias("HASHTAG", "arazmarket"), alias("DOMAIN", "araz.example"), alias("CONTEXT", "mağaza"), alias("NEGATIVE", "Araz çayı", true)]
    expect(brandWords("Araz Market", aliases, search)).toEqual(["Araz Market", "Араз Маркет", "Araz", "#arazendirim"])
    expect(notWords(aliases, ["araz çayı", "futbol"])).toEqual(["Araz çayı", "futbol"])
  })

  it("are searched as listed; a removed one leaves with its tag, the name is always there", () => {
    const before = { topics: ["Araz Market"], keywords: ["ArazMarket", "Köhnə Ad"], hashtags: ["arazmarket", "köhnəad"] }
    expect(searchOf("Araz", ["Araz Market", "#endirim"], before)).toEqual({ topics: [], keywords: ["Araz Market", "Araz", "ArazMarket"], hashtags: ["endirim", "arazmarket"] })
  })

  it("empty signs are not a word", () => expect(distinct([" ", "!!", "A b", "a-B"])).toEqual(["A b"]))
})

it("reads the address of a page as people paste it", () => {
  expect(readPage("www.instagram.com/numune/?hl=az")).toEqual({ place: "instagram", url: "https://www.instagram.com/numune" })
  expect(readPage("https://m.facebook.com/numune")?.place).toBe("facebook")
  expect(readPage("https://facebook.com/profile.php?id=100&x=1")?.url).toBe("https://facebook.com/profile.php?id=100")
  expect(readPage("numune.az")).toEqual({ place: "web", url: "https://numune.az" })
  for (const wrong of ["", "söz", "iki söz.az", "https://instagram.com/", "https://a:b@site.az"]) expect(readPage(wrong), wrong).toBeNull()
})
