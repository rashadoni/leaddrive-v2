/**
 * A private person as the other side of a contract (owner 2026-12-02, mock «Договор с физлицом по FİN»,
 * «Давай»): what the contract names them by — legal name, FİN, identity document, registration address.
 *
 * There is no open registry of people the way the tax service answers for a VÖEN: the person's data is typed
 * once from the document and then comes from their contact card. It is kept sealed with the organization's key
 * (src/lib/contacts/person-document-store.ts); a list or a search shows only the last three signs of the FİN.
 *
 * Pure: the store reads and writes, the wizard and the contact card ask this what a document is and how a
 * contract writes it.
 */
import { z } from "zod"
import { BANK_FIELDS, bankRequisitesSchema, emptyBank, hasBank, type BankRequisites } from "@/lib/companies/bank-requisites"

/** An identity card and a residence permit carry a FİN; a foreigner's passport does not. */
export const PERSON_DOC_KINDS = ["id_card", "residence_permit", "passport"] as const
export type PersonDocKind = (typeof PERSON_DOC_KINDS)[number]

export interface PersonDocument {
  /** As the document writes it: «Əliyev Kamran Rauf oğlu». */
  legalName: string
  kind: PersonDocKind
  /** Seven Latin letters and digits; null only for a passport. */
  fin: string | null
  /** The document's series and number as written: «AA 1234567». */
  number: string | null
  /** `YYYY-MM-DD`. */
  issuedAt: string | null
  issuedBy: string | null
  /** A passport's country. */
  country: string | null
  /** The registration address. */
  address: string | null
  /** The person's own bank account, when the contract needs one (a loan, a deposit back). */
  bank: BankRequisites
}

/** `5jk 2p7q` → `5JK2P7Q`; null when it is not seven Latin letters and digits. */
export function normaliseFin(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const fin = raw.replace(/\s+/g, "").toUpperCase()
  return /^[A-Z0-9]{7}$/.test(fin) ? fin : null
}

/** `••••P7Q` — what a list, a search or a person without the right to change the contact sees. */
export function maskedFin(fin: string | null | undefined): string | null {
  return fin ? `••••${fin.slice(-3)}` : null
}

const text = (max: number) =>
  z
    .string()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v?.trim() ? v.trim().replace(/\s+/g, " ") : null))

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional()
  .transform((v) => v || null)

/** What a form sends for a person: the wizard's step 2 and the contact card. */
export const personDocumentInput = z.object({
  legalName: z.string().trim().min(1).max(200).transform((v) => v.replace(/\s+/g, " ")),
  kind: z.enum(PERSON_DOC_KINDS).default("id_card"),
  fin: text(20),
  number: text(40),
  issuedAt: day,
  issuedBy: text(200),
  country: text(80),
  address: text(500),
  bank: bankRequisitesSchema.optional(),
})
export type PersonDocumentInput = z.input<typeof personDocumentInput>

export type PersonDocumentProblem = "FIN_REQUIRED" | "FIN_INVALID" | "ISSUED_NOT_A_DAY" | "ISSUED_IN_FUTURE"

/**
 * The document as it is kept, or why it cannot be: a FİN that is not seven signs, a missing FİN on a document
 * that has one, a document issued after `today` (null: a stored document, read back as it was kept).
 */
export function personDocumentOf(
  input: z.output<typeof personDocumentInput>,
  today: Date | null = new Date(),
): { ok: true; document: PersonDocument } | { ok: false; problem: PersonDocumentProblem } {
  const fin = input.fin ? normaliseFin(input.fin) : null
  if (input.fin && !fin) return { ok: false, problem: "FIN_INVALID" }
  if (!fin && input.kind !== "passport") return { ok: false, problem: "FIN_REQUIRED" }
  if (input.issuedAt) {
    const issued = new Date(`${input.issuedAt}T00:00:00.000Z`)
    if (!Number.isFinite(issued.getTime()) || issued.toISOString().slice(0, 10) !== input.issuedAt) return { ok: false, problem: "ISSUED_NOT_A_DAY" }
    if (today && input.issuedAt > today.toISOString().slice(0, 10)) return { ok: false, problem: "ISSUED_IN_FUTURE" }
  }
  const bank = emptyBank()
  for (const field of BANK_FIELDS) bank[field] = input.bank?.[field] ?? null
  return {
    ok: true,
    document: {
      legalName: input.legalName,
      kind: input.kind,
      fin,
      number: input.number,
      issuedAt: input.issuedAt,
      issuedBy: input.issuedBy,
      country: input.kind === "passport" ? input.country : null,
      address: input.address,
      bank,
    },
  }
}

