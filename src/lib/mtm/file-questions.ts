/**
 * «Şəxsi iş anketi» (owner 2026-12-29, mock docs/mockups/personnel-self-file — «Давай, строй анкету»): the employee fills
 * in their own personal file from a phone, HR compares it with the document and lets it in.
 *
 * HR ask by topics («Vəsiqə», «Ünvan»…); the person answers one question at a time. What an answer is, what is wrong with it
 * and where it goes in the file are the same functions for the page, the app's server and HR's check. What HR keep is one
 * thing only — the personal file (employee-dossier.ts) and, for the account, the person's standing in the payroll: a
 * questionnaire holds answers until they are let in, and forgets them then.
 *
 * Three answers are secrets, as in the file: the FİN, the document's number and the account. The person who typed one sees
 * `••••M4P` afterwards; HR see it whole while they compare, and the journal says who looked. A photograph of a document is
 * read by people only: it is given to no AI.
 *
 * Pure: src/lib/mtm/file-requests-store.ts seals, reads and writes.
 */
import { normaliseFin } from "@/lib/contacts/person-document"
import { ibanValid } from "@/lib/clm/requisites-read"
import {
  DOSSIER_DOC_KINDS, DOSSIER_EDUCATION_LEVELS, DOSSIER_MARITAL, DOSSIER_MAX_MEMBERS, DOSSIER_MILITARY, maskedSecret,
  type DossierEducation, type EmployeeDossier,
} from "@/lib/mtm/employee-dossier"

export const FILE_TOPICS = ["document", "address", "emergency", "family", "education", "account", "military"] as const
export type FileTopic = (typeof FILE_TOPICS)[number]
/** In the order they are asked: the document is in the person's hands first. */
export const FILE_QUESTIONS = ["photos", "name", "numbers", "address", "emergency", "family", "education", "military", "account"] as const
export type FileQuestion = (typeof FILE_QUESTIONS)[number]
const OF_TOPIC: Record<FileTopic, readonly FileQuestion[]> = {
  document: ["photos", "name", "numbers"], address: ["address"], emergency: ["emergency"], family: ["family"], education: ["education"], account: ["account"], military: ["military"],
}
export const questionsOfTopics = (topics: readonly FileTopic[]): FileQuestion[] => {
  const wanted = new Set(topics.flatMap((topic) => OF_TOPIC[topic]))
  return FILE_QUESTIONS.filter((question) => wanted.has(question))
}
/** What the person may report themselves: «Nəsə dəyişib?». The rest does not change with a move or a wedding. */
export const FILE_CHANGE_TOPICS = ["address", "family", "document", "emergency", "account"] as const satisfies readonly FileTopic[]

export const FILE_PHOTO_SIDES = ["front", "back"] as const
export type FilePhotoSide = (typeof FILE_PHOTO_SIDES)[number]
export type FileDocKind = (typeof DOSSIER_DOC_KINDS)[number]
/** A passport is photographed once: its page has everything. */
export const photoSides = (kind: FileDocKind): readonly FilePhotoSide[] => (kind === "passport" ? ["front"] : FILE_PHOTO_SIDES)
/** Why HR send an answer back; `other` — in their own words. */
export const FILE_RETURN_REASONS = ["blurred", "mismatch", "incomplete", "other"] as const
export type FileReturnReason = (typeof FILE_RETURN_REASONS)[number]
export const FILE_RETURN_NOTE_MAX = 200
export const FILE_CHILDREN_MAX = 8
export const FILE_DAYS_MAX = 60

export interface FileAnswers {
  photos?: { docKind: FileDocKind }
  name?: { legalName: string; birthDate: string }
  numbers?: { fin: string | null; docNumber: string; docExpiresOn: string | null }
  address?: { registered: string; same: boolean; living: string | null }
  emergency?: { name: string; relation: string; phone: string }
  family?: { maritalStatus: (typeof DOSSIER_MARITAL)[number]; children: Array<{ name: string; birthDate: string }> }
  education?: { level: (typeof DOSSIER_EDUCATION_LEVELS)[number]; institution: string; speciality: string | null; graduatedYear: number | null }
  military?: { status: (typeof DOSSIER_MILITARY)[number]; ticketNumber: string | null; rank: string | null }
  account?: { iban: string; bank: string | null }
}
/** The photographs that are kept already. */
export type KeptPhotos = Partial<Record<FilePhotoSide, boolean>>

