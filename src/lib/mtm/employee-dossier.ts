/**
 * An employee's personal file in Personnel (owner 2026-12-20, mock «Панель, карточка сотрудника, SİMA» — «Давай»):
 * what HR keeps about a person beyond the working card — the name as the document writes it, the identity
 * document, family, education, military registration and the terms of the labour contract.
 *
 * The working card (name, phone, job title, department) stays where it was; this is the part an order or a
 * contract is written from. It is filled a little at a time, so nothing in it is required: a missing part is
 * named by `dossierCompleteness`, not refused. Three values are never shown whole unless asked for — the FİN,
 * the document's number and the social insurance number (`DOSSIER_SECRETS`): a reader gets `••••P7Q`, and the
 * whole value only through the reveal route, which writes who looked.
 *
 * Pure: the form and the server ask the same functions what a file is and what is wrong with it; the store
 * (employee-dossier-store.ts) seals, reads and writes. Pay is not here — that is payroll's.
 */
import { z } from "zod"
import { normaliseFin } from "@/lib/contacts/person-document"

/** The questionnaire (file-questions.ts) reads a FİN with the same rule. */
export { normaliseFin }

export const DOSSIER_DOC_KINDS = ["id_card", "residence_permit", "passport"] as const
export const DOSSIER_GENDERS = ["female", "male"] as const
export const DOSSIER_MARITAL = ["single", "married", "divorced", "widowed"] as const
export const DOSSIER_RELATIONS = ["spouse", "child", "mother", "father", "other"] as const
export const DOSSIER_EDUCATION_LEVELS = ["secondary", "vocational", "bachelor", "master", "doctorate", "other"] as const
export const DOSSIER_MILITARY = ["liable", "not_liable"] as const
export const DOSSIER_CONTRACT_TERMS = ["indefinite", "fixed"] as const
export const DOSSIER_REGIMES = ["full", "part"] as const
export const DOSSIER_WORKPLACES = ["main", "additional"] as const
export const DOSSIER_MAX_MEMBERS = 12
export const DOSSIER_MAX_EDUCATION = 8
/** A trial longer than this is not one the form offers. */
export const DOSSIER_MAX_PROBATION_MONTHS = 12

/** Shown as `••••567` to everyone; whole only through the reveal route. */
export const DOSSIER_SECRETS = ["fin", "docNumber", "ssn"] as const
export type DossierSecret = (typeof DOSSIER_SECRETS)[number]
export type DossierSecrets = Record<DossierSecret, string | null>

export interface DossierFamilyMember {
  relation: (typeof DOSSIER_RELATIONS)[number]
  name: string
  /** `YYYY-MM-DD`. */
  birthDate: string | null
}
export interface DossierEducation {
  level: (typeof DOSSIER_EDUCATION_LEVELS)[number]
  institution: string
  speciality: string | null
  graduatedYear: number | null
}
export interface EmployeeDossier {
  person: {
    /** As the document writes it: «Məmmədova Aynur Rauf qızı». */
    legalName: string | null
    birthDate: string | null
    gender: (typeof DOSSIER_GENDERS)[number] | null
    citizenship: string | null
    docKind: (typeof DOSSIER_DOC_KINDS)[number] | null
    /** Seven Latin letters and digits. */
    fin: string | null
    /** The document's series and number as written: «AA 1234567». */
    docNumber: string | null
    docIssuedOn: string | null
    docIssuedBy: string | null
    /** The day the document runs out: HR are told a month before (src/lib/mtm/personnel-deadlines.ts). */
    docExpiresOn: string | null
    registeredAddress: string | null
    livingAddress: string | null
    emergencyName: string | null
    emergencyRelation: string | null
    emergencyPhone: string | null
  }
  family: { maritalStatus: (typeof DOSSIER_MARITAL)[number] | null; members: DossierFamilyMember[] }
  education: DossierEducation[]
  military: { status: (typeof DOSSIER_MILITARY)[number] | null; ticketNumber: string | null; rank: string | null }
  contract: {
    number: string | null
    signedOn: string | null
    term: (typeof DOSSIER_CONTRACT_TERMS)[number] | null
    /** Only a fixed-term contract has a last day. */
    endsOn: string | null
    probationMonths: number | null
    regime: (typeof DOSSIER_REGIMES)[number] | null
    workplace: (typeof DOSSIER_WORKPLACES)[number] | null
    /** The social insurance number (SSN). */
    ssn: string | null
  }
}
export type DossierSection = keyof EmployeeDossier
export const DOSSIER_SECTIONS: readonly DossierSection[] = ["person", "family", "education", "military", "contract"]