/** A stored document read back; anything that is not one is null, never half a person. */
export function readPersonDocument(value: unknown): PersonDocument | null {
  if (!value || typeof value !== "object") return null
  const raw = value as Record<string, unknown>
  const parsed = personDocumentInput.safeParse(raw)
  if (!parsed.success) return null
  const kept = personDocumentOf(parsed.data, null)
  return kept.ok ? kept.document : null
}

/** What a contact card shows to someone who may see the document but not change the contact. */
export function maskedPersonDocument(document: PersonDocument): Pick<PersonDocument, "legalName" | "kind"> & { fin: string | null } {
  return { legalName: document.legalName, kind: document.kind, fin: maskedFin(document.fin) }
}

// ── How a contract writes the person ───────────────────────────────────────

export type DocLang = "az" | "ru" | "en"

const WORDS: Record<DocLang, { person: string; kinds: Record<PersonDocKind, string>; issued: (date: string | null, by: string | null) => string; regAddress: string; phone: string }> = {
  az: {
    person: "fiziki şəxs",
    kinds: { id_card: "şəxsiyyət vəsiqəsi", residence_permit: "yaşamaq icazəsi", passport: "pasport" },
    issued: (date, by) => (date && by ? `${date} tarixində ${by} tərəfindən verilib` : date ? `${date} tarixində verilib` : by ? `${by} tərəfindən verilib` : ""),
    regAddress: "Qeydiyyat ünvanı",
    phone: "Telefon",
  },
  ru: {
    person: "физическое лицо",
    kinds: { id_card: "удостоверение личности", residence_permit: "вид на жительство", passport: "паспорт" },
    issued: (date, by) => (date && by ? `выдано ${date}, ${by}` : date ? `выдано ${date}` : by ? `выдано ${by}` : ""),
    regAddress: "Адрес регистрации",
    phone: "Телефон",
  },
  en: {
    person: "individual",
    kinds: { id_card: "identity card", residence_permit: "residence permit", passport: "passport" },
    issued: (date, by) => (date && by ? `issued on ${date} by ${by}` : date ? `issued on ${date}` : by ? `issued by ${by}` : ""),
    regAddress: "Registered address",
    phone: "Phone",
  },
}

/** `2022-03-14` → `14.03.2022`, as the contract writes every date. */
const dateText = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : null)

/** «şəxsiyyət vəsiqəsi: AA 1234567, 14.03.2022 tarixində ASAN xidmət tərəfindən verilib» — or nothing when the document has no number. */
function documentPhrase(document: PersonDocument, lang: DocLang): string | null {
  const w = WORDS[lang]
  if (!document.number) return null
  const number = document.kind === "passport" && document.country ? `${document.number} (${document.country})` : document.number
  const issued = w.issued(dateText(document.issuedAt), document.issuedBy)
  return [`${w.kinds[document.kind]}: ${number}`, issued].filter(Boolean).join(", ")
}

/**
 * How the opening of a contract names the person: «fiziki şəxs Əliyev Kamran Rauf oğlu (FİN: 5JK2P7Q,
 * şəxsiyyət vəsiqəsi: AA 1234567, 14.03.2022 tarixində ASAN xidmət tərəfindən verilib)». A part the person
 * did not give is left out, never a blank line.
 */
export function personIntro(document: PersonDocument, lang: DocLang): string {
  const parts = [document.fin ? `FİN: ${document.fin}` : null, documentPhrase(document, lang)].filter(Boolean)
  return `${WORDS[lang].person} ${document.legalName}${parts.length > 0 ? ` (${parts.join(", ")})` : ""}`
}

/** The person's lines in «Tərəflərin rekvizitləri», after their name; the bank lines follow from the block. */
export function personRequisiteLines(document: PersonDocument, phone: string | null, lang: DocLang): string[] {
  const w = WORDS[lang]
  const docLine = documentPhrase(document, lang)
  return [
    document.fin ? `FİN: ${document.fin}` : null,
    docLine ? `${docLine.charAt(0).toLocaleUpperCase(lang)}${docLine.slice(1)}` : null,
    document.address ? `${w.regAddress}: ${document.address}` : null,
    phone ? `${w.phone}: ${phone}` : null,
  ].filter((line): line is string => Boolean(line))
}

/** A person's bank account, when they gave one. */
export function personHasBank(document: PersonDocument): boolean {
  return hasBank(document.bank)
}
