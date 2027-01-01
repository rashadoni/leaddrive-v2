import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { isManagerOrAbove } from "@/lib/constants"
import { FREE_MAIL_DOMAINS } from "@/lib/company-mail/model"
import { PROSPECT_TO_CLOSED_WON } from "@/lib/demo-center/journey"
import { issueDemoGrant } from "@/lib/demo-center/issue-grant"
import { requestedModuleNames } from "@/lib/demo-center/requested-modules"
import { inDemoSalesOrganization } from "@/lib/demo-center/sales-org"
import { readTrialWants } from "@/lib/trial/trial"
import { TRIAL_WANT_WORDS } from "@/lib/trial/want-words"
import { trialInvite } from "@/lib/trial/signup-store"
import { LIVE_DEMO_STATUSES, closeOtherDemosOfCompany, refuseDemoRequest } from "./close-demo"
import { decisionUrl, sendOwnerAskLetter, sendRefusalLetter, sendTrialAllowedLetter } from "./letters"
import { decisionToken, readDecisionToken } from "./link"
import { DECISIONS_OF, type AskDecision, type AskKind, type AskState, type AskView } from "./rules"

/**
 * What waits for the owner's word, and what his word does (the rules — ./rules.ts).
 *
 * The rows are the ones the demo and the trial keep anyway: `demo_requests` and `trial_signups`. Both
 * belong to no company, so everything here runs under the RLS bypass, and an id only ever comes from
 * a signed address (./link.ts) or from a screen of the platform's administrator.
 */

/** Who decided, on the rows: the owner by his letter, not a user of anybody's CRM. */
const BY_LETTER = "owner-letter"
/** A press that is sending the letter right now holds the request this long; a dead one frees it after. */
const SENDING_MS = 2 * 60_000
/** The mockup's rule: a personal link for three days, in one browser. */
export const DEMO_LINK_DAYS = 3

const freeMail = (email: string) => FREE_MAIL_DOMAINS.includes(email.slice(email.lastIndexOf("@") + 1).toLowerCase())

const DEMO_STATE: Record<string, AskState> = { SUBMITTED: "waiting", UNDER_REVIEW: "waiting", FULFILLED: "allowed", REJECTED: "refused" }

type DemoRow = {
  id: string; name: string; company: string; jobTitle: string | null; email: string; phone: string | null; message: string | null
  requestedModules: string[]; locale: string; status: string; source: string; voen: string | null; registryState: string | null; abroadCountry: string | null
  reviewedAt: Date | null; createdAt: Date
}

async function demoRow(id: string): Promise<DemoRow | null> {
  return await runWithRlsBypass(() => prisma.demoRequest.findUnique({
    where: { id },
    select: {
      id: true, name: true, company: true, jobTitle: true, email: true, phone: true, message: true, requestedModules: true,
      locale: true, status: true, source: true, voen: true, registryState: true, abroadCountry: true, reviewedAt: true, createdAt: true,
    },
  }))
}

type TrialRow = {
  id: string; phone: string; companyName: string; personName: string; wants: string[]; locale: string; voen: string | null
  registryState: string | null; abroadCountry: string | null; email: string | null; cameFrom: string | null; askedAt: Date | null; decision: string | null
  decidedAt: Date | null; madeOrganizationId: string | null
}

async function trialRow(id: string): Promise<TrialRow | null> {
  return await runWithRlsBypass(() => prisma.trialSignup.findUnique({
    where: { id },
    select: {
      id: true, phone: true, companyName: true, personName: true, wants: true, locale: true, voen: true, registryState: true, abroadCountry: true,
      email: true, cameFrom: true, askedAt: true, decision: true, decidedAt: true, madeOrganizationId: true,
    },
  }))
}

/** «Франция» for FR, as the owner reads it. */
const countryName = (code: string | null): string | null => (code ? new Intl.DisplayNames(["ru"], { type: "region" }).of(code) ?? code : null)