export function emptyDossier(): EmployeeDossier {
  return {
    person: {
      legalName: null, birthDate: null, gender: null, citizenship: null, docKind: null, fin: null, docNumber: null, docIssuedOn: null,
      docIssuedBy: null, docExpiresOn: null, registeredAddress: null, livingAddress: null, emergencyName: null, emergencyRelation: null, emergencyPhone: null,
    },
    family: { maritalStatus: null, members: [] },
    education: [],
    military: { status: null, ticketNumber: null, rank: null },
    contract: { number: null, signedOn: null, term: null, endsOn: null, probationMonths: null, regime: null, workplace: null, ssn: null },
  }
}

const tidy = (value: string | null | undefined) => (value?.trim() ? value.trim().replace(/\s+/g, " ") : null)
const text = (max: number) => z.string().max(max).nullable().optional().transform(tidy)
/** Left out — keep what is kept; null or empty — clear it. */
const secret = (max: number) => z.string().max(max).nullable().optional().transform((value) => (value === undefined ? undefined : tidy(value)))
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().transform((value) => value || null)
const pick = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).nullable().optional().transform((value) => value ?? null)
const whole = (min: number, max: number) => z.number().int().min(min).max(max).nullable().optional().transform((value) => value ?? null)
const named = (max: number) => z.string().trim().min(1).max(max).transform((value) => value.replace(/\s+/g, " "))

const personShape = {
  legalName: text(200), birthDate: day, gender: pick(DOSSIER_GENDERS), citizenship: text(80), docKind: pick(DOSSIER_DOC_KINDS),
  docIssuedOn: day, docIssuedBy: text(200), docExpiresOn: day, registeredAddress: text(500), livingAddress: text(500),
  emergencyName: text(200), emergencyRelation: text(80), emergencyPhone: text(40),
}
const family = z.object({
  maritalStatus: pick(DOSSIER_MARITAL),
  members: z.array(z.object({ relation: z.enum(DOSSIER_RELATIONS), name: named(200), birthDate: day })).max(DOSSIER_MAX_MEMBERS).default([]),
})
const education = z
  .array(z.object({ level: z.enum(DOSSIER_EDUCATION_LEVELS), institution: named(200), speciality: text(200), graduatedYear: whole(1940, 2100) }))
  .max(DOSSIER_MAX_EDUCATION)
  .default([])
const military = z.object({ status: pick(DOSSIER_MILITARY), ticketNumber: text(60), rank: text(80) })
const contractShape = {
  number: text(60), signedOn: day, term: pick(DOSSIER_CONTRACT_TERMS), endsOn: day,
  probationMonths: whole(0, DOSSIER_MAX_PROBATION_MONTHS), regime: pick(DOSSIER_REGIMES), workplace: pick(DOSSIER_WORKPLACES),
}

/** What the card's form sends. `expectedVersion` is the version it was read at; 0 — nothing was kept yet. */
export const employeeDossierInput = z.object({
  expectedVersion: z.number().int().min(0),
  person: z.object({ ...personShape, fin: secret(20), docNumber: secret(40) }),
  family,
  education,
  military,
  contract: z.object({ ...contractShape, ssn: secret(40) }),
})
export type EmployeeDossierInput = z.input<typeof employeeDossierInput>
export type EmployeeDossierParsed = z.output<typeof employeeDossierInput>

/** The sections as they are kept, each read on its own: one damaged section is empty, the rest stand. */
const kept = {
  person: z.object({ ...personShape, fin: text(20), docNumber: text(40) }),
  family,
  education,
  military,
  contract: z.object({ ...contractShape, ssn: text(40) }),
}

/** A kept file read back. Anything that is not a file is an empty one, never half a person in the wrong field. */
export function readEmployeeDossier(value: unknown): EmployeeDossier {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  const empty = emptyDossier()
  const person = kept.person.safeParse(raw.person), familyRead = kept.family.safeParse(raw.family), educationRead = kept.education.safeParse(raw.education)
  const militaryRead = kept.military.safeParse(raw.military), contract = kept.contract.safeParse(raw.contract)
  return {
    person: person.success ? person.data : empty.person,
    family: familyRead.success ? familyRead.data : empty.family,
    education: educationRead.success ? educationRead.data : empty.education,
    military: militaryRead.success ? militaryRead.data : empty.military,
    contract: contract.success ? contract.data : empty.contract,
  }
}

