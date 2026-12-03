/**
 * A private person as the other side of a contract (owner 2026-12-02, mock «Договор с физлицом по FİN»):
 * the document as it is checked and kept (src/lib/contacts/person-document.ts), and every ready-made text built by
 * the real wizard for a person, in both answers to its role tick — read as a person would: no blank, no field in
 * braces, nobody «in the person of» the person, the requisites with the FİN and the document.
 *
 * The people and numbers are invented.
 */
import { describe, expect, it } from "vitest"
import { BLANK, counterpartyParty, namesCompanySigner, wizardText } from "@/lib/clm/contract-wizard"
import { partyIntro, standardValues, type ContractParty } from "@/lib/clm/standard-fields"
import { STARTER_TEMPLATES, starterAsWizardTemplate, starterByKey, starterCard } from "@/lib/clm/starter-templates"
import {
  maskedFin,
  maskedPersonDocument,
  normaliseFin,
  personDocumentInput,
  personDocumentOf,
  personIntro,
  personRequisiteLines,
  readPersonDocument,
  type PersonDocument,
} from "@/lib/contacts/person-document"

const noBank = { bankName: null, bankCode: null, bankSwift: null, bankAccount: null, bankVoen: null, bankCorrAccount: null }
const our: ContractParty = { name: "«Nümunə» MMC", voen: "1402578361", address: "Bakı, Nəsimi r.", director: "Elvin Məmmədov", bank: noBank }

const kamran: PersonDocument = {
  legalName: "Əliyev Kamran Rauf oğlu",
  kind: "id_card",
  fin: "5JK2P7Q",
  number: "AA 1234567",
  issuedAt: "2022-03-14",
  issuedBy: "ASAN xidmət",
  country: null,
  address: "Bakı şəh., Nəsimi r-nu, Nümunə küç. 12, m. 45",
  bank: noBank,
}
const PHONE = "+994 50 123 45 67"
const person = counterpartyParty({ voen: null, name: kamran.legalName, address: null, director: null, bank: noBank, saveBank: false, person: { document: kamran, phone: PHONE } })
const INTRO = "fiziki şəxs Əliyev Kamran Rauf oğlu (FİN: 5JK2P7Q, şəxsiyyət vəsiqəsi: AA 1234567, 14.03.2022 tarixində ASAN xidmət tərəfindən verilib)"

const parse = (input: unknown) => personDocumentInput.parse(input)

describe("the person's document", () => {
  it("a FİN is seven Latin letters and digits, written as on the card", () => {
    expect(normaliseFin(" 5jk 2p7q ")).toBe("5JK2P7Q")
    expect(normaliseFin("5JK2P7")).toBeNull()
    expect(normaliseFin("5JK2P7QX")).toBeNull()
    expect(normaliseFin("5ЈК2Р7Q")).toBeNull() // Cyrillic look-alikes are not Latin letters
    expect(normaliseFin(7)).toBeNull()
    expect(maskedFin("5JK2P7Q")).toBe("••••P7Q")
    expect(maskedFin(null)).toBeNull()
  })

  it("an ID card or a residence permit needs its FİN; a foreign passport may have none, and keeps its country", () => {
    expect(personDocumentOf(parse({ legalName: "X", kind: "id_card" }))).toEqual({ ok: false, problem: "FIN_REQUIRED" })
    expect(personDocumentOf(parse({ legalName: "X", kind: "residence_permit", fin: "12345" }))).toEqual({ ok: false, problem: "FIN_INVALID" })
    const passport = personDocumentOf(parse({ legalName: "John Doe", kind: "passport", number: "C01X00T47", country: "Germany" }))
    expect(passport).toMatchObject({ ok: true, document: { fin: null, country: "Germany" } })
    // a country typed for an ID card is not the document's
    const card = personDocumentOf(parse({ legalName: "X", kind: "id_card", fin: "5jk2p7q", country: "Germany" }))
    expect(card).toMatchObject({ ok: true, document: { fin: "5JK2P7Q", country: null } })
  })

  it("an issue date is a real day, and not a day still to come", () => {
    const today = new Date("2026-12-02T10:00:00.000Z")
    expect(personDocumentOf(parse({ legalName: "X", fin: "5JK2P7Q", issuedAt: "2026-02-30" }), today)).toEqual({ ok: false, problem: "ISSUED_NOT_A_DAY" })
    expect(personDocumentOf(parse({ legalName: "X", fin: "5JK2P7Q", issuedAt: "2026-12-03" }), today)).toEqual({ ok: false, problem: "ISSUED_IN_FUTURE" })
    expect(personDocumentOf(parse({ legalName: "X", fin: "5JK2P7Q", issuedAt: "2026-12-02" }), today).ok).toBe(true)
  })

  it("reads back as it was kept; anything else is no document, never half a person", () => {
    expect(readPersonDocument(JSON.parse(JSON.stringify(kamran)))).toEqual(kamran)
    // a document kept years ago is read back whatever today is
    expect(readPersonDocument({ ...kamran, issuedAt: "1999-01-01" })?.issuedAt).toBe("1999-01-01")
    expect(readPersonDocument({ legalName: "", kind: "id_card", fin: "5JK2P7Q" })).toBeNull()
    expect(readPersonDocument({ legalName: "X", kind: "id_card", fin: "bad" })).toBeNull()
    expect(readPersonDocument("5JK2P7Q")).toBeNull()
    expect(readPersonDocument(null)).toBeNull()
  })

  it("someone who only reads contacts sees the name, the kind and the FİN's last three signs", () => {
    expect(maskedPersonDocument(kamran)).toEqual({ legalName: kamran.legalName, kind: "id_card", fin: "••••P7Q" })
  })

  it("the contract names the person with what they gave, and leaves out what they did not", () => {
    expect(personIntro(kamran, "az")).toBe(INTRO)
    expect(personIntro(kamran, "ru")).toBe("физическое лицо Əliyev Kamran Rauf oğlu (FİN: 5JK2P7Q, удостоверение личности: AA 1234567, выдано 14.03.2022, ASAN xidmət)")
    expect(personIntro(kamran, "en")).toBe("individual Əliyev Kamran Rauf oğlu (FİN: 5JK2P7Q, identity card: AA 1234567, issued on 14.03.2022 by ASAN xidmət)")
    expect(personIntro({ ...kamran, number: null, issuedAt: null, issuedBy: null }, "az")).toBe("fiziki şəxs Əliyev Kamran Rauf oğlu (FİN: 5JK2P7Q)")
    const passport: PersonDocument = { ...kamran, legalName: "John Doe", kind: "passport", fin: null, number: "C01X00T47", country: "Germany", issuedAt: null, issuedBy: null }
    expect(personIntro(passport, "az")).toBe("fiziki şəxs John Doe (pasport: C01X00T47 (Germany))")
    expect(personRequisiteLines(kamran, PHONE, "az")).toEqual([
      "FİN: 5JK2P7Q",
      "Şəxsiyyət vəsiqəsi: AA 1234567, 14.03.2022 tarixində ASAN xidmət tərəfindən verilib",
      "Qeydiyyat ünvanı: Bakı şəh., Nəsimi r-nu, Nümunə küç. 12, m. 45",
      "Telefon: +994 50 123 45 67",
    ])
    expect(personRequisiteLines({ ...kamran, number: null, address: null }, null, "az")).toEqual(["FİN: 5JK2P7Q"])
  })
})

