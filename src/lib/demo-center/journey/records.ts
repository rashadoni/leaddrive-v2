/**
 * Synthetic, session-scoped records for the guided journey.
 *
 * The prospect's own identity (name, company, position, masked contacts)
 * seeds a small CRM world: the campaign that «brought» them, their inbound
 * conversation, and — as the journey advances — their lead, task, deal and
 * quote. Every amount, date and message is a sample; nothing here reads a
 * tenant. Effects are applied per journey transition by
 * `applyTransitionEffects`, so refresh/retry replays the same result.
 */
import type { DemoJourneyState } from "./types"

export const DEMO_SOURCE_CHANNELS = ["website", "instagram", "whatsapp", "referral", "event"] as const
export type DemoSourceChannel = (typeof DEMO_SOURCE_CHANNELS)[number]

/**
 * A request's stored source, narrowed to a channel the scenario draws. One
 * function for every route that rebuilds the story: the page used the
 * request's channel while the assistant was handed a fixed «website», so Da
 * Vinci could describe a campaign the prospect was not looking at.
 */
export function demoSourceChannelOf(value: string | null | undefined): DemoSourceChannel {
  const candidate = (value ?? "").toLowerCase()
  return (DEMO_SOURCE_CHANNELS as readonly string[]).includes(candidate) ? (candidate as DemoSourceChannel) : "website"
}

export interface DemoProspectIdentity {
  readonly name: string
  readonly company: string
  readonly jobTitle: string | null
  /** Already masked by the server (`r***@company.az`). */
  readonly emailMasked: string
  /** Already masked by the server (`+994 ** *** 12 34`) or null. */
  readonly phoneMasked: string | null
  readonly sourceChannel: DemoSourceChannel
  /**
   * The modules the prospect asked for on the request form (`modules.ts`
   * ids), offered first in the demo. Absent: the form's defaults.
   */
  readonly interests?: readonly string[]
}

/** The synthetic manager who «works» the prospect's record. */
export const DEMO_MANAGER_NAME = "Aysel Məmmədova"

/**
 * What a product campaign can be sent through — and nothing else
 * (`src/lib/campaigns/send-campaign.ts`). The demo used to show «Veb-çat» and
 * «Instagram» campaigns, which the product cannot send.
 */
export type DemoCampaignType = "email" | "sms" | "whatsapp" | "telegram"

export interface DemoCampaignRecord {
  readonly id: string
  readonly name: string
  readonly type: DemoCampaignType
  readonly status: "sent"
  readonly audience: number
  readonly sent: number
  readonly opened: number
  readonly clicked: number
  readonly sentAt: string
  /** What was entered for the campaign; the product counts the budget as the cost once it has gone out (src/lib/campaigns/roi.ts). */
  readonly budget: number
  /**
   * The funnel the campaign ROI screen draws (`campaign-roi/page.tsx`):
   * recipients → sent → opened → clicked → deals → won, and the money the won
   * ones brought. There is no «leads» step: a lead carries no campaign, a deal
   * does — the manager picks it in the deal form («Kampaniya (ROI üçün)»).
   */
  readonly deals: number
  readonly wonDeals: number
  readonly revenue: number
}

/**
 * Opens, clicks, bounces and spam are recorded for e-mail campaigns only —
 * the campaign page says so itself when the campaign is of another type
 * (`campaigns.detailEngagementEmailOnly`); for the rest the demo shows «—»,
 * exactly like a live tenant.
 */
export function campaignRecordsEngagement(type: DemoCampaignType): boolean {
  return type === "email"
}

export interface DemoMessageRecord {
  readonly id: string
  readonly direction: "inbound" | "outbound"
  readonly author: string
  readonly text: string
  readonly at: string
  readonly ai: boolean
  /** Outbound demo messages never leave the session. */
  readonly delivery: "received" | "simulated"
}

export interface DemoAiDraft {
  readonly text: string
  /** 0–1, as the product's quality gate scores a draft. */
  readonly quality: number
  readonly reason: string
  readonly createdAt: string
}