export type DossierProblemCode = "INVALID" | "FIN_INVALID" | "NOT_A_DAY" | "IN_FUTURE" | "TOO_LONG_AGO" | "ENDS_BEFORE_START" | "PHONE_INVALID" | "YEAR_AHEAD"
/** `field` is the path the form knows a field by: `person.fin`, `family.members.2.birthDate`. */
export interface DossierProblem { field: string; code: DossierProblemCode }

const realDay = (value: string) => {
  const at = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(at.getTime()) && at.toISOString().slice(0, 10) === value
}
/** A day that happened: a real date, not after `today`, not before 1900. */
function pastDay(field: string, value: string | null, today: string): DossierProblem | null {
  if (!value) return null
  if (!realDay(value)) return { field, code: "NOT_A_DAY" }
  if (value > today) return { field, code: "IN_FUTURE" }
  if (value < "1900-01-01") return { field, code: "TOO_LONG_AGO" }
  return null
}

/** The first thing wrong with what the form holds, or null. `today` is the organization's day, `YYYY-MM-DD`. */
export function dossierProblem(input: EmployeeDossierParsed, today: string): DossierProblem | null {
  const { person, contract } = input
  if (person.fin && !normaliseFin(person.fin)) return { field: "person.fin", code: "FIN_INVALID" }
  const happened: Array<[string, string | null]> = [
    ["person.birthDate", person.birthDate],
    ["person.docIssuedOn", person.docIssuedOn],
    ...input.family.members.map((member, index): [string, string | null] => [`family.members.${index}.birthDate`, member.birthDate]),
  ]
  for (const [field, value] of happened) {
    const problem = pastDay(field, value, today)
    if (problem) return problem
  }
  // It is ahead, or has just run out: only a real date after the day of issue is asked of it.
  if (person.docExpiresOn && !realDay(person.docExpiresOn)) return { field: "person.docExpiresOn", code: "NOT_A_DAY" }
  if (person.docExpiresOn && person.docIssuedOn && person.docExpiresOn <= person.docIssuedOn) return { field: "person.docExpiresOn", code: "ENDS_BEFORE_START" }
  if (person.emergencyPhone && !/^\+?[0-9][0-9 ()-]{4,24}$/.test(person.emergencyPhone)) return { field: "person.emergencyPhone", code: "PHONE_INVALID" }
  const year = Number(today.slice(0, 4))
  const ahead = input.education.findIndex((entry) => entry.graduatedYear !== null && entry.graduatedYear > year + 8)
  if (ahead >= 0) return { field: `education.${ahead}.graduatedYear`, code: "YEAR_AHEAD" }
  // A contract may be signed for a day ahead, and its last day is always ahead: only real dates are asked of them.
  if (contract.signedOn && !realDay(contract.signedOn)) return { field: "contract.signedOn", code: "NOT_A_DAY" }
  if (contract.term !== "indefinite" && contract.endsOn) {
    if (!realDay(contract.endsOn)) return { field: "contract.endsOn", code: "NOT_A_DAY" }
    if (contract.signedOn && contract.endsOn < contract.signedOn) return { field: "contract.endsOn", code: "ENDS_BEFORE_START" }
  }
  return null
}

/** What a body that is not a file at all is called: the path of the first thing zod refused. */
export function dossierParseProblem(error: z.ZodError): DossierProblem {
  return { field: error.issues[0]?.path.join(".") || "", code: "INVALID" }
}

/**
 * The file to keep: what the form sent, with every secret it left out taken from what is kept now.
 * Call after `dossierProblem` said nothing.
 */
export function dossierToKeep(input: EmployeeDossierParsed, current: EmployeeDossier | null): EmployeeDossier {
  const keep = (sent: string | null | undefined, now: string | null | undefined) => (sent === undefined ? now ?? null : sent)
  const fin = keep(input.person.fin, current?.person.fin)
  return {
    person: { ...input.person, fin: fin ? normaliseFin(fin) : null, docNumber: keep(input.person.docNumber, current?.person.docNumber) },
    family: input.family,
    education: input.education,
    military: input.military,
    contract: {
      ...input.contract,
      endsOn: input.contract.term === "indefinite" ? null : input.contract.endsOn,
      ssn: keep(input.contract.ssn, current?.contract.ssn),
    },
  }
}