export type FileProblemCode = "REQUIRED" | "LONG" | "CHOOSE" | "FIN_INVALID" | "NOT_A_DAY" | "IN_FUTURE" | "TOO_LONG_AGO" | "EXPIRED" | "PHONE_INVALID" | "YEAR" | "IBAN_INVALID" | "PHOTO"
/** `field` is the path the form knows a field by: `children.1.birthDate`. */
export interface FileProblem { field: string; code: FileProblemCode }
export type ReadAnswer<Q extends FileQuestion = FileQuestion> = { ok: true; value: NonNullable<FileAnswers[Q]> } | { ok: false; problem: FileProblem }

const record = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {})
const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "")
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | null => values.find((one) => one === value) ?? null
const realDay = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const at = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(at.getTime()) && at.toISOString().slice(0, 10) === value
}
class Wrong extends Error { constructor(readonly field: string, readonly code: FileProblemCode) { super(code) } }
function words(field: string, value: unknown, max: number, optional: true): string | null
function words(field: string, value: unknown, max: number, optional?: false): string
function words(field: string, value: unknown, max: number, optional = false): string | null {
  const read = text(value)
  if (!read) { if (optional) return null; throw new Wrong(field, "REQUIRED") }
  if (read.length > max) throw new Wrong(field, "LONG")
  return read
}
/** A day that has been: a birth. */
function past(field: string, value: unknown, today: string): string {
  const read = text(value)
  if (!read) throw new Wrong(field, "REQUIRED")
  if (!realDay(read)) throw new Wrong(field, "NOT_A_DAY")
  if (read > today) throw new Wrong(field, "IN_FUTURE")
  if (read < "1900-01-01") throw new Wrong(field, "TOO_LONG_AGO")
  return read
}
const PHONE = /^\+?[0-9][0-9 ()-]{4,24}$/
/** A secret the form left out (`undefined`) is the one given before; without one there is nothing to keep. */
const secret = (sent: unknown, before: string | null | undefined) => (sent === undefined ? before ?? "" : text(sent))

const READ: { [Q in FileQuestion]: (r: Record<string, unknown>, context: ReadContext) => NonNullable<FileAnswers[Q]> } = {
  photos: (r, { photos }) => {
    const docKind = oneOf(DOSSIER_DOC_KINDS, r.docKind)
    if (!docKind) throw new Wrong("docKind", "CHOOSE")
    const missing = photoSides(docKind).find((side) => !photos[side])
    if (missing) throw new Wrong(missing, "PHOTO")
    return { docKind }
  },
  name: (r, { today }) => ({ legalName: words("legalName", r.legalName, 200), birthDate: past("birthDate", r.birthDate, today) }),
  numbers: (r, { today, docKind, before }) => {
    const typed = secret(r.fin, before?.numbers?.fin), fin = docKind === "passport" && !typed ? null : normaliseFin(typed)
    if (docKind !== "passport" || typed) { if (!typed) throw new Wrong("fin", "REQUIRED"); if (!fin) throw new Wrong("fin", "FIN_INVALID") }
    const docNumber = words("docNumber", secret(r.docNumber, before?.numbers?.docNumber), 40), until = text(r.docExpiresOn)
    if (until && !realDay(until)) throw new Wrong("docExpiresOn", "NOT_A_DAY")
    if (until && until < today) throw new Wrong("docExpiresOn", "EXPIRED")
    return { fin, docNumber, docExpiresOn: until || null }
  },
  address: (r) => {
    const registered = words("registered", r.registered, 500), same = r.same !== false
    return { registered, same, living: same ? null : words("living", r.living, 500) }
  },
  emergency: (r) => {
    const name = words("name", r.name, 200), relation = words("relation", r.relation, 80), phone = words("phone", r.phone, 40)
    if (!PHONE.test(phone) || phone.replace(/\D/g, "").length < 7) throw new Wrong("phone", "PHONE_INVALID")
    return { name, relation, phone }
  },
  family: (r, { today }) => {
    const maritalStatus = oneOf(DOSSIER_MARITAL, r.maritalStatus)
    if (!maritalStatus) throw new Wrong("maritalStatus", "CHOOSE")
    const list = Array.isArray(r.children) ? r.children : []
    if (list.length > FILE_CHILDREN_MAX) throw new Wrong("children", "LONG")
    return { maritalStatus, children: list.map((one, index) => { const child = record(one); return { name: words(`children.${index}.name`, child.name, 200), birthDate: past(`children.${index}.birthDate`, child.birthDate, today) } }) }
  },
  education: (r, { today }) => {
    const level = oneOf(DOSSIER_EDUCATION_LEVELS, r.level)
    if (!level) throw new Wrong("level", "CHOOSE")
    const institution = words("institution", r.institution, 200), speciality = words("speciality", r.speciality, 200, true), year = r.graduatedYear === null || r.graduatedYear === undefined || r.graduatedYear === "" ? null : Number(r.graduatedYear)
    if (year !== null && !(Number.isInteger(year) && year >= 1940 && year <= Number(today.slice(0, 4)) + 8)) throw new Wrong("graduatedYear", "YEAR")
    return { level, institution, speciality, graduatedYear: year }
  },
  military: (r) => {
    const status = oneOf(DOSSIER_MILITARY, r.status)
    if (!status) throw new Wrong("status", "CHOOSE")
    return status === "liable" ? { status, ticketNumber: words("ticketNumber", r.ticketNumber, 60, true), rank: words("rank", r.rank, 80, true) } : { status, ticketNumber: null, rank: null }
  },
  account: (r, { before }) => {
    const iban = secret(r.iban, before?.account?.iban).replace(/\s+/g, "").toUpperCase()
    if (!iban) throw new Wrong("iban", "REQUIRED")
    if (!ibanValid(iban)) throw new Wrong("iban", "IBAN_INVALID")
    return { iban, bank: words("bank", r.bank, 120, true) }
  },
}
export interface ReadContext {
  /** The organization's day, `YYYY-MM-DD`. */
  today: string
  docKind: FileDocKind
  photos: KeptPhotos
  /** What was given before: a secret the form leaves out is taken from here. */
  before?: FileAnswers | null
}
/** One answer as it would be kept, or the first thing wrong with it, at its field. */
export function readFileAnswer<Q extends FileQuestion>(question: Q, raw: unknown, context: ReadContext): ReadAnswer<Q> {
  try {
    return { ok: true, value: READ[question](record(raw), context) as NonNullable<FileAnswers[Q]> }
  } catch (error) {
    if (error instanceof Wrong) return { ok: false, problem: { field: error.field, code: error.code } }
    throw error
  }
}
export const docKindOf = (answers: FileAnswers, dossier: EmployeeDossier | null): FileDocKind => answers.photos?.docKind ?? dossier?.person.docKind ?? "id_card"
/** Whether what is kept still answers the question: a photograph taken away, or a FİN after «passport» was put right to «id card», does not. */
export const isAnswered = (question: FileQuestion, answers: FileAnswers, context: Omit<ReadContext, "before">) => answers[question] !== undefined && readFileAnswer(question, answers[question], context).ok
export const unanswered = (questions: readonly FileQuestion[], answers: FileAnswers, context: Omit<ReadContext, "before">) => questions.filter((question) => !isAnswered(question, answers, context))