export interface DemoConversationRecord {
  readonly id: string
  readonly channel: DemoSourceChannel
  readonly contactName: string
  readonly companyName: string
  readonly status: "opened" | "closed"
  readonly assignedTo: string
  readonly unread: number
  readonly messages: readonly DemoMessageRecord[]
  readonly aiDraft: DemoAiDraft | null
}

export type DemoLeadStatus = "new" | "contacted" | "qualified" | "converted" | "lost"

export interface DemoActivityRecord {
  readonly id: string
  readonly type: "note" | "call" | "email" | "meeting" | "message"
  readonly subject: string
  readonly description: string
  readonly createdAt: string
  readonly createdByName: string
}

export interface DemoTimelineEntry {
  readonly id: string
  readonly kind: "message" | "email" | "activity" | "task" | "call" | "deal" | "quote"
  readonly title: string
  readonly subtitle?: string
  readonly date: string
  readonly channel?: string
}

export interface DemoLeadRecord {
  readonly id: string
  readonly contactName: string
  readonly companyName: string
  readonly jobTitle: string | null
  readonly email: string
  readonly phone: string | null
  readonly source: DemoSourceChannel
  readonly sourceDetail: string
  readonly status: DemoLeadStatus
  readonly priority: "low" | "medium" | "high"
  readonly score: number
  /**
   * The score is the product's rules (src/lib/ai/lead-scoring.ts: five
   * factors, the seller's verdict weighs most). Da Vinci's explanation and its
   * conversion estimate exist only after «Da Vinci ilə yenidən hesabla» — the
   * demo used to print both as if the model had already run, the estimate
   * being the score × 0.6 the product itself stopped inventing (#383).
   */
  readonly scoreDetails: {
    readonly factors: Readonly<Record<string, number>>
    readonly daVinci: { readonly reasoning: string; readonly conversionPercent: number }
  }
  readonly estimatedValue: number
  readonly currency: "AZN"
  readonly assignedToName: string
  readonly createdAt: string
  readonly convertedAt: string | null
  readonly activities: readonly DemoActivityRecord[]
  readonly timeline: readonly DemoTimelineEntry[]
}

export interface DemoTaskRecord {
  readonly id: string
  /** The board's own number (`taskKey`), as the card prints it. */
  readonly taskKey: string
  readonly title: string
  readonly status: "todo" | "in_progress" | "done"
  readonly priority: "low" | "medium" | "high"
  readonly dueAt: string
  readonly assigneeName: string
  readonly relatedLeadId: string
  readonly createdAt: string
  /** What the AI wrote into the task when it qualified the conversation. */
  readonly description: readonly string[]
  readonly checklist: readonly string[]
  readonly comments: readonly { readonly id: string; readonly author: string; readonly text: string; readonly at: string }[]
}

export interface DemoDealRecord {
  readonly id: string
  readonly title: string
  readonly stageIndex: number
  readonly amount: number
  readonly currency: "AZN"
  readonly probability: number
  readonly expectedCloseAt: string
  readonly createdAt: string
  readonly wonAt: string | null
}

/**
 * Demo pipeline stages; the last one is the won stage.
 *
 * `labelKey` names a key in the product's own `deals` namespace, so the demo
 * says exactly what the product says. Real tenants keep their own vocabulary
 * (`orgStageVocabulary`) — this is the sample's, and it is never written
 * into a tenant. The probabilities are the product's default pipeline's
 * (`src/lib/constants.ts`).
 */
export const DEMO_DEAL_STAGES = [
  { key: "qualified", labelKey: "stageQualified", probability: 25 },
  { key: "proposal", labelKey: "stageProposal", probability: 50 },
  { key: "negotiation", labelKey: "stageNegotiation", probability: 75 },
  { key: "won", labelKey: "stageWon", probability: 100 },
] as const

export interface DemoQuoteLine {
  readonly id: string
  readonly product: string
  readonly quantity: number
  readonly unitPrice: number
}