/** What else came from this company: its other requests, and whether one of them is open now. A company abroad is known by the address alone. */
async function earlierOf(row: { voen: string | null; abroadCountry: string | null; email: string | null }, except: { demo?: string; trial?: string }): Promise<AskView["earlier"]> {
  const company = row.voen ? { voen: row.voen } : row.abroadCountry && row.email ? { voen: null, email: row.email } : null
  if (!company) return { count: 0, openNow: false }
  return await runWithRlsBypass(async () => {
    const [demos, trials, live] = await Promise.all([
      prisma.demoRequest.count({ where: { ...company, ...(except.demo ? { id: { not: except.demo } } : {}) } }),
      prisma.trialSignup.count({ where: { ...company, askedAt: { not: null }, ...(except.trial ? { id: { not: except.trial } } : {}) } }),
      prisma.demoGrant.count({
        where: { status: { in: LIVE_DEMO_STATUSES }, linkExpiresAt: { gt: new Date() }, request: { ...company, ...(except.demo ? { id: { not: except.demo } } : {}) } },
      }),
    ])
    return { count: Number(demos) + Number(trials), openNow: Number(live) > 0 }
  })
}

const demoView = async (row: DemoRow): Promise<AskView> => ({
  kind: "demo",
  state: DEMO_STATE[row.status] ?? "waiting",
  company: row.company,
  checked: row.registryState === "active",
  abroad: countryName(row.abroadCountry),
  person: row.name,
  jobTitle: row.jobTitle,
  email: row.email,
  freeMail: freeMail(row.email),
  phone: row.phone,
  phoneProven: false,
  wants: requestedModuleNames(row.requestedModules),
  message: row.message,
  site: row.source === "website" ? null : row.source,
  askedAt: row.createdAt.toISOString(),
  decidedAt: row.status === "SUBMITTED" ? null : row.reviewedAt?.toISOString() ?? null,
  earlier: await earlierOf(row, { demo: row.id }),
})

const trialView = async (row: TrialRow): Promise<AskView | null> => {
  if (!row.askedAt || !row.email) return null
  return {
    kind: "trial",
    state: row.madeOrganizationId ? "opened" : row.decision === "ALLOWED" ? "allowed" : row.decision === "REFUSED" ? "refused" : "waiting",
    company: row.companyName,
    checked: row.registryState === "active",
    abroad: countryName(row.abroadCountry),
    person: row.personName,
    jobTitle: null,
    email: row.email,
    freeMail: freeMail(row.email),
    phone: row.phone,
    phoneProven: true,
    wants: readTrialWants(row.wants).map((want) => TRIAL_WANT_WORDS[want]),
    message: null,
    site: row.cameFrom === "staffdrive" ? "staffdrive.app" : null,
    askedAt: row.askedAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    earlier: await earlierOf(row, { trial: row.id }),
  }
}

async function viewOf(kind: AskKind, id: string): Promise<AskView | null> {
  if (kind === "demo") {
    const row = await demoRow(id)
    return row ? await demoView(row) : null
  }
  const row = await trialRow(id)
  return row ? await trialView(row) : null
}

/** The ask an address names, as the owner's page shows it. Null: a made-up address, an old one, or no such ask. */
export async function readAsk(token: unknown, now: Date = new Date()): Promise<AskView | null> {
  const ask = readDecisionToken(token, now)
  return ask ? await viewOf(ask.kind, ask.id) : null
}

/**
 * Tell the owner of a new ask. Never throws: the ask is stored and stands in Demo Center either way,
 * and the person is told «we have it», which is true.
 */
export async function tellOwnerOfAsk(kind: AskKind, id: string): Promise<boolean> {
  try {
    const token = decisionToken(kind, id)
    const view = token ? await viewOf(kind, id) : null
    if (!token || !view) return false
    const sent = await sendOwnerAskLetter(view, token)
    if (!sent.success) console.error("[access-gate] the owner's letter was not delivered", { kind, id, error: sent.error })
    return sent.success
  } catch (error) {
    console.error("[access-gate] the owner was not told", { kind, id }, error)
    return false
  }
}

