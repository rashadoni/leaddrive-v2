import type { Prisma } from "@prisma/client"
import { isWholePhoneNumber } from "@/lib/phone-countries"

/**
 * Who a phone number belongs to, for signing in to the MTM app with a code sent
 * to WhatsApp (owner, 2026-10-15: «через WhatsApp приходил OTP-пароль, чтоб сами
 * назначали, а кадровик не занимался этой рутиной»).
 *
 * Numbers in the database were typed by people: «+994 50 123 45 67»,
 * «0501234567», «994501234567». They are compared by their digits, and a number
 * written the national way (a leading 0, no country code) matches the same
 * number written with its country code. No country is assumed: the number the
 * code is sent to must be written internationally on at least one side.
 */

/** Digits only, without an international «00» prefix. */
export function phoneDigits(value: string | null | undefined): string {
  if (!value) return ""
  const digits = value.replace(/\D/g, "")
  return digits.startsWith("00") ? digits.slice(2) : digits
}

/** Fewer significant digits than any real subscriber number: not a phone. */
const MIN_SIGNIFICANT_DIGITS = 8
const MAX_E164_DIGITS = 15

function isNational(digits: string): boolean {
  return digits.startsWith("0")
}

/** The same subscriber, however each side was written. */
export function phonesMatch(stored: string | null | undefined, entered: string | null | undefined): boolean {
  const a = phoneDigits(stored)
  const b = phoneDigits(entered)
  if (a.length < MIN_SIGNIFICANT_DIGITS || b.length < MIN_SIGNIFICANT_DIGITS) return false
  if (a === b) return true
  if (isNational(a) === isNational(b)) return false
  const national = (isNational(a) ? a : b).slice(1)
  const international = isNational(a) ? b : a
  return national.length >= MIN_SIGNIFICANT_DIGITS && international.endsWith(national)
}

/**
 * The number WhatsApp can deliver to, «+» and digits, or null when neither
 * side carries a country code.
 */
export function internationalNumber(stored: string | null | undefined, entered: string | null | undefined): string | null {
  for (const candidate of [phoneDigits(stored), phoneDigits(entered)]) {
    if (!isNational(candidate) && candidate.length > MIN_SIGNIFICANT_DIGITS && candidate.length <= MAX_E164_DIGITS) return `+${candidate}`
  }
  return null
}

/** «+994 50 ••• 45 67»-like: enough for a person to recognise the number, not to read it. */
export function maskedPhone(value: string): string {
  const digits = phoneDigits(value)
  if (digits.length < 6) return "•••"
  return `+${digits.slice(0, digits.length - 7)}•••${digits.slice(-4)}`
}

export const MOBILE_LOGIN_ORGANIZATION_SELECT = {
  id: true,
  name: true,
  isActive: true,
  plan: true,
  addons: true,
  features: true,
  modules: true,
} as const satisfies Prisma.OrganizationSelect

type LookupClient = {
  mtmAgent: { findMany: (args: { where: Prisma.MtmAgentWhereInput; select: { id: true; phone: true; userId: true; role: true; attendanceParticipant: true } }) => Promise<Array<{ id: string; phone: string | null; userId: string | null; role: string; attendanceParticipant: boolean }>> }
  user: { findMany: (args: { where: Prisma.UserWhereInput; select: { id: true; phone: true } }) => Promise<Array<{ id: string; phone: string | null }>> }
}

export type PhoneOwner =
  | { kind: "found"; agentId: string; sendTo: string | null }
  | { kind: "none" }
  | { kind: "ambiguous"; agentIds: string[] }

/** The app a number signs in to. Each has its own card (owner, 2026-12-08). */
export type PhoneApplication = "TIME" | "ROUTE_FIELD"

type PhoneCard = { agentId: string; stored: string | null; role: string; attendanceParticipant: boolean }

/**
 * Which module a card belongs to. Personnel (Kadr uçotu) keeps office
 * employees; Route & Field keeps agents and their managers.
 */
function cardModule(role: string): "office" | "field" {
  return role === "EMPLOYEE" ? "office" : "field"
}

/**
 * Whether this card may open this app — the same rule the password form
 * applies after it has found the card (mobile/auth/route.ts): Route Field
 * never opens an office employee's card; Time never opens a field agent's,
 * and opens a manager's only while he takes part in attendance.
 */
function opensIn(card: PhoneCard, application: PhoneApplication): boolean {
  if (application === "ROUTE_FIELD") return card.role !== "EMPLOYEE"
  return card.role !== "AGENT" && card.attendanceParticipant
}

/**
 * Every active MTM card in this organization whose number is this one. An
 * office employee's number may live on the CRM user the card is linked to
 * (Personnel → Add employee wrote it there before 2026-10-15); the card's own
 * number wins when both are set. A card of a deleted CRM user is nobody's and
 * never matches.
 */