/**
 * A quote as the product keeps it: lines, a discount, a total — no tax line.
 * The demo used to add «ƏDV 18%», which the product's quote does not have.
 */
export interface DemoQuoteRecord {
  readonly id: string
  readonly quoteNumber: string
  readonly status: "draft" | "sent" | "viewed" | "accepted"
  readonly lines: readonly DemoQuoteLine[]
  readonly validUntil: string
  readonly createdAt: string
  readonly sentAt: string | null
  readonly viewedAt: string | null
  readonly acceptedAt: string | null
  /**
   * Accepting a quote spawns a draft contract (`src/lib/cpq/spawn-contract.ts`,
   * numbered `<year>-<next>`, as the contract wizard numbers them); it does not touch the deal.
   */
  readonly contractNumber: string | null
}

export interface DemoJourneyRecords {
  readonly campaign: DemoCampaignRecord
  readonly conversation: DemoConversationRecord
  readonly lead: DemoLeadRecord | null
  readonly task: DemoTaskRecord | null
  readonly deal: DemoDealRecord | null
  readonly quote: DemoQuoteRecord | null
}

/**
 * The campaign that «brought» the prospect: always one the product can send.
 * A WhatsApp request comes from a WhatsApp campaign; every other request from
 * an e-mail one whose link led to the form.
 */
const CHANNEL_CAMPAIGN: Readonly<Record<DemoSourceChannel, { name: string; type: DemoCampaignType; sourceDetail: string }>> = {
  website: { name: "E-poçt: demo dəvəti", type: "email", sourceDetail: "leaddrive.az / demo forması" },
  instagram: { name: "E-poçt: CRM tanıtımı", type: "email", sourceDetail: "Instagram reklamı" },
  whatsapp: { name: "WhatsApp: yeni imkanlar", type: "whatsapp", sourceDetail: "WhatsApp Business" },
  referral: { name: "E-poçt: tərəfdaş tövsiyə proqramı", type: "email", sourceDetail: "Tərəfdaş tövsiyəsi" },
  event: { name: "E-poçt: CRM seminarına dəvət", type: "email", sourceDetail: "Bakı, seminar" },
}

/**
 * The channel the prospect's conversation came in on. Instagram Direct is not
 * offered to customers while Meta has not approved the app (refused 1.10 and
 * 8.10.2026; owner, 21.09: Instagram stays off screen until then), so a
 * prospect who saw an Instagram ad writes in the site's web chat.
 */
export const DEMO_CHANNEL_LABELS: Readonly<Record<DemoSourceChannel, string>> = {
  website: "Veb-çat",
  instagram: "Veb-çat",
  whatsapp: "WhatsApp",
  referral: "E-poçt",
  event: "E-poçt",
}

/** The product's own words for a campaign type (`campaigns.type*`). */
export const DEMO_CAMPAIGN_TYPE_KEYS: Readonly<Record<DemoCampaignType, "typeEmail" | "typeSms" | "typeWhatsapp" | "typeTelegram">> = {
  email: "typeEmail",
  sms: "typeSms",
  whatsapp: "typeWhatsapp",
  telegram: "typeTelegram",
}

function iso(base: Date, offsetMinutes: number): string {
  return new Date(base.getTime() + offsetMinutes * 60_000).toISOString()
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name
}

/** What the prospect sets on «Mövqelər və cəm»; the draft starts two below it. */
export const DEMO_QUOTE_LICENCES = 10

