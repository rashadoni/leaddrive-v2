import { describe, expect, it } from "vitest"
import { contactRequestHash, rankContactDuplicates, splitContactName } from "@/lib/mtm/contact-create-request"

describe("contact create request helpers", () => {
  it("finds name and normalized-phone duplicates", () => {
    expect(rankContactDuplicates(
      { displayName: " Dr  Aydin Aliyev ", phone: "+994 50 111 22 33" },
      [
        { id: "c1", displayName: "dr aydin aliyev", phone: "0501112233" },
        { id: "c2", displayName: "Other", phone: "+994501112233" },
        { id: "c3", displayName: "Unrelated", phone: "123" },
      ],
    )).toEqual([
      expect.objectContaining({ id: "c1", exact: true, reasons: ["NAME", "PHONE"] }),
      expect.objectContaining({ id: "c2", exact: false, reasons: ["PHONE"] }),
    ])
  })

  it("splits the simple mobile full-name field without losing a one-word name", () => {
    expect(splitContactName("Aydin Aliyev")).toEqual({ firstName: "Aydin", lastName: "Aliyev" })
    expect(splitContactName("Aydin")).toEqual({ firstName: "Aydin", lastName: "—" })
    // An agent types the surname first as often as not (Zeytun, 2026-12).
    expect(splitContactName("Abbasova Ülviyyə")).toEqual({ firstName: "Ülviyyə", lastName: "Abbasova" })
  })

  it("knows the same doctor written in the other order", () => {
    expect(rankContactDuplicates({ displayName: "Abbasova Rəna" }, [{ id: "c1", displayName: "Rəna Abbasova" }]))
      .toEqual([expect.objectContaining({ id: "c1", exact: true })])
  })

  // Zeytun, 2026-12-24: «Aynur Məmmədova, terapevt» was held back by a
  // gastroenterologist of the same name.
  it("does not call a namesake of another specialty the same doctor — but still names her", () => {
    const base = [
      { id: "gastro", displayName: "Aynur Məmmədova", specialtyName: "Qastroenteroloq" },
      { id: "same", displayName: "Aynur Məmmədova", specialtyName: "Terapevt" },
      { id: "unknown", displayName: "Aynur Məmmədova", specialtyName: null },
    ]
    expect(rankContactDuplicates({ displayName: "Məmmədova Aynur", specialtyName: "terapevt" }, base)).toEqual([
      expect.objectContaining({ id: "gastro", exact: false }),
      expect.objectContaining({ id: "same", exact: true }),
      expect.objectContaining({ id: "unknown", exact: true }),
    ])
    expect(rankContactDuplicates({ displayName: "Aynur Məmmədova" }, base).every((match) => match.exact)).toBe(true)
  })

  it("shows a doctor whose name differs by a patronymic as similar, never the same", () => {
    expect(rankContactDuplicates({ displayName: "Məmmədova Ülviyyə" }, [
      { id: "with", displayName: "Ülviyyə Məmmədova Əli qızı" },
      { id: "other", displayName: "Ülviyyə Həsənova" },
    ])).toEqual([expect.objectContaining({ id: "with", exact: false, reasons: ["NAME"] })])
    expect(rankContactDuplicates({ displayName: "Ülviyyə Məmmədova Əli qızı" }, [{ id: "without", displayName: "Ülviyyə Məmmədova" }]))
      .toEqual([expect.objectContaining({ id: "without", exact: false })])
  })

  it("hashes the reviewed payload deterministically", () => {
    const payload = { displayName: "Aydin", clinicName: "Clinic" }
    expect(contactRequestHash(payload)).toBe(contactRequestHash(payload))
    expect(contactRequestHash(payload)).not.toBe(contactRequestHash({ ...payload, clinicName: "Other" }))
  })
})
