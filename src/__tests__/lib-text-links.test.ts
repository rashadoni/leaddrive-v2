/**
 * What counts as a link in a task's text (lib/text-links.ts; client of Zeytun via the owner,
 * 2026-12-15: «в задачах, которые пишут, при открытии не бывают гиперссылкой»). The texts are the
 * shapes Zeytun writes: Azerbaijani sentences with an address at the end, a Figma or Drive link,
 * the site without «https», an e-mail, file names that must stay words.
 */
import { describe, expect, it } from "vitest"
import { findTextLinks } from "@/lib/text-links"

const links = (text: string) => findTextLinks(text).map((link) => [link.text, link.href])

describe("the links in a task's text", () => {
  it("takes an address with https, without the full stop that ends the sentence", () => {
    expect(links("Baxın: https://zeytun.az/kampaniya?id=5.")).toEqual([["https://zeytun.az/kampaniya?id=5", "https://zeytun.az/kampaniya?id=5"]])
    expect(links("https://www.figma.com/design/AbC123/Zeytun-Banner?node-id=1-2&t=xyz")).toEqual([
      ["https://www.figma.com/design/AbC123/Zeytun-Banner?node-id=1-2&t=xyz", "https://www.figma.com/design/AbC123/Zeytun-Banner?node-id=1-2&t=xyz"],
    ])
    // Written straight after a colon, without a space.
    expect(links("Link:https://drive.google.com/file/d/1AbC/view")).toEqual([["https://drive.google.com/file/d/1AbC/view", "https://drive.google.com/file/d/1AbC/view"]])
  })

  it("keeps the bracket the address opened and leaves the one around it", () => {
    expect(links("(https://az.wikipedia.org/wiki/Bakı_(şəhər))")).toEqual([["https://az.wikipedia.org/wiki/Bakı_(şəhər)", "https://az.wikipedia.org/wiki/Bakı_(şəhər)"]])
    expect(links("(bax: zeytun.az)")).toEqual([["zeytun.az", "https://zeytun.az"]])
    expect(links("«https://t.me/zeytun»")).toEqual([["https://t.me/zeytun", "https://t.me/zeytun"]])
  })

  it("opens www, a bare site and its page as https, and an e-mail as mail", () => {
    expect(links("Sayt www.pharmastore.az, instagram.com/zeytun_pharma və e-poçt info@zeytunpharma.az")).toEqual([
      ["www.pharmastore.az", "https://www.pharmastore.az"],
      ["instagram.com/zeytun_pharma", "https://instagram.com/zeytun_pharma"],
      ["info@zeytunpharma.az", "mailto:info@zeytunpharma.az"],
    ])
    expect(links("@Sabina Hasanova bax zeytun.az/ru/")).toEqual([["zeytun.az/ru/", "https://zeytun.az/ru/"]])
  })

  it("leaves file names, versions, numbers and initials as words", () => {
    expect(links("banner.png, fayl.pdf, v1.2.3, 1.5 manat, Ə.Əliyev, Hesabat.xlsx")).toEqual([])
  })

  it("never makes a link of what would run code or of an address with nothing in it", () => {
    expect(links("javascript:alert(1)")).toEqual([])
    expect(links("http:// və https://")).toEqual([])
    expect(links("")).toEqual([])
  })

  it("says where each one stands in the text", () => {
    const text = "1. Banner — https://t.me/zeytun\n2. Sayt: zeytun.az"
    for (const link of findTextLinks(text)) expect(text.slice(link.start, link.end)).toBe(link.text)
    expect(findTextLinks(text)).toHaveLength(2)
  })
})