/** The answers read back from the sealed row. An answer that is not one is left out: the person is asked again. */
export function readKeptAnswers(value: unknown, context: Omit<ReadContext, "before" | "docKind">): FileAnswers {
  const raw = record(value), kept: FileAnswers = {}
  const photos = oneOf(DOSSIER_DOC_KINDS, record(raw.photos).docKind)
  if (photos) kept.photos = { docKind: photos }
  for (const question of FILE_QUESTIONS) {
    if (question === "photos" || raw[question] === undefined) continue
    // A document that ran out while the answer waited is still the answer; it is said when it is sent.
    const read = readFileAnswer(question, raw[question], { ...context, today: question === "numbers" ? "1900-01-01" : context.today, docKind: photos ?? "passport" })
    if (read.ok) (kept as Record<string, unknown>)[question] = read.value
  }
  return kept
}

// ── What the file has and what it lacks ────────────────────────────────────────────────────────────────────

/** Topics the file has nothing, or not everything, for. `account` — only for a reader who sees the payroll (`account` given). */
export function missingTopics(dossier: EmployeeDossier, account?: string | null): FileTopic[] {
  const { person } = dossier, lacks: Record<FileTopic, boolean> = {
    document: !person.legalName || !person.birthDate || !person.docNumber || (!person.fin && person.docKind !== "passport"),
    address: !person.registeredAddress, emergency: !person.emergencyName || !person.emergencyPhone, family: !dossier.family.maritalStatus, education: dossier.education.length === 0,
    account: account !== undefined && !account, military: false,
  }
  return FILE_TOPICS.filter((topic) => lacks[topic])
}
/** Without these the card says the file is not full (`DOSSIER_ESSENTIALS`); the other two are asked for along with them. */
export const ESSENTIAL_TOPICS: readonly FileTopic[] = ["document", "address", "family", "education"]
export const fileLacksEssentials = (missing: readonly FileTopic[]) => missing.some((topic) => ESSENTIAL_TOPICS.includes(topic))

