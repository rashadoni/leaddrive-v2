import { createHash } from "node:crypto"
import { personNameKey } from "@/lib/mtm/excel-doctors"
import { splitPersonName } from "@/lib/mtm/person-name"

export interface ContactDuplicateSource {
  id: string
  displayName: string
  specialtyName?: string | null
  phone?: string | null
  /** A doctor a waiting request wrote at once (2026-12-29): never his own request's duplicate. */
  pendingRequestId?: string | null
}

export function normalizeContactText(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase()
}

export function normalizeContactPhone(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "")
  // Agents enter the same local number as +994… or 0…. The final nine
  // digits are the stable subscriber identity for supported field markets.
  return digits.length >= 9 ? digits.slice(-9) : digits
}

export function contactRequestHash(value: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex")
}

export function splitContactName(displayName: string): { firstName: string; lastName: string } {
  const { firstName, lastName } = splitPersonName(displayName)
  return { firstName, lastName: lastName || "—" }
}

function specialtyKey(value: string | null | undefined): string {
  return (value ?? "")
    .toLocaleLowerCase("az")
    .replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
    .replace(/[^a-z0-9]/g, "")
}

/**
 * `exact` — the same person, so approval asks first: the same name, the same
 * number when the request has one, and not another specialty when both say
 * one. Zeytun, 2026-12-24: «Aynur Məmmədova, terapevt» was held back by an
 * «Aynur Məmmədova» of the base who is a gastroenterologist — a namesake.
 * A namesake is still shown to the manager, as a similar doctor.
 */
export function rankContactDuplicates(
  input: { displayName: string; phone?: string | null; specialtyName?: string | null },
  contacts: ContactDuplicateSource[],
) {
  // The order of the words aside: the same doctor is asked for as «Name Surname» and «Surname Name».
  const name = personNameKey(input.displayName ?? "")
  const words = name.split(" ").filter(Boolean)
  const phone = normalizeContactPhone(input.phone)
  // A request without a name is the same person as no one.
  if (!name) return []
  return (contacts ?? []).flatMap((contact) => {
    const key = personNameKey(contact.displayName ?? "")
    const sameName = key === name
    // One of the two carries a patronymic the other lacks («Ülviyyə Məmmədova»
    // and «Ülviyyə Məmmədova Əli qızı»): shown as a similar doctor, never the
    // same one — the patronymic is what tells namesakes apart (owner 2026-12-24).
    const theirs = key.split(" ").filter(Boolean)
    const [shorter, longer] = theirs.length < words.length ? [theirs, words] : [words, theirs]
    const nearName = !sameName && shorter.length >= 2 && shorter.length < longer.length && shorter.every((word) => longer.includes(word))
    const samePhone = Boolean(phone) && normalizeContactPhone(contact.phone) === phone
    if (!sameName && !nearName && !samePhone) return []
    const askedSpecialty = specialtyKey(input.specialtyName)
    const baseSpecialty = specialtyKey(contact.specialtyName)
    const otherSpecialty = Boolean(askedSpecialty && baseSpecialty && askedSpecialty !== baseSpecialty)
    return [{
      id: contact.id,
      displayName: contact.displayName,
      specialtyName: contact.specialtyName ?? null,
      phone: contact.phone ?? null,
      exact: sameName && (phone ? samePhone : true) && !otherSpecialty,
      reasons: [sameName || nearName ? "NAME" : null, samePhone ? "PHONE" : null].filter(Boolean),
    }]
  })
}

/**
 * The doctors of the base a request may be about, with what the manager needs
 * to tell whether it is the same person: the specialty, where the doctor works
 * now and which employees already have the doctor.
 *
 * Owner 2026-12-24, from a picture: «Təsdiq et» on «Aysel Misal» answered an
 * English «A matching contact already exists» and nothing more — the request
 * could only be refused. The card now names the doctor of the base and lets
 * the manager attach the agent to them, or create the new doctor all the same.
 */
export type DoctorMatch = {
  id: string
  displayName: string
  specialtyName: string | null
  phone: string | null
  exact: boolean
  reasons: string[]
  clinics: string[]
  agents: string[]
}

type MatchDb = {
  mtmContact: {
    findMany: (args: never) => Promise<unknown[]>
  }
}

export async function loadContactPool(db: MatchDb, organizationId: string): Promise<ContactDuplicateSource[]> {
  return (await db.mtmContact.findMany({
    where: { organizationId, deletedAt: null },
    select: { id: true, displayName: true, specialtyName: true, phone: true, pendingRequestId: true },
    orderBy: { updatedAt: "desc" },
    take: 5000,
  } as never)) as ContactDuplicateSource[]
}

export async function describeDoctorMatches(
  db: MatchDb,
  organizationId: string,
  ranked: ReturnType<typeof rankContactDuplicates>,
  now = new Date(),
): Promise<DoctorMatch[]> {
  if (!ranked.length) return []
  const today = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`)
  const rows = (await db.mtmContact.findMany({
    where: { organizationId, id: { in: ranked.map((match) => match.id) } },
    select: {
      id: true,
      workplaces: {
        where: { deletedAt: null, endedOn: null },
        select: { customer: { select: { name: true } } },
        take: 5,
      },
      agentAssignments: {
        where: { deletedAt: null, OR: [{ effectiveTo: null }, { effectiveTo: { gt: today } }] },
        select: { agent: { select: { name: true } } },
        take: 5,
      },
    },
  } as never)) as Array<{
    id: string
    workplaces?: Array<{ customer?: { name?: string | null } | null }>
    agentAssignments?: Array<{ agent?: { name?: string | null } | null }>
  }>
  const byId = new Map(rows.map((row) => [row.id, row]))
  return ranked
    .map((match) => {
      const row = byId.get(match.id)
      const names = (values: Array<string | null | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))]
      return {
        ...match,
        reasons: match.reasons.filter((reason): reason is string => Boolean(reason)),
        clinics: names((row?.workplaces ?? []).map((place) => place.customer?.name)),
        agents: names((row?.agentAssignments ?? []).map((assignment) => assignment.agent?.name)),
      }
    })
    // The same person first: name and number, then the name alone.
    .sort((a, b) => Number(b.exact) - Number(a.exact))
    .slice(0, 5)
}
