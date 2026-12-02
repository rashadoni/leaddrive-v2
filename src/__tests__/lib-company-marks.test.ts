/**
 * The company's stamp and signatures and who signs (owner 2026-12-02, mock «Печать и подпись на письмах клиенту»,
 * «Давай»): what the settings page may send for a picture and what it means, which bytes count as a picture, and
 * whose name and title the papers carry. Names invented.
 */
import { describe, it, expect } from "vitest"
import { MARK_MAX_BYTES, MARK_ROUTE, markChangeOf, markDataUrl, markImageFromDataUrl, markUrl } from "@/lib/company-marks"
import { actSigner, companySigner } from "@/lib/company-signer"

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGOQsznxnwEEYAwAK7kEQ+qezooAAAAASUVORK5CYII=", "base64")
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
const dataUrl = (type: string, bytes: Buffer) => `data:image/${type};base64,${bytes.toString("base64")}`

describe("a picture is its bytes, not what it says it is", () => {
  it("PNG and JPEG are taken; their type comes from the bytes", () => {
    expect(markImageFromDataUrl(dataUrl("png", PNG))).toEqual({ bytes: PNG, type: "png" })
    // a JPEG sent as «png» is a JPEG
    expect(markImageFromDataUrl(dataUrl("png", JPEG))).toEqual({ bytes: JPEG, type: "jpeg" })
    expect(markImageFromDataUrl(dataUrl("jpg", JPEG))).toMatchObject({ type: "jpeg" })
  })

  it("anything else is refused: another format, text dressed as a picture, an SVG, a picture over 2 MB", () => {
    expect(markImageFromDataUrl(dataUrl("png", Buffer.from("GIF89a....")))).toBe("MARK_INVALID")
    expect(markImageFromDataUrl(dataUrl("png", Buffer.from("<script>alert(1)</script>")))).toBe("MARK_INVALID")
    expect(markImageFromDataUrl(`data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`)).toBe("MARK_INVALID")
    expect(markImageFromDataUrl("https://example.test/stamp.png")).toBe("MARK_INVALID")
    const big = Buffer.concat([PNG, Buffer.alloc(MARK_MAX_BYTES)])
    expect(markImageFromDataUrl(dataUrl("png", big))).toBe("MARK_TOO_LARGE")
  })

  it("a picture goes back to the page as a data URL the same bytes make", () => {
    expect(markImageFromDataUrl(markDataUrl({ bytes: PNG, type: "png" }))).toEqual({ bytes: PNG, type: "png" })
  })
})

describe("what the page asked for one picture", () => {
  it("nothing or its own address back — keep; an empty string — take it away; a picture — a new one", () => {
    expect(markChangeOf("stamp", undefined)).toEqual({ kind: "stamp", action: "keep" })
    expect(markChangeOf("stamp", null)).toEqual({ kind: "stamp", action: "keep" })
    expect(markChangeOf("stamp", markUrl("stamp", "org-1/stamp-0123456789abcdef.png"))).toEqual({ kind: "stamp", action: "keep" })
    expect(markChangeOf("signature", "")).toEqual({ kind: "signature", action: "remove" })
    expect(markChangeOf("signature", dataUrl("png", PNG))).toEqual({ kind: "signature", action: "replace", image: { bytes: PNG, type: "png" } })
  })

  it("another picture's address, a foreign link or a broken picture is refused — a typo never empties a stamp", () => {
    expect(markChangeOf("stamp", `${MARK_ROUTE}/signature?v=0123456789`)).toBe("MARK_INVALID")
    expect(markChangeOf("stamp", "https://example.test/stamp.png")).toBe("MARK_INVALID")
    expect(markChangeOf("stamp", "/uploads/stamp.png")).toBe("MARK_INVALID")
    expect(markChangeOf("stamp", dataUrl("png", Buffer.from("not a picture")))).toBe("MARK_INVALID")
    expect(markChangeOf("stamp", 42)).toBe("MARK_INVALID")
  })

  it("the address changes with the file, so a browser never shows the old picture", () => {
    expect(markUrl("stamp", "org-1/stamp-0123456789abcdef.png")).not.toBe(markUrl("stamp", "org-1/stamp-fedcba9876543210.png"))
    expect(markUrl("stamp", "org-1/stamp-0123456789abcdef.png")).toMatch(new RegExp(`^${MARK_ROUTE}/stamp\\?v=[0-9a-f]{10}$`))
  })
})

describe("who signs", () => {
  it("the page's signer; an older save known only as the director; a cleared name stays cleared", () => {
    expect(companySigner({ signerName: " Aytən Quliyeva ", signerTitle: "Direktor", directorName: "Köhnə Ad" })).toEqual({ name: "Aytən Quliyeva", title: "Direktor" })
    expect(companySigner({ directorName: "Köhnə Ad", directorTitle: "Baş direktor" })).toEqual({ name: "Köhnə Ad", title: "Baş direktor" })
    expect(companySigner({ signerName: "", directorName: "Köhnə Ad" })).toEqual({ name: null, title: null })
    expect(companySigner(null)).toEqual({ name: null, title: null })
  })

  it("an act has its own signer when one is named, else the company's", () => {
    const settings = { signerName: "Aytən Quliyeva", signerTitle: "Direktor" }
    expect(actSigner({ ...settings, actSignerName: "Elvin Məmmədov", actSignerTitle: "Satış rəhbəri" })).toEqual({ name: "Elvin Məmmədov", title: "Satış rəhbəri" })
    expect(actSigner({ ...settings, actSignerName: "  " })).toEqual({ name: "Aytən Quliyeva", title: "Direktor" })
  })
})
