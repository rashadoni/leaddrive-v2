/**
 * «Tapıntılar» read from the database. The facts of the last thirty days are read whole — nothing older is kept
 * (monitoring-age-retention.ts) — and the shelves, the filters and the figures are counted from them in `model.ts`.
 */
import { prisma, logAudit } from "@/lib/prisma"
import { LEAD_CLOSED_STATUSES, TASK_DONE_STATUSES, TICKET_CLOSED_STATUSES } from "@/lib/crm-metrics"
import { effectiveMonitoringPlatform } from "@/lib/social/effective-platform"
import { mergeMonitoringAuthorIdentities, monitoringAuthorIdentity, type MonitoringAuthorIdentity, type MonitoringAuthorIdentityInput } from "@/lib/social/mention-author-scope"
import { recordSocialRelevanceFeedback } from "@/lib/social/relevance-feedback"
import { loadOrganizationZone } from "@/lib/ticketing/customer-locale"
import { calmFindings, countShelves, findingShelf, findingTone, matchFindings, shelfRows, type FindingAsk, type FindingDecision, type FindingFact, type FindingShelf, type FindingTone } from "./model"
import { findingsWhere } from "./where"
import { readReprints, type Reprint } from "@/lib/social/news-watch/story"

const KEPT_DAYS = 30
/** Thirty days of the largest client are far below it; at the edge the screen says it counted the newest. */
const READ_AT_MOST = 6000

export interface FindingBrand { id: string; name: string; logoUrl: string | null; /** Not paused by the company. */ active: boolean }

export interface FindingView {
  id: string
  shelf: FindingFact["shelf"]
  tone: FindingTone
  place: string
  kind: "news" | "video" | "comment" | "post"
  brands: string[]
  /** The brand's names met in the text: the screen marks them. */
  words: string[]
  author: string | null
  handle: string | null
  at: string
  title: string | null
  text: string
  url: string | null
  /** The publication a comment stands under. */
  parentUrl: string | null
  image: string | null
  views: number | null
  /** Other sites and channels that printed the same piece. */
  reprints: Reprint[]
  phone: string | null
  wantsToBuy: boolean
  decision: { kind: FindingDecision; href: string | null; who: string | null; at: string | null } | null
  /** The decision can be taken back: nothing was made of it elsewhere. */
  undo: boolean
}

export interface FindingsPage {
  brands: FindingBrand[]
  counts: Record<FindingShelf, number>
  calm: number
  rows: FindingView[]
  total: number
  places: string[]
  capped: boolean
  zone: string
  /** When it was read: «all seen» closes nothing that came later. */
  asOf: string
}

interface Row {
  id: string; platform: string; url: string | null; canonicalUrl: string | null; parentPostUrl: string | null
  text: string; authorName: string | null; authorHandle: string | null; sentiment: string | null; status: string
  ticketId: string | null; taskId: string | null; leadId: string | null; publishedAt: Date | null; createdAt: Date; reach: number; engagement: number
  subjectMatches: Array<{ subjectId: string }>; legalCases: Array<{ id: string }>
}

async function identityOf(organizationId: string): Promise<MonitoringAuthorIdentity> {
  const subjects: MonitoringAuthorIdentityInput[] = await prisma.monitoringSubject.findMany({
    where: { organizationId, status: { not: "deleted" } },
    select: {
      name: true,
      aliases: { where: { isNegative: false }, select: { kind: true, value: true } },
      sources: {
        where: { OR: [{ relationType: { in: ["OWNED", "OFFICIAL"] } }, { source: { ownership: "owned" } }] },
        select: { source: { select: { id: true, platform: true, sourceType: true, handle: true, url: true, query: true } } },
      },
    },
  })
  return mergeMonitoringAuthorIdentities(subjects.map((subject) => monitoringAuthorIdentity(subject)))
}

/** `null` — the record is gone; then the finding was looked at and nothing is left open. */
async function openRecords(organizationId: string, rows: readonly Row[]) {
  const ids = (key: "ticketId" | "taskId" | "leadId") => [...new Set(rows.map((row) => row[key]).filter((id): id is string => Boolean(id)))]
  const [tickets, tasks, leads] = [ids("ticketId"), ids("taskId"), ids("leadId")]
  const [ticketRows, taskRows, leadRows]: Array<Array<{ id: string; status: string }>> = await Promise.all([
    tickets.length ? prisma.ticket.findMany({ where: { organizationId, id: { in: tickets } }, select: { id: true, status: true } }) : [],
    tasks.length ? prisma.task.findMany({ where: { organizationId, id: { in: tasks }, deletedAt: null }, select: { id: true, status: true } }) : [],
    leads.length ? prisma.lead.findMany({ where: { organizationId, id: { in: leads } }, select: { id: true, status: true } }) : [],
  ])
  const map = (found: Array<{ id: string; status: string }>, closed: readonly string[]) => new Map(found.map((one) => [one.id, !closed.includes(one.status)]))
  const open = { ticketId: map(ticketRows, TICKET_CLOSED_STATUSES), taskId: map(taskRows, TASK_DONE_STATUSES), leadId: map(leadRows, LEAD_CLOSED_STATUSES) }
  return (row: Row, key: keyof typeof open): boolean | null => (row[key] ? open[key].get(row[key]!) ?? null : null)
}