/** The person of the sales organisation a demo is issued on behalf of; the owner's word is what allows it. */
async function issuerOfDemos(): Promise<string> {
  const people = await inDemoSalesOrganization(async (organizationId): Promise<Array<{ id: string; role: string }>> =>
    await prisma.user.findMany({ where: { organizationId, isActive: true }, orderBy: { createdAt: "asc" }, select: { id: true, role: true }, take: 50 }),
  ).catch(() => null)
  return people?.value.find((user) => isManagerOrAbove(user.role))?.id ?? BY_LETTER
}

/** True — the demo's letter went; false — it did not, and the request waits again. «taken»: another press has it. */
async function allowDemo(row: DemoRow, now: Date): Promise<boolean | "taken"> {
  const taken = await runWithRlsBypass(() => prisma.demoRequest.updateMany({
    where: {
      id: row.id,
      OR: [{ status: { in: ["SUBMITTED", "REJECTED"] } }, { status: "UNDER_REVIEW", reviewedAt: { lt: new Date(now.getTime() - SENDING_MS) } }],
    },
    data: { status: "UNDER_REVIEW", reviewedAt: now, reviewedBy: BY_LETTER, rejectionReason: null },
  }))
  if (!taken.count) return "taken"
  await closeOtherDemosOfCompany({ voen: row.voen, emailAbroad: row.abroadCountry ? row.email : null, exceptRequestId: row.id, actor: BY_LETTER, now })
  const issued = await issueDemoGrant({
    request: row,
    actorUserId: await issuerOfDemos(),
    options: {
      scenarioId: PROSPECT_TO_CLOSED_WON.scenarioId,
      moduleIds: [],
      linkValidDays: DEMO_LINK_DAYS,
      sessionDurationMinutes: 120,
      inactivityMinutes: 30,
      locale: row.locale,
      // The call and the prospect's own Facebook Page are switched on per request in Demo Center.
      liveCallEnabled: false,
      liveSocialEnabled: false,
    },
    now,
  }).catch((error: unknown) => {
    console.error("[access-gate] the demo was not issued", { requestId: row.id }, error)
    return null
  })
  if (issued?.ok) return true
  if (issued) console.error("[access-gate] the demo was not issued", { requestId: row.id, code: issued.code })
  await runWithRlsBypass(() => prisma.demoRequest.updateMany({ where: { id: row.id, status: "UNDER_REVIEW" }, data: { status: "SUBMITTED" } }))
  return false
}

async function allowTrial(row: TrialRow, now: Date): Promise<boolean | "taken"> {
  const invite = trialInvite(row.id, now)
  if (!invite || !row.email) return false
  const taken = await runWithRlsBypass(() => prisma.trialSignup.updateMany({
    where: { id: row.id, madeOrganizationId: null, askedAt: { not: null }, OR: [{ decision: null }, { decision: "REFUSED" }] },
    data: { decision: "ALLOWED", decidedAt: now },
  }))
  if (!taken.count) return "taken"
  const sent = await sendTrialAllowedLetter({ to: row.email, name: row.personName, company: row.companyName, locale: row.locale, cameFrom: row.cameFrom, invite })
    .catch((error: unknown) => ({ success: false, error: error instanceof Error ? error.message : "unknown" }))
  if (sent.success) return true
  console.error("[access-gate] the trial's letter was not delivered", { signupId: row.id, error: sent.error })
  // Nobody was told, so nothing was decided: the button is there to be pressed again.
  await runWithRlsBypass(() => prisma.trialSignup.updateMany({ where: { id: row.id, decision: "ALLOWED", decidedAt: now, madeOrganizationId: null }, data: { decision: null, decidedAt: null } }))
  return false
}

export type DecisionOutcome =
  | { kind: "bad_link" }
  /** Somebody decided before, or this state has no such button: how things stand. */
  | { kind: "already"; view: AskView }
  /** «Allow» was pressed and the person's letter did not go: nothing is open. */
  | { kind: "letter_failed"; view: AskView }
  | { kind: "done"; view: AskView }