/** `••••567`; a value too short to show three signs of is all dots. */
export function maskedSecret(value: string | null | undefined): string | null {
  if (!value) return null
  const signs = value.replace(/\s+/g, "")
  return signs.length > 4 ? `••••${signs.slice(-3)}` : "••••"
}
export const dossierSecrets = (dossier: EmployeeDossier): DossierSecrets => ({ fin: dossier.person.fin, docNumber: dossier.person.docNumber, ssn: dossier.contract.ssn })

/** What the card counts as filled. Military registration is not one: it does not concern everyone. */
export const DOSSIER_ESSENTIALS = ["legalName", "birthDate", "fin", "docNumber", "registeredAddress", "maritalStatus", "education", "contractNumber", "contractSignedOn"] as const
export type DossierGap = (typeof DOSSIER_ESSENTIALS)[number]

/** How much of the file is there, and what is not. A passport has no FİN to ask for. */
export function dossierCompleteness(dossier: EmployeeDossier): { percent: number; missing: DossierGap[] } {
  const there: Record<DossierGap, boolean> = {
    legalName: !!dossier.person.legalName,
    birthDate: !!dossier.person.birthDate,
    fin: !!dossier.person.fin || dossier.person.docKind === "passport",
    docNumber: !!dossier.person.docNumber,
    registeredAddress: !!dossier.person.registeredAddress,
    maritalStatus: !!dossier.family.maritalStatus,
    education: dossier.education.length > 0,
    contractNumber: !!dossier.contract.number,
    contractSignedOn: !!dossier.contract.signedOn,
  }
  const missing = DOSSIER_ESSENTIALS.filter((key) => !there[key])
  return { percent: Math.round(((DOSSIER_ESSENTIALS.length - missing.length) / DOSSIER_ESSENTIALS.length) * 100), missing }
}

/** Children who have not turned `age` by `today` (`YYYY-MM-DD`); a child without a birth date is not counted. */
export function childrenUnder(dossier: EmployeeDossier, today: string, age = 14): number {
  const limit = `${String(Number(today.slice(0, 4)) - age).padStart(4, "0")}${today.slice(4)}`
  return dossier.family.members.filter((member) => member.relation === "child" && member.birthDate && member.birthDate > limit && member.birthDate <= today).length
}

/** Which sections differ between two files — what the journal says changed, never the values. */
export function changedSections(before: EmployeeDossier, after: EmployeeDossier): DossierSection[] {
  return DOSSIER_SECTIONS.filter((section) => JSON.stringify(before[section]) !== JSON.stringify(after[section]))
}

/** What a reader of the card gets: the file without its secrets, their masks, and what is still missing. */
export interface EmployeeDossierView {
  /** 0 — nothing is kept yet. */
  version: number
  /** The three secrets are always null here; `masked` says whether each is kept. */
  dossier: EmployeeDossier
  masked: DossierSecrets
  completeness: { percent: number; missing: DossierGap[] }
  childrenUnder14: number
  updatedAt: string | null
  /** Whether this reader may change the file. HR do not change their own. */
  editable: boolean
  /** What the person is asked about their file now (file-requests-store.ts); only on HR's card. */
  fileRequest?: { id: string; sent: boolean; answered: number; total: number } | null
}

export function dossierView(dossier: EmployeeDossier, kept: { version: number; updatedAt: Date | null; editable: boolean }, today: string): EmployeeDossierView {
  const secrets = dossierSecrets(dossier)
  return {
    version: kept.version,
    dossier: { ...dossier, person: { ...dossier.person, fin: null, docNumber: null }, contract: { ...dossier.contract, ssn: null } },
    masked: { fin: maskedSecret(secrets.fin), docNumber: maskedSecret(secrets.docNumber), ssn: maskedSecret(secrets.ssn) },
    completeness: dossierCompleteness(dossier),
    childrenUnder14: childrenUnder(dossier, today),
    updatedAt: kept.updatedAt ? kept.updatedAt.toISOString() : null,
    editable: kept.editable,
  }
}

/**
 * The body the form sends: the file as the screen holds it and only the secrets a person typed over.
 * A secret typed empty is cleared; one not touched is left out and stays as kept.
 */
export function dossierBody(dossier: EmployeeDossier, typed: Partial<Record<DossierSecret, string>>, version: number): EmployeeDossierInput {
  const sent = (key: DossierSecret) => (typed[key] === undefined ? undefined : typed[key]!.trim() || null)
  return {
    expectedVersion: version,
    person: { ...dossier.person, fin: sent("fin"), docNumber: sent("docNumber") },
    family: dossier.family,
    education: dossier.education,
    military: dossier.military,
    contract: { ...dossier.contract, ssn: sent("ssn") },
  }
}