export interface FindingFacts { facts: FindingFact[]; capped: boolean; zone: string; now: Date }

export async function loadFindingFacts(organizationId: string, now = new Date()): Promise<FindingFacts> {
  const since = new Date(now.getTime() - KEPT_DAYS * 86_400_000)
  const [identity, zone] = await Promise.all([identityOf(organizationId), loadOrganizationZone(organizationId)])
  const read = (scope: "others" | "official"): Promise<Row[]> => prisma.socialMention.findMany({
    where: findingsWhere(organizationId, scope, identity, since),
    orderBy: [{ publishedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
    take: READ_AT_MOST,
    select: {
      id: true, platform: true, url: true, canonicalUrl: true, parentPostUrl: true, text: true, authorName: true, authorHandle: true,
      sentiment: true, status: true, ticketId: true, taskId: true, leadId: true, publishedAt: true, createdAt: true, reach: true, engagement: true,
      subjectMatches: {
        where: scope === "others" ? { status: "MATCHED", reason: { not: "parent_post_match" } } : { OR: [{ status: "MATCHED" }, { reason: { startsWith: "official_author" } }] },
        select: { subjectId: true },
      },
      legalCases: { where: { status: { in: ["open", "included"] } }, select: { id: true }, take: 1 },
    },
  })
  const [others, own] = await Promise.all([read("others"), read("official")])
  const open = await openRecords(organizationId, others)
  const fact = (row: Row, isOwn: boolean): FindingFact => ({
    id: row.id,
    own: isOwn,
    brands: [...new Set(row.subjectMatches.map((match) => match.subjectId))],
    place: effectiveMonitoringPlatform(row),
    tone: findingTone(row.sentiment),
    at: row.publishedAt ?? row.createdAt,
    createdAt: row.createdAt,
    text: row.text,
    author: [row.authorName, row.authorHandle].filter(Boolean).join(" "),
    reactions: Math.max(0, row.engagement),
    views: Math.max(0, row.reach),
    ...findingShelf({ own: isOwn, status: row.status, ticketOpen: open(row, "ticketId"), taskOpen: open(row, "taskId"), leadOpen: open(row, "leadId"), legalOpen: row.legalCases.length > 0 }),
  })
  return {
    facts: [...others.map((row) => fact(row, false)), ...own.map((row) => fact(row, true))],
    capped: others.length === READ_AT_MOST || own.length === READ_AT_MOST,
    zone,
    now,
  }
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {})
const said = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)
const SIGNS: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", laquo: "«", raquo: "»", ndash: "–", mdash: "—", hellip: "…" }
/** News sites write «&ldquo;» into their feeds: a person reads the sign itself. */
export const readable = (text: string): string => text.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]{2,6}));/gi, (whole, ten, sixteen, name) => {
  const code = ten ? Number(ten) : sixteen ? parseInt(sixteen, 16) : 0
  return code >= 32 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : (name && SIGNS[name.toLowerCase()]) ?? whole
})
/** An address a person may press: a scheme of the web and no other. */
const link = (value: unknown): string | null => { const url = said(value); return url && /^https?:\/\//i.test(url) ? url : null }

export async function readViews(organizationId: string, facts: readonly FindingFact[], mayLegal: boolean): Promise<FindingView[]> {
  if (!facts.length) return []
  const rows = await prisma.socialMention.findMany({
    where: { organizationId, id: { in: facts.map((fact) => fact.id) } },
    select: {
      id: true, contentKind: true, sourceType: true, text: true, url: true, canonicalUrl: true, parentPostUrl: true, authorName: true, authorHandle: true,
      reach: true, sourceMetadata: true, matchedTerm: true, handledBy: true, handledAt: true, ticketId: true, taskId: true, leadId: true,
      subjectMatches: { select: { matchedAliasIds: true, subject: { select: { name: true, aliases: { select: { id: true, value: true } } } } } },
      mediaObservations: { where: { purgedAt: null, OR: [{ thumbnailUrl: { not: null } }, { mediaType: "IMAGE" }] }, orderBy: { createdAt: "desc" }, take: 1, select: { id: true } },
    },
  })
  const people: Array<{ id: string; name: string | null }> = await prisma.user.findMany({
    where: { organizationId, id: { in: [...new Set(rows.map((row: { handledBy: string | null }) => row.handledBy).filter((id: string | null): id is string => Boolean(id)))] as string[] } },
    select: { id: true, name: true },
  })
  const nameOf = new Map(people.map((person) => [person.id, person.name]))
  // A task is named by whoever does it: «Tapşırıq verildi: Aynur», not by whoever gave it.
  const given = facts.flatMap((fact) => (fact.decision === "task" ? rows.filter((row: { id: string; taskId: string | null }) => row.id === fact.id && row.taskId).map((row: { taskId: string | null }) => row.taskId as string) : []))
  const tasks: Array<{ id: string; assignedTo: string | null }> = given.length ? await prisma.task.findMany({ where: { organizationId, id: { in: given } }, select: { id: true, assignedTo: true } }) : []
  const doers: Array<{ id: string; name: string | null }> = tasks.length ? await prisma.user.findMany({ where: { organizationId, id: { in: tasks.flatMap((task) => task.assignedTo ?? []) } }, select: { id: true, name: true } }) : []
  const doerOf = (taskId: string | null) => doers.find((person) => person.id === tasks.find((task) => task.id === taskId)?.assignedTo)?.name ?? null
  const byId = new Map<string, any>(rows.map((row: { id: string }) => [row.id, row])) // eslint-disable-line @typescript-eslint/no-explicit-any
  return facts.flatMap((fact): FindingView[] => {
    const row = byId.get(fact.id)
    if (!row) return []
    const meta = record(row.sourceMetadata)
    const triage = record(meta.socialTriage)
    const news = fact.place === "web"
    const comment = ["COMMENT", "REPLY"].includes(String(row.contentKind).toUpperCase()) || ["comment", "reply"].includes(row.sourceType)
    const title = news ? said(meta.headline) : null
    const url = link(row.url) ?? link(row.canonicalUrl)
    const parentUrl = comment ? link(row.parentPostUrl) ?? link(meta.parentPostUrl) ?? link(meta.postUrl) : null
    const href = { ticket: row.ticketId && `/tickets/${row.ticketId}`, task: row.taskId && `/tasks/${row.taskId}`, lead: row.leadId && `/leads/${row.leadId}`, legal: mayLegal ? "/social-monitoring?scope=all&view=legal" : null } as Record<string, string | null>
    const names = row.subjectMatches.flatMap((match: { matchedAliasIds: string[]; subject: { name: string; aliases: Array<{ id: string; value: string }> } | null }) =>
      match.subject ? [match.subject.name, ...match.subject.aliases.filter((alias) => match.matchedAliasIds.includes(alias.id)).map((alias) => alias.value)] : [])
    return [{
      id: fact.id,
      shelf: fact.shelf,
      tone: fact.tone,
      place: fact.place,
      kind: news ? "news" : comment ? "comment" : fact.place === "youtube" || fact.place === "tiktok" ? "video" : "post",
      brands: fact.brands,
      words: [...new Set([...names, row.matchedTerm].filter((word): word is string => Boolean(word)))],
      author: news ? said(meta.publisherDomain) ?? said(row.authorHandle) ?? said(row.authorName) : said(row.authorName) ?? said(row.authorHandle),
      handle: news || !said(row.authorName) ? null : said(row.authorHandle)?.replace(/^@/, "") ?? null,
      at: fact.at.toISOString(),
      title: title && readable(title),
      text: readable(title ? said(meta.description) ?? row.text.split("\n").slice(1).join("\n").trim() : row.text),
      url: url ?? parentUrl,
      parentUrl: url && parentUrl !== url ? parentUrl : null,
      image: row.mediaObservations[0] ? `/api/v1/social/media-preview/${encodeURIComponent(row.mediaObservations[0].id)}` : news ? link(meta.imageUrl) : null,
      views: row.reach > 0 ? row.reach : null,
      reprints: readReprints(meta),
      phone: said(record(meta.phoneLead).phone) ?? said(record(meta.phoneLead).normalizedPhone),
      wantsToBuy: triage.leadIntent === true,
      decision: fact.decision ? { kind: fact.decision, href: href[fact.decision] ?? null, who: fact.decision === "task" ? doerOf(row.taskId) : row.handledBy ? nameOf.get(row.handledBy) ?? null : null, at: row.handledAt?.toISOString() ?? null } : null,
      undo: fact.shelf === "done" && !row.ticketId && !row.taskId && !row.leadId,
    }]
  })
}

export async function readBrands(organizationId: string): Promise<FindingBrand[]> {
  const subjects = await prisma.monitoringSubject.findMany({
    where: { organizationId, status: { in: ["active", "paused"] } },
    orderBy: [{ status: "asc" }, { name: "asc" }], // «active» before «paused»
    select: { id: true, name: true, status: true, visualReferences: { where: { status: "active", referenceType: "LOGO" }, orderBy: { updatedAt: "desc" }, take: 1, select: { imageUrl: true } } },
  })
  return subjects.map((subject: { id: string; name: string; status: string; visualReferences: Array<{ imageUrl: string }> }) => ({ id: subject.id, name: subject.name, logoUrl: subject.visualReferences[0]?.imageUrl ?? null, active: subject.status === "active" }))
}

/** Whoever may not read the legal desk sees the case as work somebody has, and no shelf of its own. */
export function withoutLegal(facts: FindingFact[]): FindingFact[] {
  return facts.map((fact) => (fact.shelf === "legal" ? { ...fact, shelf: "work", decision: "seen" } : fact))
}

export async function loadFindingsPage(organizationId: string, ask: FindingAsk & { take: number }, viewer: { mayLegal: boolean }, now = new Date()): Promise<FindingsPage> {
  const [read, brands] = await Promise.all([loadFindingFacts(organizationId, now), readBrands(organizationId)])
  const facts = viewer.mayLegal ? read.facts : withoutLegal(read.facts)
  const matched = matchFindings(facts, ask, read)
  const rows = shelfRows(matched, ask.shelf)
  return {
    brands,
    counts: countShelves(matched),
    calm: calmFindings(matched).length,
    rows: await readViews(organizationId, rows.slice(0, ask.take), viewer.mayLegal),
    total: rows.length,
    places: [...new Set(facts.map((fact) => fact.place))],
    capped: read.capped,
    zone: read.zone,
    asOf: read.now.toISOString(),
  }
}

export type FindingAction = "seen" | "replied" | "not_ours" | "undo"
const STATUS: Record<FindingAction, string> = { seen: "reviewed", replied: "replied", not_ours: "ignored", undo: "new" }

/**
 * One decision about one finding. What was made of it elsewhere — a ticket, a task, a lead, a case — is not undone from
 * here, and a colleague's decision is not written over: only a finding nothing was made of changes its shelf (`false` otherwise, and for another organization's).
 */
export async function decideFinding(organizationId: string, userId: string, id: string, action: FindingAction): Promise<boolean> {
  const changed = await prisma.socialMention.updateMany({
    where: { organizationId, id, status: action === "undo" ? { not: "new" } : "new", ticketId: null, taskId: null, leadId: null, purgedAt: null },
    data: { status: STATUS[action], handledBy: action === "undo" ? null : userId, handledAt: action === "undo" ? null : new Date() },
  })
  if (!changed.count) return false
  if (action === "undo") await prisma.socialRelevanceFeedback.deleteMany({ where: { organizationId, mentionId: id, feedbackType: "NOT_RELEVANT" } })
  if (action === "not_ours") {
    const matches: Array<{ subjectId: string }> = await prisma.socialMentionSubjectMatch.findMany({ where: { organizationId, mentionId: id, status: "MATCHED" }, select: { subjectId: true } })
    for (const subjectId of new Set(matches.map((match) => match.subjectId))) {
      // The weekly quality report reads these; an archived brand has none, and the decision stands without it.
      await recordSocialRelevanceFeedback(organizationId, userId, { mentionId: id, subjectId, feedbackType: "NOT_RELEVANT" }).catch((error) => console.error("[findings] feedback not kept", error))
    }
  }
  await logAudit(organizationId, `social_finding_${action}`, "social_mention", id, undefined, { userId })
  return true
}

/** «Narazı olmayanların hamısına baxdım»: exactly those the person was shown the number of. */
export async function markCalmSeen(organizationId: string, userId: string, ask: Omit<FindingAsk, "shelf">, asOf: Date): Promise<number> {
  const read = await loadFindingFacts(organizationId)
  const ids = calmFindings(matchFindings(read.facts, ask, read), asOf).map((fact) => fact.id)
  if (!ids.length) return 0
  const changed = await prisma.socialMention.updateMany({
    where: { organizationId, id: { in: ids }, status: "new", ticketId: null, taskId: null, leadId: null },
    data: { status: STATUS.seen, handledBy: userId, handledAt: new Date() },
  })
  await logAudit(organizationId, "social_findings_seen", "social_mention", "bulk", String(changed.count), { userId })
  return changed.count
}
