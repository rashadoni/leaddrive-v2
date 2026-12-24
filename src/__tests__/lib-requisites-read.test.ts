/**
 * «Реквизиты из файла» (owner 2026-12-04): what a value read from the client's file must pass before the sheet offers
 * it, and how the file is laid over a form. Pure functions, real values (invented companies and banks).
 */
import { describe, expect, it } from "vitest"
import { accountBank, checkRead, compareRequisites, ibanValid, normaliseRead, takenValues, type ReadValues } from "@/lib/clm/requisites-read"

const GOOD = "AZ98NUMU00000000001234567890"
const CORR = "AZ03NABZ01350100000000099944"

describe("an account's check digits", () => {
  it("hold for a real-shaped Azerbaijani account, written with or without spaces", () => {
    expect(ibanValid(GOOD)).toBe(true)
    expect(ibanValid("AZ98 NUMU 0000 0000 0012 3456 7890")).toBe(true)
    expect(ibanValid(CORR)).toBe(true)
  })

  it("fail on one wrong digit, on two swapped digits, and on an account of the wrong length", () => {
    expect(ibanValid("AZ03NABZ01350100000000099945")).toBe(false)
    expect(ibanValid("AZ98NUMU00000000001234567809")).toBe(false)
    expect(ibanValid("AZ98NUMU0000000000123456789")).toBe(false)
    expect(ibanValid("")).toBe(false)
  })

  it("the bank inside the account is the four letters after the check digits", () => {
    expect(accountBank(GOOD)).toBe("NUMU")
    expect(accountBank("12345")).toBeNull()
  })
})

describe("a value as the card keeps it", () => {
  it("an account and a SWIFT lose their spaces and are written in capitals; text keeps its words", () => {
    expect(normaliseRead("bankAccount", "az98 numu 0000 0000 0012 3456 7890")).toBe(GOOD)
    expect(normaliseRead("bankSwift", "numu az22")).toBe("NUMUAZ22")
    expect(normaliseRead("address", "  Bakı,   Nəsimi r.  ")).toBe("Bakı, Nəsimi r.")
    expect(normaliseRead("name", 42)).toBeNull()
    // The document's own label is not a part of the name; a name that only begins alike is left alone.
    expect(normaliseRead("name", "Tərəf: Dağ Çeşməsi Nümunə MMC")).toBe("Dağ Çeşməsi Nümunə MMC")
    expect(normaliseRead("name", "Adil Nümunə MMC")).toBe("Adil Nümunə MMC")
    expect(normaliseRead("name", "   ")).toBeNull()
  })
})

describe("checking what the reader returned", () => {
  const read: ReadValues = { voen: "1400000123", bankAccount: GOOD, bankCorrAccount: "AZ03NABZ01350100000000099945", bankCode: "505000", bankSwift: "NUMUAZ22" }

  it("an account with failing check digits and a field in a wrong form are problems, the rest is fine", () => {
    const checks = checkRead({ ...read, bankVoen: "12345" }, null)
    expect(checks).toMatchObject({ voen: "ok", bankAccount: "ok", bankCorrAccount: "checksum", bankCode: "ok", bankSwift: "ok", bankVoen: "format" })
  })

  it("from text, a value the text does not hold is not offered — however the text spaces it", () => {
    const text = "Rekvizitlər: VÖEN 1400 000 123\nH/h AZ98 NUMU 0000 0000 0012 3456 7890\nKod: 505000"
    const checks = checkRead({ voen: "1400000123", bankAccount: GOOD, bankCode: "505001" }, text)
    expect(checks).toEqual({ voen: "ok", bankAccount: "ok", bankCode: "unseen" })
  })
})

describe("the file laid over a form", () => {
  const fields = ["name", "voen", "address", "director", "bankName", "bankAccount", "bankSwift", "bankCorrAccount", "phone"] as const
  const current = { name: "«Xəzər Logistika» MMC", voen: "1400000123", address: "Bakı, Nümunə pr. 21", director: "Rəna Məmmədova", bankName: "«Nümunə Bank» ASC", bankAccount: "AZ70NUMU00000000000000000021" }
  const read: ReadValues = {
    name: "«XƏZƏR LOGİSTİKA» MMC",
    voen: "1400000123",
    address: "Bakı, Nümunə pr. 25",
    director: "Elnur Həsənov",
    bankName: "«Nümunə Bank» ASC, «Mərkəz» filialı",
    bankAccount: GOOD,
    bankSwift: "NUMUAZ22",
    bankCorrAccount: "AZ03NABZ01350100000000099945",
  }

  it("changes, problems, the same and what the file does not name — each in its place", () => {
    const out = compareRequisites(fields, current, read, checkRead(read, null), "pdf", { name: "«Xəzər Logistika» MMC", address: "Bakı, Nümunə pr. 25", director: "Elnur Həsənov" })
    expect(out.same.map((r) => r.field)).toEqual(["name", "voen"])
    expect(out.change.map((r) => [r.field, r.why, r.take])).toEqual([
      ["address", "register", true],
      ["director", "register", true],
      ["bankName", "noRegister", true],
      ["bankAccount", "checksum", true],
      ["bankSwift", "sameBank", true],
    ])
    expect(out.broken).toEqual([{ field: "bankCorrAccount", was: "", now: "AZ03NABZ01350100000000099945", problem: "checksum" }])
    expect(out.missing).toEqual(["phone"])
    expect(out.otherCompany).toBeNull()
  })

  it("a director the register names otherwise is ticked, and taken in the register's spelling unless the file's is picked", () => {
    // owner 2026-12-08: left unticked, the name, the address and the director were the fields «Fayldan» never filled
    const out = compareRequisites(fields, current, read, checkRead(read, null), "pdf", { director: "Aydın Quliyev" })
    expect(out.change.find((r) => r.field === "director")).toMatchObject({ why: "registerDiffers", register: "Aydın Quliyev", now: "Elnur Həsənov", take: true })
    expect(takenValues(out.change, new Set(["director"]))).toEqual({ director: "Aydın Quliyev" })
    expect(takenValues(out.change, new Set(["director"]), new Set(["director"]))).toEqual({ director: "Elnur Həsənov" })
  })

  it("the register and the file differing only in quotes and dots name the same thing", () => {
    const quoted = { ...read, name: "“FANUM” MMC", address: "Bakı ş., Nobel pr. 25" }
    const out = compareRequisites(["name", "address"], {}, quoted, checkRead(quoted, null), "pdf", { name: '"FANUM" MMC', address: "Bakı ş, Nobel pr 25" })
    expect(out.change.map((r) => [r.field, r.why])).toEqual([["name", "register"], ["address", "register"]])
  })

  it("read from a picture with nothing else to hold it against, the value says so", () => {
    const out = compareRequisites(["phone"], {}, { phone: "+994 12 555 00 00" }, { phone: "ok" }, "image", null)
    expect(out.change[0]).toMatchObject({ why: "picture", take: true })
  })

  it("another company's file: its VÖEN differs from the form's, nothing is ticked", () => {
    const other = { ...read, voen: "1300000789" }
    const out = compareRequisites(fields, current, other, checkRead(other, null), "pdf", null)
    expect(out.otherCompany).toEqual({ file: "1300000789", ours: "1400000123" })
    expect(out.change.every((r) => !r.take)).toBe(true)
  })

  it("only the ticked changes go into the form", () => {
    const out = compareRequisites(fields, current, read, checkRead(read, null), "pdf", null)
    expect(takenValues(out.change, new Set(["bankAccount", "director"]))).toEqual({ director: "Elnur Həsənov", bankAccount: GOOD })
  })
})