/** What the person sees filled in when they are asked for something the file has already: never a secret. */
export function answersFromFile(dossier: EmployeeDossier, questions: readonly FileQuestion[]): Record<string, unknown> {
  const { person, family, education, military } = dossier, from: Partial<Record<FileQuestion, unknown>> = {
    photos: { docKind: person.docKind ?? "id_card" },
    name: { legalName: person.legalName ?? "", birthDate: person.birthDate ?? "" },
    numbers: { docExpiresOn: person.docExpiresOn ?? "" },
    address: { registered: person.registeredAddress ?? "", same: !person.livingAddress || person.livingAddress === person.registeredAddress, living: person.livingAddress ?? "" },
    emergency: { name: person.emergencyName ?? "", relation: person.emergencyRelation ?? "", phone: person.emergencyPhone ?? "" },
    family: { maritalStatus: family.maritalStatus, children: family.members.filter((one) => one.relation === "child").map((one) => ({ name: one.name, birthDate: one.birthDate ?? "" })) },
    education: education[0] ? { level: education[0].level, institution: education[0].institution, speciality: education[0].speciality ?? "", graduatedYear: education[0].graduatedYear } : { level: null, institution: "", speciality: "", graduatedYear: null },
    military: { status: military.status, ticketNumber: military.ticketNumber ?? "", rank: military.rank ?? "" },
    account: { bank: "" },
  }
  return Object.fromEntries(questions.map((question) => [question, from[question]]))
}

/** The file with these answers in it; everything nobody was asked about stays as it was. `account` is not the file's. */
export function fileWithAnswers(dossier: EmployeeDossier, answers: FileAnswers): EmployeeDossier {
  const next: EmployeeDossier = { ...dossier, person: { ...dossier.person }, family: { ...dossier.family }, military: { ...dossier.military } }
  if (answers.photos) next.person.docKind = answers.photos.docKind
  if (answers.name) { next.person.legalName = answers.name.legalName; next.person.birthDate = answers.name.birthDate }
  if (answers.numbers) {
    // Another document: when and by whom the old one was given is not said of it.
    if (dossier.person.docNumber && dossier.person.docNumber !== answers.numbers.docNumber) { next.person.docIssuedOn = null; next.person.docIssuedBy = null }
    next.person.fin = answers.numbers.fin; next.person.docNumber = answers.numbers.docNumber; next.person.docExpiresOn = answers.numbers.docExpiresOn ?? (dossier.person.docNumber === answers.numbers.docNumber ? dossier.person.docExpiresOn : null)
  }
  if (answers.address) { next.person.registeredAddress = answers.address.registered; next.person.livingAddress = answers.address.living }
  if (answers.emergency) { next.person.emergencyName = answers.emergency.name; next.person.emergencyRelation = answers.emergency.relation; next.person.emergencyPhone = answers.emergency.phone }
  if (answers.family) {
    // Children are what was asked; a parent or a spouse HR wrote in stays.
    const others = dossier.family.members.filter((one) => one.relation !== "child")
    next.family = { maritalStatus: answers.family.maritalStatus, members: [...others, ...answers.family.children.map((child) => ({ relation: "child" as const, name: child.name, birthDate: child.birthDate }))].slice(0, DOSSIER_MAX_MEMBERS) }
  }
  if (answers.education) {
    // The one that was shown filled in is put right; the others stay.
    const entry: DossierEducation = answers.education
    next.education = [entry, ...dossier.education.slice(1)]
  }
  if (answers.military) next.military = answers.military
  return next
}

// ── What is shown ──────────────────────────────────────────────────────────────────────────────────────────

/** `AZ71 NUMU 0000 …`, in fours. */
export const ibanInFours = (iban: string) => iban.replace(/(.{4})(?=.)/g, "$1 ")
/** The answers for the person who gave them: a secret is a mask, and leaving its field alone keeps it. */
export function answersForPerson(answers: FileAnswers): { values: Record<string, unknown>; masked: { fin: string | null; docNumber: string | null; iban: string | null } } {
  const values: Record<string, unknown> = { ...answers }
  if (answers.numbers) values.numbers = { docExpiresOn: answers.numbers.docExpiresOn }
  if (answers.account) values.account = { bank: answers.account.bank }
  return { values, masked: { fin: maskedSecret(answers.numbers?.fin), docNumber: maskedSecret(answers.numbers?.docNumber), iban: answers.account ? `•••• ${answers.account.iban.slice(-4)}` : null } }
}

