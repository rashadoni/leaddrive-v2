/**
 * «Реквизиты из файла» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): the client's own requisites
 * file — PDF, Word, a photo, or the text of a letter — laid out over the fields of a company card. Nothing here is
 * written: the person sees «сейчас → станет» per field and takes what they tick.
 *
 * Pure: the route (src/app/api/v1/contracts/requisites/read) and the sheet that shows the result both use it.
 *
 * What a value must pass before it is offered:
 *  - an account (IBAN) — its ISO 13616 check digits; a typo in the client's file or a misread digit fails them;
 *  - a VÖEN — ten digits; a bank code — six; a SWIFT — eight or eleven letters and digits;
 *  - read from text (Word, a letter): the value must stand in that text, letters and digits in order — a number the
 *    reader made up or «corrected» is not offered. A PDF or a photo has no text of ours to hold it against: there the
 *    checks above and the tax register are the guard, and the sheet says the value was read from a picture.
 */

export const READ_FIELDS = [
  "name", "voen", "address", "director", "phone", "email",
  "bankName", "bankCode", "bankSwift", "bankAccount", "bankVoen", "bankCorrAccount",
] as const
export type ReadField = (typeof READ_FIELDS)[number]
export type ReadValues = Partial<Record<ReadField, string>>

/** What the file was: text we hold the values against, or a picture we cannot. */
export type ReadSource = "pdf" | "docx" | "image" | "text"

/** Why a value read from the file is not offered as it is. */
export type ReadProblem = "checksum" | "format" | "unseen"

export const MAX_REQUISITES_TEXT = 20_000

const ACCOUNT_FIELDS: readonly ReadField[] = ["bankAccount", "bankCorrAccount"]

/** Letters and digits only, in capitals: the shape a value keeps however the file spaces or quotes it. */
export function skeleton(value: string): string {
  return value.normalize("NFC").toLocaleUpperCase("tr").replace(/[^\p{L}\p{N}]+/gu, "")
}

/** ISO 13616: move the first four characters to the end, letters to 10..35, the number mod 97 must be 1. */
export function ibanValid(raw: string): boolean {
  const iban = raw.replace(/\s+/g, "").toUpperCase()
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  // An Azerbaijani account is always 28 characters: AZ, two check digits, four letters of the bank, twenty more.
  if (iban.startsWith("AZ") && !/^AZ\d{2}[A-Z]{4}[A-Z0-9]{20}$/.test(iban)) return false
  const moved = iban.slice(4) + iban.slice(0, 4)
  let remainder = 0
  for (const char of moved) {
    const code = char >= "A" && char <= "Z" ? String(char.charCodeAt(0) - 55) : char
    for (const digit of code) remainder = (remainder * 10 + Number(digit)) % 97
  }
  return remainder === 1
}

const NAME_LABEL = /^(?:tərəf|şirkət|şirkətin adı|ad|sifarişçi|icraçı|наименование|название|компания|сторона|company|company name|name|party)\s*:\s*/iu

/** A value as the card stores it: spaces collapsed, an account and a SWIFT without spaces and in capitals. */
export function normaliseRead(field: ReadField, raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const value = raw.normalize("NFC").replace(/\s+/g, " ").trim()
  if (!value || value.length > 300) return null
  // «Tərəf: Nümunə MMC»: the document's own label is not a part of the name.
  if (field === "name") return value.replace(NAME_LABEL, "") || null
  if (ACCOUNT_FIELDS.includes(field)) return value.replace(/\s+/g, "").toUpperCase()
  if (field === "bankSwift") return value.replace(/\s+/g, "").toUpperCase()
  if (field === "voen" || field === "bankVoen" || field === "bankCode") return value.replace(/\s+/g, "")
  if (field === "email") return value.toLowerCase()
  return value
}

/** Whether the value's form is one the field can hold. */
function formatOk(field: ReadField, value: string): boolean {
  switch (field) {
    case "voen":
    case "bankVoen":
      return /^\d{10}$/.test(value)
    case "bankCode":
      return /^\d{6}$/.test(value)
    case "bankSwift":
      return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(value)
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    default:
      return true
  }
}

/**
 * Every value the reader returned, checked. `sourceText` is the file's own text (Word, a letter); null for a PDF or a
 * picture. A value with a problem stays in the answer — the sheet shows it under «Не сходится» and never ticks it.
 */
export function checkRead(read: ReadValues, sourceText: string | null): Partial<Record<ReadField, ReadProblem | "ok">> {
  const text = sourceText === null ? null : skeleton(sourceText)
  const checks: Partial<Record<ReadField, ReadProblem | "ok">> = {}
  for (const field of READ_FIELDS) {
    const value = read[field]
    if (!value) continue
    if (text !== null && !text.includes(skeleton(value))) checks[field] = "unseen"
    else if (ACCOUNT_FIELDS.includes(field)) checks[field] = ibanValid(value) ? "ok" : "checksum"
    else checks[field] = formatOk(field, value) ? "ok" : "format"
  }
  return checks
}