describe("the opening's fields", () => {
  it("a company is named with who signs for it, a person as a private person and nobody «in the person of» them", () => {
    expect(partyIntro(our)).toBe("«Nümunə» MMC, səlahiyyətli nümayəndəsi Elvin Məmmədov şəxsində")
    expect(partyIntro(our, "ru")).toBe("«Nümunə» MMC, в лице Elvin Məmmədov")
    expect(partyIntro({ ...our, director: null })).toBe("«Nümunə» MMC")
    expect(partyIntro(person)).toBe(INTRO)
    const values = standardValues({ our, counterparty: person, date: new Date("2026-12-02T00:00:00.000Z"), amount: null, currency: null })
    expect(values).toMatchObject({
      counterparty_intro: INTRO,
      counterparty_named: INTRO,
      counterparty_represented: "",
      counterparty_fin: "5JK2P7Q",
      our_named: "«Nümunə» MMC",
      our_represented: ", səlahiyyətli nümayəndəsi Elvin Məmmədov şəxsində",
    })
    // a company has no FİN, and one that names no signer has no «in the person of» to fill — the template asks
    const company = standardValues({ our, counterparty: { ...our, name: "«Kaspi» MMC", director: null }, date: new Date(), amount: null, currency: null })
    expect(company).not.toHaveProperty("counterparty_fin")
    expect(company).not.toHaveProperty("counterparty_represented")
  })

  it("an own template that names the other side's signer or VÖEN is one written for a company", () => {
    expect(namesCompanySigner([{ body: "{{counterparty_name}}, səlahiyyətli nümayəndəsi {{counterparty_director}} şəxsində" }])).toBe(true)
    expect(namesCompanySigner([{ body: "VÖEN: {{ counterparty_voen }}" }])).toBe(true)
    expect(namesCompanySigner([{ body: "{{counterparty_intro}}, digər tərəfdən. FİN: {{counterparty_fin}}" }])).toBe(false)
  })
})