/** A line of HR's check: which field and what is in it; the page names the field and reads a day or a kind in words. */
export interface FileLine { field: string; value: string; as?: "day" | "docKind" | "marital" | "level" | "military" }
/** What the answer says, field by field; `before` — what the file says of the same, when it says something else. */
export function linesOf(question: FileQuestion, answers: FileAnswers): FileLine[] {
  const line = (field: string, value: string | number | null | undefined, as?: FileLine["as"]): FileLine[] => (value === null || value === undefined || value === "" ? [] : [{ field, value: String(value), ...(as ? { as } : {}) }])
  const a = answers
  switch (question) {
    case "photos": return line("docKind", a.photos?.docKind, "docKind")
    case "name": return [...line("legalName", a.name?.legalName), ...line("birthDate", a.name?.birthDate, "day")]
    case "numbers": return [...line("fin", a.numbers?.fin), ...line("docNumber", a.numbers?.docNumber), ...line("docExpiresOn", a.numbers?.docExpiresOn, "day")]
    case "address": return a.address ? [...line("registeredAddress", a.address.registered), ...(a.address.same ? [{ field: "sameAddress", value: "" }] : line("livingAddress", a.address.living))] : []
    case "emergency": return [...line("emergencyName", a.emergency?.name), ...line("emergencyRelation", a.emergency?.relation), ...line("emergencyPhone", a.emergency?.phone)]
    case "family": return a.family ? [...line("maritalStatus", a.family.maritalStatus, "marital"), ...a.family.children.flatMap((child) => [{ field: "child", value: child.name }, ...line("birthDate", child.birthDate, "day")])] : []
    case "education": return a.education ? [...line("educationLevel", a.education.level, "level"), ...line("institution", a.education.institution), ...line("speciality", a.education.speciality), ...line("graduatedYear", a.education.graduatedYear)] : []
    case "military": return a.military ? [...line("militaryStatus", a.military.status, "military"), ...line("ticketNumber", a.military.ticketNumber), ...line("rank", a.military.rank)] : []
    case "account": return a.account ? [...line("iban", ibanInFours(a.account.iban)), ...line("bank", a.account.bank)] : []
  }
}
/** What the file says now of the same question, for «was»: nothing when it says nothing. Secrets as masks. */
export function linesInFile(question: FileQuestion, dossier: EmployeeDossier, account: { iban: string | null; bank: string | null } | null): FileLine[] {
  const { person, family, education, military } = dossier
  switch (question) {
    case "photos": return []
    case "name": return person.legalName || person.birthDate ? linesOf("name", { name: { legalName: person.legalName ?? "", birthDate: person.birthDate ?? "" } }) : []
    case "numbers": return [...(person.fin ? [{ field: "fin", value: maskedSecret(person.fin)! }] : []), ...(person.docNumber ? [{ field: "docNumber", value: maskedSecret(person.docNumber)! }] : []), ...(person.docExpiresOn ? [{ field: "docExpiresOn", value: person.docExpiresOn, as: "day" as const }] : [])]
    case "address": return person.registeredAddress ? linesOf("address", { address: { registered: person.registeredAddress, same: !person.livingAddress, living: person.livingAddress } }) : []
    case "emergency": return person.emergencyName ? linesOf("emergency", { emergency: { name: person.emergencyName, relation: person.emergencyRelation ?? "", phone: person.emergencyPhone ?? "" } }) : []
    case "family": return family.maritalStatus ? linesOf("family", { family: { maritalStatus: family.maritalStatus, children: family.members.filter((one) => one.relation === "child").map((one) => ({ name: one.name, birthDate: one.birthDate ?? "" })) } }) : []
    case "education": return education[0] ? linesOf("education", { education: education[0] }) : []
    case "military": return military.status ? linesOf("military", { military: { status: military.status, ticketNumber: military.ticketNumber, rank: military.rank } }) : []
    case "account": return account?.iban ? [{ field: "iban", value: `•••• ${account.iban.slice(-4)}` }, ...(account.bank ? [{ field: "bank", value: account.bank }] : [])] : []
  }
}
/** Whether the answer changes anything in the file: the same secret given again does not. */
export function answerChanges(question: FileQuestion, answers: FileAnswers, dossier: EmployeeDossier, account: { iban: string | null; bank: string | null } | null): boolean {
  if (question === "photos") return true
  if (question === "account") return !!answers.account && (answers.account.iban !== account?.iban || (answers.account.bank ?? null) !== (account?.bank ?? null))
  return JSON.stringify(fileWithAnswers(dossier, { [question]: answers[question] })) !== JSON.stringify(dossier)
}