/** The four letters of the bank inside an Azerbaijani account (AZ00 NABZ …): the same bank its SWIFT begins with. */
export function accountBank(account: string | null | undefined): string | null {
  const iban = (account ?? "").replace(/\s+/g, "").toUpperCase()
  return /^AZ\d{2}[A-Z]{4}/.test(iban) ? iban.slice(4, 8) : null
}

export interface RegisterCard {
  name?: string | null
  address?: string | null
  director?: string | null
}

/** What the sheet says under a changed value. */
export type RowWhy =
  | "register"          // the tax register says the same
  | "registerDiffers"   // the tax register says otherwise (shown with its value)
  | "checksum"          // an account whose check digits hold
  | "sameBank"          // a SWIFT of the bank the account is in
  | "noRegister"        // the register knows no banks: nothing to hold it against
  | "picture"           // read from a PDF or a photo: compare with the file by eye
  | null

export interface ChangeRow {
  field: ReadField
  was: string
  now: string
  why: RowWhy
  register?: string
  /**
   * Ticked when the sheet opens. A value the tax register writes otherwise is ticked too, and is taken in the register's
   * spelling unless the person picks the file's (owner 2026-12-08: unticked, the name, the address and the director were
   * exactly the fields «Fayldan» left empty — the person took what was ticked).
   */
  take: boolean
}
export interface BrokenRow {
  field: ReadField
  was: string
  now: string
  problem: ReadProblem
}
export interface Comparison {
  change: ChangeRow[]
  broken: BrokenRow[]
  same: { field: ReadField; value: string }[]
  /** The host's fields the file does not name: they stay as they are. */
  missing: ReadField[]
  /** The file is another company's: its VÖEN is not the one the form holds. Nothing is ticked then. */
  otherCompany: { file: string; ours: string } | null
}

const equalText = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr") === (b ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr")

/**
 * The register and the file name the same thing when only their punctuation differs — «“FANUM” MMC» and «"FANUM" MMC»,
 * «Bakı ş., Nobel pr. 25» and «Bakı ş, Nobel pr 25»: their letters and digits, in order, are one.
 */
const sameAsRegister = (register: string, file: string) => equalText(register, file) || skeleton(register) === skeleton(file)

const equalValue = (field: ReadField, a: string, b: string) =>
  ACCOUNT_FIELDS.includes(field) || field === "bankSwift" || field === "voen" || field === "bankVoen" || field === "bankCode"
    ? skeleton(a) === skeleton(b)
    : equalText(a, b)

/**
 * The host's fields (`fields`, in its order) against what the file says. `current` is what the form holds now.
 */
export function compareRequisites(
  fields: readonly ReadField[],
  current: Partial<Record<ReadField, string | null>>,
  read: ReadValues,
  checks: Partial<Record<ReadField, ReadProblem | "ok">>,
  source: ReadSource,
  register: RegisterCard | null,
): Comparison {
  const fileVoen = read.voen && checks.voen === "ok" ? read.voen : null
  const ourVoen = (current.voen ?? "").replace(/\D/g, "")
  const otherCompany = fileVoen && /^\d{10}$/.test(ourVoen) && fileVoen !== ourVoen ? { file: fileVoen, ours: ourVoen } : null
  const out: Comparison = { change: [], broken: [], same: [], missing: [], otherCompany }
  const picture = source === "pdf" || source === "image"
  for (const field of fields) {
    const now = read[field]
    const was = (current[field] ?? "").trim()
    if (!now) {
      out.missing.push(field)
      continue
    }
    const check = checks[field] ?? "ok"
    if (check !== "ok") {
      out.broken.push({ field, was, now, problem: check })
      continue
    }
    if (was && equalValue(field, was, now)) {
      out.same.push({ field, value: was })
      continue
    }
    let why: RowWhy = null
    let registerValue: string | undefined
    const fromRegister = field === "name" || field === "address" || field === "director" ? register?.[field] ?? null : null
    if (fromRegister) {
      if (sameAsRegister(fromRegister, now)) why = "register"
      else {
        why = "registerDiffers"
        registerValue = fromRegister
      }
    } else if (ACCOUNT_FIELDS.includes(field)) why = "checksum"
    else if (field === "bankSwift" && accountBank(read.bankAccount ?? current.bankAccount) === now.slice(0, 4)) why = "sameBank"
    else if (field === "bankName") why = "noRegister"
    else if (picture) why = "picture"
    out.change.push({ field, was, now, why, ...(registerValue ? { register: registerValue } : {}), take: !otherCompany })
  }
  return out
}

/**
 * What a ticked change writes into the form. Where the tax register writes the value otherwise, its spelling — unless
 * the field is in `asInFile`, the person's pick of the file's.
 */
export function takenValues(rows: readonly ChangeRow[], ticked: ReadonlySet<ReadField>, asInFile: ReadonlySet<ReadField> = new Set()): ReadValues {
  const values: ReadValues = {}
  for (const row of rows) {
    if (!ticked.has(row.field)) continue
    values[row.field] = row.why === "registerDiffers" && row.register && !asInFile.has(row.field) ? row.register : row.now
  }
  return values
}