describe("every ready-made contract a person can sign", () => {
  const forPeople = STARTER_TEMPLATES.filter((s) => starterCard(s, "ru").forPeople)

  it("is every one but the supply agreement", () => {
    expect(forPeople.map((s) => s.key)).toEqual(["service", "sale", "lease", "works", "loan", "nda"])
    expect(starterByKey("supply")?.companiesOnly).toBe(true)
    expect(starterCard(starterByKey("supply")!, "az").forPeople).toBe(false)
  })

  for (const starter of forPeople) {
    const flag = starter.variables.find((v) => v.type === "boolean" && v.name !== "contract_auto_renew")
    for (const roleTick of flag ? [true, false] : [true]) {
      it(`${starter.key}${flag ? ` (${flag.name} = ${roleTick})` : ""}: a whole contract with the person in it`, () => {
        const typed: Record<string, string | number | boolean> = {}
        for (const v of starter.variables) {
          if (/^(our|counterparty|contract)_/.test(v.name) || v.default !== undefined || !v.required) continue
          typed[v.name] = v.type === "number" ? 1200 : `«${v.name}» cavabı`
        }
        if (flag) typed[flag.name] = roleTick
        const out = wizardText({
          template: starterAsWizardTemplate(starter, "az"),
          our,
          counterparty: person,
          date: new Date("2026-12-02T00:00:00.000Z"),
          endDate: new Date("2027-12-01T00:00:00.000Z"),
          number: "2026-014",
          amount: 7800,
          currency: "AZN",
          typed,
          lang: starter.lang,
          preview: false,
        })
        if ("error" in out) throw new Error(JSON.stringify(out.details))
        expect(out.missing).toEqual([])
        const body = out.renderedBody
        expect(body).not.toMatch(/\{\{|\}\}/)
        expect(body).not.toContain(BLANK)
        expect(body).not.toContain("undefined")
        expect(body).not.toContain("null")
        // the person in the opening, with their role when the text gives roles, and represented by nobody
        expect(body).toContain(INTRO)
        expect(body).not.toMatch(/nümayəndəsi Əliyev/)
        expect(body).not.toMatch(/nümayəndəsi\s+şəxsində/)
        expect(body).toContain("«Nümunə» MMC")
        expect(body).toContain("səlahiyyətli nümayəndəsi Elvin Məmmədov şəxsində")
        if (flag) expect(body).toMatch(new RegExp(`${INTRO.replace(/[()]/g, "\\$&")} \\(bundan sonra — «[^»]+»\\), (bir|digər) tərəfdən`))
        // the requisites: the person's FİN, document, registration and phone — no VÖEN or director line of theirs
        const requisites = body.slice(body.indexOf("TƏRƏFLƏRİN REKVİZİTLƏRİ"))
        const theirs = requisites.slice(requisites.indexOf("Əliyev Kamran Rauf oğlu"))
        expect(theirs).toContain("FİN: 5JK2P7Q")
        expect(theirs).toContain("Şəxsiyyət vəsiqəsi: AA 1234567")
        expect(theirs).toContain("Qeydiyyat ünvanı: Bakı şəh., Nəsimi r-nu")
        expect(theirs).toContain("Telefon: +994 50 123 45 67")
        expect(theirs).not.toContain("VÖEN")
        expect(theirs).not.toContain("Direktor")
      })
    }
  }

  it("a person who gave their bank account has it in the requisites", () => {
    const withBank = counterpartyParty({
      voen: null,
      name: kamran.legalName,
      address: null,
      director: null,
      bank: noBank,
      saveBank: false,
      person: { document: { ...kamran, bank: { ...noBank, bankName: "Nümunə Bank", bankAccount: "AZ00NUMU0000000000000000002" } }, phone: null },
    })
    const loan = starterByKey("loan")!
    const out = wizardText({ template: starterAsWizardTemplate(loan, "az"), our, counterparty: withBank, date: new Date("2026-12-02T00:00:00.000Z"), endDate: null, number: "1", amount: 500, currency: "AZN", typed: {}, lang: "az", preview: true })
    if ("error" in out) throw new Error("did not render")
    expect(out.renderedBody).toContain("Bank: Nümunə Bank")
    expect(out.renderedBody).toContain("H/h: AZ00NUMU0000000000000000002")
    expect(out.renderedBody).not.toContain("Telefon:")
  })

  it("a company the CRM names no signer for is asked who signs, and the opening names them after the name", () => {
    const service = starterByKey("service")!
    const kaspi: ContractParty = { name: "«Kaspi» MMC", voen: "1307137771", address: "Bakı", director: null, bank: noBank }
    const base = { template: starterAsWizardTemplate(service, "ru"), our, counterparty: kaspi, date: new Date("2026-12-02T00:00:00.000Z"), endDate: new Date("2027-12-01T00:00:00.000Z"), number: "1", amount: 1, currency: "AZN", lang: "az" as const }
    const asked = wizardText({ ...base, typed: {}, preview: true })
    if ("error" in asked) throw new Error("did not render")
    expect(asked.missing).toContain("counterparty_represented")
    expect(asked.asked.find((v) => v.name === "counterparty_represented")).toMatchObject({ label: "Кто подписывает со стороны контрагента" })
    // the preview shows where the name will stand
    expect(asked.renderedBody).toContain(`«Kaspi» MMC, səlahiyyətli nümayəndəsi ${BLANK} şəxsində (bundan sonra — «Sifarişçi»), digər tərəfdən`)
    const typed = wizardText({ ...base, typed: { service_subject: "x", counterparty_represented: "Fərid Qəhrəmanov" }, preview: false })
    if ("error" in typed) throw new Error("did not render")
    expect(typed.missing).toEqual([])
    expect(typed.renderedBody).toContain("«Kaspi» MMC, səlahiyyətli nümayəndəsi Fərid Qəhrəmanov şəxsində (bundan sonra — «Sifarişçi»), digər tərəfdən")
  })
})