/** What each ending of the AI call leaves on the lead. */
export const DEMO_CALL_OUTCOME_COPY: Partial<Record<DemoJourneyState, { subject: string; note: string; title: string; subtitle: string; duration: string }>> = {
  CALL_RESULT_RECORDED: {
    subject: "AI zəngi — cavab verildi (2 dəq 04 san)",
    note: "Müştəri demo üçün sabah saat 11:00-ı seçdi. Nəticə: maraqlıdır.",
    title: "AI zəngi: cavab verildi, 2 dəq",
    subtitle: "Nəticə: maraqlıdır",
    duration: "2 dəq 04 san",
  },
  CALL_NO_ANSWER: { subject: "AI zəngi — cavab verilmədi", note: "Zəngə cavab verilmədi. Növbəti cəhd menecerin tapşırığındadır.", title: "AI zəngi: cavab verilmədi", subtitle: "Yenidən cəhd tapşırıqdadır", duration: "—" },
  CALL_BUSY: { subject: "AI zəngi — nömrə məşğul", note: "Nömrə məşğul idi; zəng təkrarlanacaq.", title: "AI zəngi: nömrə məşğul", subtitle: "Təkrar cəhd", duration: "—" },
  CALL_FAILED: { subject: "AI zəngi — texniki xəta", note: "Zəng texniki səbəbdən alınmadı.", title: "AI zəngi: alınmadı", subtitle: "Texniki xəta", duration: "—" },
  CALL_ATTENTION_REQUIRED: { subject: "AI zəngi — nəticə dəqiqləşdirilir", note: "Zəngin nəticəsi hələ gəlməyib; menecer yoxlayacaq.", title: "AI zəngi: nəticə gözlənilir", subtitle: "Menecer yoxlayır", duration: "—" },
  CALL_DECLINED: { subject: "AI zəngi — müştəri imtina etdi", note: "Müştəri zəngdən imtina etdi; hekayə zəngsiz davam edir.", title: "AI zəngi: müştəri imtina etdi", subtitle: "Zəngsiz davam", duration: "—" },
  CALL_BLOCKED: { subject: "AI zəngi — yoxlama keçmədi", note: "Nömrə təsdiqlənmədiyi üçün zəng edilmədi.", title: "AI zəngi: yoxlama keçmədi", subtitle: "Nömrə təsdiqlənməyib", duration: "—" },
  CALL_SKIPPED: { subject: "AI zəngi — bu sessiyada edilmədi", note: "Bu demo sessiyasında zəng edilmədi.", title: "AI zəngi bu sessiyada edilmədi", subtitle: "Zəngsiz davam", duration: "—" },
}

/**
 * Money on the demo's screens.
 *
 * `toLocaleString()` printed the accepted quote as «4,814.4» — one decimal,
 * which reads as an unfinished number on the screen a buyer studies hardest.
 * Whole sums stay whole (4,800 ₼), anything with qəpik gets both digits.
 */
export function demoMoney(amount: number): string {
  const fraction = Math.round(amount * 100) % 100 === 0 ? 0 : 2
  // The grouping is the browser's, exactly as the product's own screens print
  // it — a demo that switched to another convention mid-story would look like
  // two different products.
  return `${amount.toLocaleString(undefined, { minimumFractionDigits: fraction, maximumFractionDigits: fraction })} ₼`
}

/** The product's quote summary: subtotal, discount (none in the sample), total. */
export function quoteTotals(quote: Pick<DemoQuoteRecord, "lines">): { subtotal: number; discount: number; total: number } {
  const subtotal = quote.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
  return { subtotal, discount: 0, total: subtotal }
}

/** The product's checklist on a task the AI opens from a conversation (`QUALIFICATION_CHECKLIST`, src/lib/inbox/lead-qualification.ts). */
export const DEMO_QUALIFICATION_CHECKLIST = [
  "Əlaqə saxlanılsın",
  "Müştərinin yazışmasının qısa xülasəsi qeyd olunsun",
  "Nəticəni bölüş",
] as const

