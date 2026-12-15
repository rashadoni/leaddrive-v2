import { NextResponse, type NextRequest } from "next/server"

import { logAudit, prisma } from "@/lib/prisma"
import { phoneOrdersEnabled } from "@/lib/pharmacy-orders/orders"
import { runWithRlsBypass } from "@/lib/rls-context"
import { lineOpening, ZEYTUN_INBOUND_CLOSING, ZEYTUN_TRANSFER_PHRASE, ZEYTUN_CANCEL_PHRASE, LINE_COMPANY_USES, LINE_NOTES_MAX_CHARS, lineCompanyCost } from "@/lib/voice-agent/pharmacy/zeytun-inbound-pilot"
import { salesDesk, ZEYTUN_SALES_DESK } from "@/lib/voice-agent/pharmacy/zeytun-pharmacy-identity"
import { lineNotesLength, lineSpeechSchema, readLineSpeech } from "@/lib/voice-agent/pharmacy/zeytun-line-speech"
import { withRlsAuth } from "@/lib/with-rls"

/**
 * What the phone order line says (owner, 2026-10-31, mockup «Давай»): the
 * greeting, the goodbye and the company's notes. Everyone who sees phone
 * orders reads it; only the organization's admin changes it. The line takes
 * the change on its next call (zeytun-inbound-pilot.ts, action session).
 */
const DEFAULTS = { greeting: ZEYTUN_SALES_DESK, closing: ZEYTUN_INBOUND_CLOSING }
/**
 * The company's name (owner, 2026-12-13: «чтоб для biznesdoktoru тенантке я мог
 * изменять на другие названия»). The form shows the name the code's own texts
 * say; that name is stored as empty, so the organization the line was built for
 * keeps its texts byte for byte. The greeting follows the name until the
 * organization writes a greeting of its own.
 */
const DEFAULT_COMPANY = "Zeytun Pharmaceuticals"
/** What a name costs the notes: the rules name the company in `uses` places, `free` characters each are the code's own. */
const COMPANY_COST = { uses: LINE_COMPANY_USES, free: "Zeytun".length }
/**
 * The whole first phrase, as the caller hears it: the line adds the pharmacy
 * question itself, and it differs by whose number calls. Built by the line's
 * own function around a placeholder, so the page cannot show other words than
 * a call has (owner, 2026-12-14).
 */
const SAMPLE = (guid: string, name: string) => ({ guid, name, address: null })
const OPENINGS = {
  unknown: lineOpening("{greeting}", []),
  known: lineOpening("{greeting}", [SAMPLE("1", "92 Yasamal")]),
  shared: lineOpening("{greeting}", [SAMPLE("1", "92 Yasamal"), SAMPLE("2", "15 Nəsimi")]),
}
const mayEdit = (role: string) => role === "admin" || role === "superadmin"

async function settingsOf(orgId: string) {
  const org = await runWithRlsBypass(() => prisma.organization.findUnique({ where: { id: orgId }, select: { settings: true } }))
  return org?.settings ?? null
}
/** The form shows the words the line says now: an empty greeting or goodbye is the default one. */
function shown(settings: unknown) {
  const speech = readLineSpeech(settings)
  return { ...speech, company: speech.company || DEFAULT_COMPANY,
    greeting: speech.greeting || salesDesk(speech.company), closing: speech.closing || DEFAULTS.closing }
}

export const GET = withRlsAuth("deals", "read", async (_req: NextRequest, auth) => {
  if (!(await phoneOrdersEnabled(auth.orgId))) return NextResponse.json({ error: "not_found" }, { status: 404 })
  return NextResponse.json({ data: { speech: shown(await settingsOf(auth.orgId)),
    defaults: { ...DEFAULTS, company: DEFAULT_COMPANY, greetingFor: salesDesk("{company}") }, openings: OPENINGS,
    notesMax: LINE_NOTES_MAX_CHARS, companyCost: COMPANY_COST, canEdit: mayEdit(auth.role) } })
})

export const PUT = withRlsAuth("deals", "write", async (req: NextRequest, auth) => {
  if (!(await phoneOrdersEnabled(auth.orgId))) return NextResponse.json({ error: "not_found" }, { status: 404 })
  if (!mayEdit(auth.role)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const parsed = lineSpeechSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0]
    return NextResponse.json({ error: "invalid", field: typeof field === "string" ? field : null }, { status: 400 })
  }
  const stored = readLineSpeech(await settingsOf(auth.orgId))
  // A form opened before the name existed sends none: the name stays as it is.
  const named = parsed.data.company === undefined ? stored.company ?? "" : parsed.data.company
  const company = named === DEFAULT_COMPANY ? "" : named
  // The default words are stored as empty: a later change of the code's text reaches this organization too.
  // The greeting the form showed for the name before this save is such a default as well: it follows the new name.
  const { greeting, closing, manner, knowledge, rules } = parsed.data
  const texts = { greeting, closing, manner, knowledge, rules }
  const speech = { ...texts,
    greeting: [DEFAULTS.greeting, salesDesk(stored.company), salesDesk(company)].includes(texts.greeting) ? "" : texts.greeting,
    closing: texts.closing === DEFAULTS.closing ? "" : texts.closing,
    ...(company ? { company } : {}) }
  // The station hangs up on the goodbye: the transfer and cancel phrases would end the call mid-way.
  // Case and the dotted/dotless i aside: the station folds the goodbye the same loose way.
  const folded = (text: string) => text.toLowerCase().replace(/ı/gu, "i").replace(/[^\p{L}\p{N}]/gu, "")
  if (speech.closing && [ZEYTUN_TRANSFER_PHRASE, ZEYTUN_CANCEL_PHRASE].some(phrase => folded(phrase) === folded(speech.closing))) {
    return NextResponse.json({ error: "invalid", field: "closing" }, { status: 400 })
  }
  // A longer name is said in every place the rules name the company: the notes have that much less room.
  const notesMax = LINE_NOTES_MAX_CHARS - lineCompanyCost(speech.company)
  if (lineNotesLength(speech) > notesMax) return NextResponse.json({ error: "too_long", notesMax }, { status: 400 })
  await runWithRlsBypass(() => prisma.$transaction(async tx => {
    const org = await tx.organization.findUnique({ where: { id: auth.orgId }, select: { settings: true } })
    const settings = (org?.settings && typeof org.settings === "object" && !Array.isArray(org.settings) ? org.settings : {}) as Record<string, unknown>
    const section = (settings.pharmacyPhoneOrders && typeof settings.pharmacyPhoneOrders === "object" ? settings.pharmacyPhoneOrders : {}) as Record<string, unknown>
    await tx.organization.update({ where: { id: auth.orgId },
      data: { settings: { ...settings, pharmacyPhoneOrders: { ...section, lineSpeech: speech } } } })
  }))
  logAudit(auth.orgId, "update", "organization", auth.orgId, "pharmacy phone orders: line speech",
    { newValue: { own: Object.entries(speech).filter(([, text]) => text).map(([key]) => key) } })
  return NextResponse.json({ data: { speech: shown({ pharmacyPhoneOrders: { lineSpeech: speech } }) } })
})
