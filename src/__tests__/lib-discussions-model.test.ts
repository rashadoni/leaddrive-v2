/** What the server and the panel of «Müzakirə» agree on (src/lib/discussions/model.ts). */
import { describe, expect, it } from "vitest"
import { calledInDiscussion, discussionFileType, discussionNoticeUrl, excerpt, fileRefusal, DISCUSSION_FILE_MAX, mentionPieces } from "@/lib/discussions/model"

describe("the address a notification opens", () => {
  it("opens the card on the message that called, or on what is new", () => {
    expect(discussionNoticeUrl("deal_discussion", "d1:m9")).toBe("/deals/d1?talk=m9")
    expect(discussionNoticeUrl("contract_discussion", "c1")).toBe("/contracts/c1?talk=open")
    expect(discussionNoticeUrl("deal", "d1")).toBeNull()
  })
  it("knows a row that calls this very person from a row that only says there is something new", () => {
    expect(calledInDiscussion("deal_discussion", "d1:m9")).toBe("deal.discussion_mention")
    expect(calledInDiscussion("deal_discussion", "d1")).toBeNull()
    expect(calledInDiscussion("contract", "c1:m1")).toBeNull()
  })
})

describe("names called in a message", () => {
  const people = [{ id: "1", name: "Leyla" }, { id: "2", name: "Leyla Əliyeva" }]
  it("marks the longest name, and loses no letter of the text", () => {
    const text = "Salam @Leyla Əliyeva, @Leyla və @Tural"
    const pieces = mentionPieces(text, people)
    expect(pieces.filter((piece) => piece.mention).map((piece) => piece.text)).toEqual(["@Leyla Əliyeva", "@Leyla"])
    expect(pieces.map((piece) => piece.text).join("")).toBe(text)
  })
  it("marks nothing the message did not really call", () => {
    expect(mentionPieces("@Tural bax", [])).toEqual([{ text: "@Tural bax", mention: false }])
  })
})

describe("files", () => {
  it("goes by the name, and refuses before a byte leaves the computer", () => {
    expect(discussionFileType("Smeta.V2.PDF")).toEqual({ extension: "pdf", mimeType: "application/pdf" })
    expect(fileRefusal({ name: "a.exe", size: 5 })).toBe("type")
    expect(fileRefusal({ name: "pdf", size: 5 })).toBe("type")
    expect(fileRefusal({ name: "a.pdf", size: 0 })).toBe("empty")
    expect(fileRefusal({ name: "a.pdf", size: DISCUSSION_FILE_MAX + 1 })).toBe("too_big")
    expect(fileRefusal({ name: "a.pdf", size: DISCUSSION_FILE_MAX })).toBeNull()
  })
})

it("a quote is one line", () => {
  expect(excerpt("bir\n\n  iki")).toBe("bir iki")
  expect(excerpt("a".repeat(200), 10)).toBe(`${"a".repeat(9)}…`)
})