export function createJourneyRecords(identity: DemoProspectIdentity, now: Date): DemoJourneyRecords {
  const campaignMeta = CHANNEL_CAMPAIGN[identity.sourceChannel]
  return {
    campaign: {
      id: "cmp-demo-1",
      name: campaignMeta.name,
      type: campaignMeta.type,
      status: "sent",
      audience: 1240,
      sent: 1240,
      opened: 468,
      clicked: 97,
      sentAt: iso(now, -3 * 24 * 60),
      budget: 2400,
      deals: 6,
      wonDeals: 2,
      revenue: 9600,
    },
    conversation: {
      id: "conv-demo-1",
      channel: identity.sourceChannel,
      contactName: identity.name,
      companyName: identity.company,
      status: "opened",
      assignedTo: DEMO_MANAGER_NAME,
      unread: 1,
      messages: [
        {
          id: "msg-1",
          direction: "inbound",
          author: identity.name,
          text: `Salam! ${identity.company} üçün satış komandasına CRM axtarırıq. Lidləri və sövdələşmələri bir yerdə görmək istəyirik. Demo mümkündür?`,
          at: iso(now, -42),
          ai: false,
          delivery: "received",
        },
      ],
      // The AI agent may not name a time or promise a call
      // (src/lib/inbox/omnichannel-commitment-rules.ts) — the draft used to
      // offer «sabah 11:00 və ya 15:00», which the product's own guard strips.
      // It asks what the manager needs to know instead.
      aiDraft: {
        text: `Salam, ${firstName(identity.name)}! Təşəkkür edirik. LeadDrive-da lidlər, sövdələşmələr və bütün yazışmalar bir kartda toplanır. Demonu işinizə uyğun qurmaq üçün deyin: satış komandanız neçə nəfərdir və hansı kanallardan müraciət alırsınız?`,
        quality: 0.86,
        reason: "draft_mode",
        createdAt: iso(now, -40),
      },
    },
    lead: null,
    task: null,
    deal: null,
    quote: null,
  }
}

/**
 * Rebuilds the records a journey would hold at `state`, from the identity
 * alone.
 *
 * The server uses this so it never has to trust a snapshot posted by the
 * browser: the client may say which state it reached, but every string in
 * the result comes from the database or from this file. Walking the happy
 * path is enough because each effect is idempotent and keyed to its own
 * target state.
 */
export function rebuildRecordsAtState(
  identity: DemoProspectIdentity,
  state: DemoJourneyState,
  now: Date,
  happyPath: readonly DemoJourneyState[],
  /** How this session's call really ended, when it had one (`callStateOf`). */
  callState: DemoJourneyState | null = null,
): DemoJourneyRecords {
  // A call state off the happy path (queued, ringing, declined, failed…) sits
  // in the call's slot. It used to match no step of the path, so the loop ran
  // to the very end and the records came back with the deal already won —
  // which is what the assistant then described to a prospect still on the call.
  const offPath = (state === "CALLING" || state.startsWith("CALL_")) && !happyPath.includes(state)
  const stopAt: DemoJourneyState = offPath ? "CALL_SKIPPED" : state
  const atCallSlot = offPath ? state : callState
  let records = createJourneyRecords(identity, now)
  for (const step of happyPath) {
    records = applyTransitionEffects(records, step === "CALL_SKIPPED" && atCallSlot ? atCallSlot : step, identity, now)
    if (step === stopAt) break
  }
  return records
}

/**
 * How the call in these records ended — read back from the one timeline
 * entry every outcome writes. A module opened again is rebuilt from scratch,
 * and it must not turn a call that was answered into «no call this session».
 */
export function callStateOf(records: DemoJourneyRecords): DemoJourneyState | null {
  const title = records.lead?.timeline.find((entry) => entry.id === "tl-call")?.title
  if (!title) return null
  const match = (Object.entries(DEMO_CALL_OUTCOME_COPY) as Array<[DemoJourneyState, { title: string }]>).find(([, copy]) => copy.title === title)
  return match?.[0] ?? null
}

/**
 * Applies the record-level consequence of entering `to`. Idempotent per
 * target state: applying the same transition twice yields the same records,
 * which is what makes refresh and retry safe.
 */