/** The owner's word. Two presses, two tabs or two phones end in one decision and one letter. */
export async function decideAsk(token: unknown, decision: AskDecision, now: Date = new Date()): Promise<DecisionOutcome> {
  const ask = readDecisionToken(token, now)
  const before = ask ? await viewOf(ask.kind, ask.id) : null
  if (!ask || !before) return { kind: "bad_link" }
  const after = async (kind: "already" | "letter_failed" | "done"): Promise<DecisionOutcome> => ({ kind, view: (await viewOf(ask.kind, ask.id)) ?? before })
  if (!DECISIONS_OF[before.state].includes(decision)) return { kind: "already", view: before }

  if (ask.kind === "demo") {
    const row = (await demoRow(ask.id))!
    if (decision === "allow") {
      const sent = await allowDemo(row, now)
      return await after(sent === "taken" ? "already" : sent ? "done" : "letter_failed")
    }
    const refused = await refuseDemoRequest({ id: row.id, actor: BY_LETTER, reason: decision === "close" ? "Closed by the owner" : "Refused by the owner", now })
    if (!refused) return await after("already")
    if (refused.wasWaiting) await sendRefusalLetter({ kind: "demo", to: row.email, name: row.name, locale: row.locale, source: row.source }).catch((error) => console.error("[access-gate] the refusal was not sent", { requestId: row.id }, error))
    return await after("done")
  }

  const row = (await trialRow(ask.id))!
  if (decision === "allow") {
    const sent = await allowTrial(row, now)
    return await after(sent === "taken" ? "already" : sent ? "done" : "letter_failed")
  }
  const refused = await runWithRlsBypass(() => prisma.trialSignup.updateMany({
    where: { id: row.id, madeOrganizationId: null, askedAt: { not: null }, decision: decision === "close" ? "ALLOWED" : null },
    data: { decision: "REFUSED", decidedAt: now },
  }))
  if (!refused.count) return await after("already")
  if (decision === "refuse" && row.email) await sendRefusalLetter({ kind: "trial", to: row.email, name: row.personName, locale: row.locale }).catch((error) => console.error("[access-gate] the refusal was not sent", { signupId: row.id }, error))
  return await after("done")
}

export type WaitingAsk = { kind: AskKind; id: string; company: string; person: string; askedAt: Date; url: string }

/** Everything that waits for the owner's word, the newest first: what Demo Center puts on top, each with its own page. */
export async function waitingAsks(now: Date = new Date()): Promise<WaitingAsk[]> {
  const [demos, trials]: [
    Array<{ id: string; company: string; name: string; createdAt: Date }>,
    Array<{ id: string; companyName: string; personName: string; askedAt: Date | null }>,
  ] = await runWithRlsBypass(async () => await Promise.all([
    prisma.demoRequest.findMany({
      // Requests from before the gate have no company to answer about; they stay in the list below.
      where: { status: "SUBMITTED", OR: [{ voen: { not: null } }, { abroadCountry: { not: null } }] },
      orderBy: { createdAt: "desc" }, take: 50, select: { id: true, company: true, name: true, createdAt: true },
    }),
    prisma.trialSignup.findMany({
      where: { askedAt: { not: null }, decision: null, madeOrganizationId: null },
      orderBy: { askedAt: "desc" }, take: 50, select: { id: true, companyName: true, personName: true, askedAt: true },
    }),
  ]))
  const asks = [
    ...demos.map((row) => ({ kind: "demo" as const, id: row.id, company: row.company, person: row.name, askedAt: row.createdAt })),
    ...trials.map((row) => ({ kind: "trial" as const, id: row.id, company: row.companyName, person: row.personName, askedAt: row.askedAt ?? now })),
  ].sort((left, right) => right.askedAt.getTime() - left.askedAt.getTime())
  return asks.flatMap((ask) => {
    const token = decisionToken(ask.kind, ask.id, now)
    return token ? [{ ...ask, url: decisionUrl(token) }] : []
  })
}

/** The allowed person proved their number again: the letter with their invite goes once more. */
export async function resendTrialLetter(id: string, now: Date = new Date()): Promise<boolean> {
  const row = await trialRow(id)
  const invite = trialInvite(id, now)
  if (!row?.email || !invite || row.decision !== "ALLOWED" || row.madeOrganizationId) return false
  const sent = await sendTrialAllowedLetter({ to: row.email, name: row.personName, company: row.companyName, locale: row.locale, cameFrom: row.cameFrom, invite })
    .catch(() => ({ success: false }))
  return sent.success
}
