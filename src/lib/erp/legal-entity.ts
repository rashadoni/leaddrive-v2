/**
 * The organization the books are kept for (ERP card 008): its card, as the screen and
 * the server read it. A tenant may have several; goods, counterparties and warehouses
 * are shared by all of them, documents, balances and reports belong to one.
 */
import { z } from "zod"

export const SIGNER_ROLES = ["director", "chief_accountant", "cashier"] as const
export type SignerRole = (typeof SIGNER_ROLES)[number]

export interface Signer {
  id: string
  role: SignerRole
  /** YYYY-MM-DD: the first day they sign. */
  validFrom: string
  /** Empty — from this day nobody signs in this role. */
  fullName: string
  position: string
}

export interface LegalEntityFields {
  shortName: string
  fullName: string
  name: string
  prefix: string
  voen: string
  bankName: string
  bankAccount: string
  address: string
  phone: string
}
export type LegalEntityField = keyof LegalEntityFields

export interface LegalEntity extends LegalEntityFields {
  id: string
  /** «setup» — trial data; «live». This card only stores it. */
  state: "setup" | "live"
  updatedAt: string
}

export const EMPTY_LEGAL_ENTITY: LegalEntityFields = {
  shortName: "", fullName: "", name: "", prefix: "", voen: "", bankName: "", bankAccount: "", address: "", phone: "",
}

/** The tabs of the card and what stands on each. */
export type CardTab = "general" | "contacts" | "print"
export const CARD_TABS: Record<CardTab, readonly LegalEntityField[]> = {
  general: ["shortName", "fullName", "name", "prefix", "voen", "bankName", "bankAccount"],
  contacts: ["address", "phone"],
  print: [],
}

const MAX: Record<LegalEntityField, number> = {
  shortName: 200, fullName: 500, name: 200, prefix: 2, voen: 10, bankName: 200, bankAccount: 34, address: 500, phone: 100,
}

export type FieldProblems = Partial<Record<LegalEntityField, "required" | "tooLong" | "prefix" | "voen">>

const FORMS: Record<string, string> = {
  MMC: "Məhdud məsuliyyətli cəmiyyət",
  ASC: "Açıq səhmdar cəmiyyəti",
  QSC: "Qapalı səhmdar cəmiyyəti",
}

/** «Nümunə MMC» → the full name and the name lists use, as the program offers them for a short one. */
export function namesFromShort(shortName: string): { fullName: string; name: string } {
  const name = shortName.trim().replace(/\s+/g, " ")
  const words = name.split(" ")
  const form = words.length > 1 ? FORMS[words[words.length - 1].toUpperCase()] : undefined
  if (!form) return { fullName: name, name }
  const own = words.slice(0, -1).join(" ").replace(/^["«“]+|["»”]+$/g, "")
  return { fullName: `${form} "${own}"`, name }
}

/** What is stored: trimmed, the account without spaces, the names a person left empty taken from the short one. */
export function tidyLegalEntity(input: LegalEntityFields): LegalEntityFields {
  const line = (value: string) => value.trim().replace(/\s+/g, " ")
  const shortName = line(input.shortName)
  const offered = namesFromShort(shortName)
  return {
    shortName,
    fullName: line(input.fullName) || offered.fullName,
    name: line(input.name) || offered.name,
    prefix: input.prefix.trim(),
    voen: input.voen.replace(/\s+/g, ""),
    bankName: line(input.bankName),
    bankAccount: input.bankAccount.replace(/\s+/g, "").toUpperCase(),
    address: line(input.address),
    phone: line(input.phone),
  }
}

/** One check for the screen and the server. Only the short name is required: a card is written with an empty VÖEN too. */
export function legalEntityProblems(input: LegalEntityFields): FieldProblems {
  const value = tidyLegalEntity(input)
  const problems: FieldProblems = {}
  if (!value.shortName) problems.shortName = "required"
  // Two characters: a document's number is the prefix, «00-» and six digits.
  if (value.prefix && !/^[\p{L}\d]{1,2}$/u.test(value.prefix)) problems.prefix = "prefix"
  if (value.voen && !/^\d{10}$/.test(value.voen)) problems.voen = "voen"
  for (const field of Object.keys(MAX) as LegalEntityField[]) {
    if (!problems[field] && value[field].length > MAX[field]) problems[field] = "tooLong"
  }
  return problems
}

const text = z.string().max(2000)
const fields = {
  shortName: text, fullName: text, name: text, prefix: text, voen: text, bankName: text, bankAccount: text, address: text, phone: text,
}
/** Strict: the state and the reset number are not anybody's to send. */
export const legalEntityCreateSchema = z.object(fields).strict()
export const legalEntityPatchSchema = z.object({ ...fields, updatedAt: z.string().datetime() }).strict()

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= "1990-01-01" && value < "2100-01-01"
})
export const signerSchema = z.object({
  role: z.enum(SIGNER_ROLES),
  validFrom: day,
  fullName: z.string().trim().max(200),
  position: z.string().trim().max(200),
}).strict()
export type SignerInput = z.infer<typeof signerSchema>

/** Who signs a form dated `on`: the latest entry not later than that day; nobody before the first one. */
export function signerOn(history: readonly Signer[], role: SignerRole, on: string): Signer | null {
  let found: Signer | null = null
  for (const entry of history) {
    if (entry.role === role && entry.validFrom <= on && (!found || entry.validFrom > found.validFrom)) found = entry
  }
  return found?.fullName ? found : null
}

export type PrintSigners = Record<SignerRole, { fullName: string; position: string } | null>
/** The three signatures of a printed form dated `on`. */
export function signersForPrint(history: readonly Signer[], on: string): PrintSigners {
  const of = (role: SignerRole) => {
    const signer = signerOn(history, role, on)
    return signer && { fullName: signer.fullName, position: signer.position }
  }
  return { director: of("director"), chief_accountant: of("chief_accountant"), cashier: of("cashier") }
}

/**
 * The «Organization» filter that stands over every list and in the head of every report:
 * the query parameter it writes, and the condition the list's route puts in its `where`.
 */
export const ORGANIZATION_PARAM = "organization"
export function legalEntityFilter(params: URLSearchParams): { legalEntityId?: string } {
  const id = params.get(ORGANIZATION_PARAM)
  return id ? { legalEntityId: id } : {}
}