export function applyTransitionEffects(
  records: DemoJourneyRecords,
  to: DemoJourneyState,
  identity: DemoProspectIdentity,
  now: Date,
): DemoJourneyRecords {
  const at = now.toISOString()
  switch (to) {
    case "CONVERSATION_OPENED":
      return { ...records, conversation: { ...records.conversation, unread: 0 } }

    case "AI_REPLIED": {
      const draft = records.conversation.aiDraft
      if (!draft || records.conversation.messages.some((message) => message.id === "msg-ai-1")) return records
      return {
        ...records,
        conversation: {
          ...records.conversation,
          aiDraft: null,
          messages: [
            ...records.conversation.messages,
            { id: "msg-ai-1", direction: "outbound", author: DEMO_MANAGER_NAME, text: draft.text, at, ai: true, delivery: "simulated" },
          ],
        },
      }
    }

    case "LEAD_CREATED": {
      if (records.lead) return records
      const campaignMeta = CHANNEL_CAMPAIGN[identity.sourceChannel]
      const inbound = records.conversation.messages[0]
      return {
        ...records,
        lead: {
          id: "lead-demo-1",
          contactName: identity.name,
          companyName: identity.company,
          jobTitle: identity.jobTitle,
          email: identity.emailMasked,
          phone: identity.phoneMasked,
          source: identity.sourceChannel,
          sourceDetail: campaignMeta.sourceDetail,
          status: "new",
          priority: "high",
          score: 72,
          scoreDetails: {
            // The product's own five factor keys (src/lib/ai/lead-scoring.ts,
            // labels in src/lib/leads/score-factor-labels.ts): anything else
            // falls back to a humanised English word on an Azerbaijani screen.
            factors: { contactCompleteness: 80, engagementLevel: 82, dealPotential: 74, sourceQuality: 88, recency: 95 },
            daVinci: {
              reasoning: "Müraciət konkretdir (satış komandası üçün CRM), şirkət və vəzifə doldurulub, ilk cavab 2 dəqiqə ərzində verilib. Demo istəyi — yüksək niyyət siqnalıdır.",
              conversionPercent: 41,
            },
          },
          estimatedValue: 4_800,
          currency: "AZN",
          assignedToName: DEMO_MANAGER_NAME,
          createdAt: at,
          convertedAt: null,
          activities: [
            {
              id: "act-1",
              type: "message",
              subject: "Gələn müraciət",
              description: inbound?.text ?? "",
              createdAt: inbound?.at ?? at,
              createdByName: identity.name,
            },
            {
              id: "act-2",
              type: "email",
              subject: "AI cavabı göndərildi (simulyasiya)",
              description: records.conversation.messages.find((message) => message.ai)?.text ?? "",
              createdAt: at,
              createdByName: DEMO_MANAGER_NAME,
            },
          ],
          timeline: [
            { id: "tl-1", kind: "message", title: "Gələn müraciət", subtitle: DEMO_CHANNEL_LABELS[identity.sourceChannel], date: inbound?.at ?? at, channel: identity.sourceChannel },
            { id: "tl-2", kind: "email", title: "AI cavabı (simulyasiya)", subtitle: DEMO_MANAGER_NAME, date: at },
            { id: "tl-3", kind: "activity", title: "Lid kartı yaradıldı", subtitle: `Mənbə: ${campaignMeta.sourceDetail}`, date: at },
          ],
        },
      }
    }

    case "LEAD_QUALIFIED": {
      if (!records.lead || records.lead.status === "qualified") return records
      return {
        ...records,
        lead: {
          ...records.lead,
          status: "qualified",
          timeline: [...records.lead.timeline, { id: "tl-4", kind: "activity", title: "Status: Kvalifikasiya edildi", subtitle: DEMO_MANAGER_NAME, date: at }],
        },
      }
    }

    // However a call ends, the card and the timeline say the same thing:
    // how long it took, how it ended, what the assistant noted.
    case "CALL_RESULT_RECORDED":
    case "CALL_NO_ANSWER":
    case "CALL_BUSY":
    case "CALL_FAILED":
    case "CALL_ATTENTION_REQUIRED":
    case "CALL_SKIPPED":
    case "CALL_DECLINED":
    case "CALL_BLOCKED": {
      if (!records.lead || records.lead.timeline.some((entry) => entry.id === "tl-call")) return records
      const outcome = DEMO_CALL_OUTCOME_COPY[to] ?? DEMO_CALL_OUTCOME_COPY.CALL_RESULT_RECORDED
      return {
        ...records,
        lead: {
          ...records.lead,
          activities: [
            ...records.lead.activities,
            { id: "act-call", type: "call", subject: outcome.subject, description: outcome.note, createdAt: at, createdByName: DEMO_MANAGER_NAME },
          ],
          timeline: [...records.lead.timeline, { id: "tl-call", kind: "call", title: outcome.title, subtitle: outcome.subtitle, date: at }],
        },
      }
    }

    // The task the product opens by itself when its AI judges a conversation
    // a real buyer's (src/lib/inbox/lead-qualification.ts): on the sales board,
    // titled «<category> — <name>», due in 24 hours, for the least loaded
    // seller, with the AI's summary and a checklist. The demo used to say a
    // status change created it — a manual qualification creates no task.
    case "TASK_CREATED": {
      if (records.task || !records.lead) return records
      const summary = `${identity.company} satış komandası üçün CRM axtarır: lidlər, sövdələşmələr və yazışmalar bir yerdə; demo istəyir.`
      const pitch = "Komandanın ölçüsünü və müraciətlərin gəldiyi kanalları dəqiqləşdirin; demonu onların gündəlik işi üzərində göstərin."
      return {
        ...records,
        task: {
          id: "task-demo-1",
          taskKey: "SAT-128",
          title: `Xüsusiyyət sorğusu — ${identity.name}`,
          status: "todo",
          priority: "high",
          dueAt: iso(now, 24 * 60),
          assigneeName: DEMO_MANAGER_NAME,
          relatedLeadId: records.lead.id,
          createdAt: at,
          description: [
            "AI kateqoriyası: Xüsusiyyət sorğusu",
            "AI etibarı: 91%",
            `Kanal: ${DEMO_CHANNEL_LABELS[identity.sourceChannel]}`,
            `Xülasə: ${summary}`,
            `Tövsiyə edilən təqdimat: ${pitch}`,
          ],
          checklist: [...DEMO_QUALIFICATION_CHECKLIST, `Müştərinin əsas marağı: ${summary}`, `Satıcı üçün təklif: ${pitch}`],
          comments: [],
        },
        lead: {
          ...records.lead,
          timeline: [...records.lead.timeline, { id: "tl-task", kind: "task", title: "Satış lövhəsində tapşırıq yaradıldı", subtitle: "Son tarix: 24 saat", date: at }],
        },
      }
    }

    case "DEAL_CREATED": {
      if (records.deal || !records.lead) return records
      return {
        ...records,
        // The deal names the campaign it came from (the deal form's
        // «Kampaniya (ROI üçün)»), which is what the campaign's funnel counts.
        campaign: { ...records.campaign, deals: records.campaign.deals + 1 },
        deal: {
          id: "deal-demo-1",
          title: `${identity.company} — LeadDrive CRM`,
          stageIndex: 0,
          amount: records.lead.estimatedValue,
          currency: "AZN",
          probability: DEMO_DEAL_STAGES[0].probability,
          expectedCloseAt: iso(now, 14 * 24 * 60),
          createdAt: at,
          wonAt: null,
        },
        lead: {
          ...records.lead,
          status: "converted",
          convertedAt: at,
          timeline: [...records.lead.timeline, { id: "tl-deal", kind: "deal", title: "Sövdələşməyə çevrildi", subtitle: `${identity.company} — LeadDrive CRM`, date: at }],
        },
      }
    }

    case "DEAL_ADVANCED": {
      if (!records.deal || records.deal.stageIndex >= 1) return records
      // The deal's feed says what the prospect just did: it used to jump from
      // «converted» straight to «quote accepted», as if the stage and the
      // sending had happened somewhere else.
      return {
        ...records,
        deal: { ...records.deal, stageIndex: 1, probability: DEMO_DEAL_STAGES[1].probability },
        lead: records.lead
          ? { ...records.lead, timeline: [...records.lead.timeline, { id: "tl-deal-stage", kind: "deal", title: "Mərhələ: Kvalifikasiya → Təklif", subtitle: `Ehtimal: ${DEMO_DEAL_STAGES[1].probability}%`, date: at }] }
          : records.lead,
      }
    }

    case "QUOTE_CREATED": {
      if (records.quote) return records
      return {
        ...records,
        quote: {
          id: "quote-demo-1",
          quoteNumber: "KT-2026-0418",
          status: "draft",
          // The prospect corrects the licence count on the «Mövqelər və cəm»
          // step (8 → 10), and the total lands on the lead's estimate
          // (4 800 ₼): the deal keeps one number from the card to the win.
          lines: [
            { id: "ql-1", product: "LeadDrive CRM · istifadəçi lisenziyası (illik)", quantity: 8, unitPrice: 390 },
            { id: "ql-2", product: "Omni-Channel modulu", quantity: 1, unitPrice: 900 },
          ],
          validUntil: iso(now, 14 * 24 * 60),
          createdAt: at,
          sentAt: null,
          viewedAt: null,
          acceptedAt: null,
          contractNumber: null,
        },
      }
    }

    case "QUOTE_SENT": {
      if (!records.quote || records.quote.status !== "draft") return records
      // The licence count the prospect corrected on the previous step.
      const lines = records.quote.lines.map((line) => (line.id === "ql-1" ? { ...line, quantity: DEMO_QUOTE_LICENCES } : line))
      const sent = { ...records.quote, lines, status: "sent" as const, sentAt: at }
      return {
        ...records,
        quote: sent,
        lead: records.lead
          ? { ...records.lead, timeline: [...records.lead.timeline, { id: "tl-quote-sent", kind: "quote", title: `Təklif göndərildi: ${sent.quoteNumber}`, subtitle: demoMoney(quoteTotals(sent).total), date: at }] }
          : records.lead,
      }
    }

    case "QUOTE_ACCEPTED": {
      if (!records.quote || records.quote.status === "accepted") return records
      // The product goes draft → sent → viewed → accepted
      // (QUOTE_TRANSITIONS, src/lib/cpq/types.ts): «viewed» is stamped by the
      // e-mail's tracking pixel, or marked by hand, before a quote is accepted.
      // Accepting it spawns a draft contract and leaves the deal alone.
      const accepted = {
        ...records.quote,
        status: "accepted" as const,
        viewedAt: records.quote.viewedAt ?? at,
        acceptedAt: at,
        contractNumber: `${new Date(at).getUTCFullYear()}-014`,
      }
      return {
        ...records,
        quote: accepted,
        lead: records.lead
          ? {
              ...records.lead,
              timeline: [
                ...records.lead.timeline,
                { id: "tl-quote-accepted", kind: "quote", title: "Təklif qəbul edildi", subtitle: demoMoney(quoteTotals(accepted).total), date: at },
                { id: "tl-contract", kind: "quote", title: "Müqavilə qaralaması yaradıldı", subtitle: accepted.contractNumber, date: at },
              ],
            }
          : records.lead,
      }
    }

    case "CLOSED_WON": {
      if (!records.deal || records.deal.wonAt) return records
      const wonIndex = DEMO_DEAL_STAGES.length - 1
      return {
        ...records,
        // Won money is attributed to the campaign the deal came from, so the
        // campaign's ROI moves with this one deal.
        campaign: { ...records.campaign, wonDeals: records.campaign.wonDeals + 1, revenue: records.campaign.revenue + records.deal.amount },
        deal: { ...records.deal, stageIndex: wonIndex, probability: 100, wonAt: at },
        lead: records.lead
          ? { ...records.lead, timeline: [...records.lead.timeline, { id: "tl-won", kind: "deal", title: "Sövdələşmə qazanıldı", subtitle: `Mənbə: ${records.campaign.name}`, date: at }] }
          : records.lead,
      }
    }

    default:
      return records
  }
}