async function cardsWithPhone(client: LookupClient, organizationId: string, entered: string): Promise<PhoneCard[]> {
  if (phoneDigits(entered).length < MIN_SIGNIFICANT_DIGITS) return []
  const agents = await client.mtmAgent.findMany({
    where: { organizationId, status: "ACTIVE", OR: [{ fieldDeletedAt: null }, { role: "EMPLOYEE" }] },
    select: { id: true, phone: true, userId: true, role: true, attendanceParticipant: true },
  })
  // A card whose CRM user was deleted belongs to nobody. Its own number stayed on it (deletion
  // erased only the user row), so it signed the number's new holder into a dead card with no
  // access — the app's lock screen — and called the number taken (Zeytun, 2026-11-19).
  const allLinked = [...new Set(agents.flatMap(agent => agent.userId ? [agent.userId] : []))]
  const deleted = new Set(allLinked.length
    ? (await client.user.findMany({ where: { organizationId, id: { in: allLinked }, anonymizedAt: { not: null } }, select: { id: true, phone: true } })).map(user => user.id)
    : [])
  const live = deleted.size ? agents.filter(agent => !agent.userId || !deleted.has(agent.userId)) : agents
  const linkedIds = live.filter(agent => !agent.phone && agent.userId).map(agent => agent.userId!)
  const userPhones = new Map<string, string | null>()
  if (linkedIds.length) {
    const users = await client.user.findMany({ where: { organizationId, id: { in: linkedIds }, isActive: true }, select: { id: true, phone: true } })
    for (const user of users) userPhones.set(user.id, user.phone)
  }
  return live
    .map(agent => ({ agentId: agent.id, stored: agent.phone ?? (agent.userId ? userPhones.get(agent.userId) ?? null : null),
      role: agent.role, attendanceParticipant: agent.attendanceParticipant }))
    .filter(candidate => phonesMatch(candidate.stored, entered))
}

/**
 * The one card a number opens. The modules work apart (owner, 2026-12-08:
 * «в компании эти модули должны работать отдельно друг от друга»): one person
 * may have an office card in Personnel and a field card in Route & Field with
 * the same number, and each app opens its own — Route Field the field card,
 * LeadDrive Time the office one. Without the app (an old build that does not
 * say which it is) every card counts, as before.
 *
 * In Time an office card wins over a manager's field card that also takes part
 * in attendance: HR made it for exactly this. Two people with one number in
 * one module sign in by nobody's code until somebody corrects one of them.
 */
export async function findPhoneOwner(client: LookupClient, organizationId: string, entered: string, application?: PhoneApplication): Promise<PhoneOwner> {
  const all = await cardsWithPhone(client, organizationId, entered)
  let matches = application ? all.filter(card => opensIn(card, application)) : all
  if (application === "TIME" && matches.length > 1) {
    const office = matches.filter(card => card.role === "EMPLOYEE")
    if (office.length === 1) matches = office
  }
  if (matches.length === 0) return { kind: "none" }
  if (matches.length > 1) return { kind: "ambiguous", agentIds: matches.map(match => match.agentId).sort() }
  return { kind: "found", agentId: matches[0].agentId, sendTo: internationalNumber(matches[0].stored, entered) }
}

export type SignInPhoneCheck =
  | { ok: true; phone: string }
  | { ok: false; status: 400 | 409; code: "MTM_AGENT_PHONE_INVALID" | "MTM_AGENT_PHONE_TAKEN"; error: string }

/**
 * A number a manager types on a card is the number its holder signs in by — a
 * code goes to its WhatsApp (owner, 2026-10-16: «одно и то же правило для
 * сотрудников и агентов полевых»). So it is written with its country code
 * (spaces and dashes dropped), and no other active card of the same module may
 * hold it: two people with one number would both be refused the code.
 *
 * A card of the other module may (owner, 2026-12-08: the modules work apart):
 * the same person's office card in Personnel and field card in Route & Field
 * share his number, and each app opens its own. Without the card's role every
 * card counts, as before.
 */
export async function checkSignInPhone(client: LookupClient, organizationId: string, value: string, selfAgentId?: string, role?: string): Promise<SignInPhoneCheck> {
  const phone = value.replace(/[\s\-()]/g, "")
  if (!isWholePhoneNumber(phone)) {
    return { ok: false, status: 400, code: "MTM_AGENT_PHONE_INVALID", error: "Write the WhatsApp number with its country code, e.g. +994501234567" }
  }
  if (await phoneTakenInModule(client, organizationId, phone, selfAgentId, role)) {
    return { ok: false, status: 409, code: "MTM_AGENT_PHONE_TAKEN", error: "This number already belongs to another active employee or agent" }
  }
  return { ok: true, phone }
}

/** Another active card of the same module as `role` (any module without it) holds this number. */
export async function phoneTakenInModule(client: LookupClient, organizationId: string, phone: string, selfAgentId?: string, role?: string): Promise<boolean> {
  const cards = await cardsWithPhone(client, organizationId, phone)
  return cards.some(card => card.agentId !== selfAgentId && (role === undefined || cardModule(card.role) === cardModule(role)))
}
