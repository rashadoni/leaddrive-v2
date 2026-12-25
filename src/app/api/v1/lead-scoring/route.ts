import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRls } from "@/lib/with-rls"
import { PiiMasker } from "@/lib/ai/pii-masker"
import type Anthropic from "@anthropic-ai/sdk"
import { anthropicOrRefusal, isAiUnavailable } from "@/lib/ai/gateway"
import { describeCompanyBusiness } from "@/lib/ai/company-business"
import { leadFacts, leadScoringPrompt, readLeadScore } from "@/lib/ai/lead-scoring-prompt"
import { answerText } from "@/lib/ai/small-task"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { modelConversionProbability } from "@/lib/leads/conversion-probability"
import { rescoredDetails } from "@/lib/ai/lead-scoring"

function getGrade(score: number): string {
  if (score >= 80) return "A"
  if (score >= 60) return "B"
  if (score >= 40) return "C"
  if (score >= 20) return "D"
  return "F"
}

const LANG_LABELS: Record<string, Record<string, string>> = {
  en: { strengths: "Strengths", gaps: "Gaps", hasEmail: "has email", hasPhone: "has phone", company: "company identified", strongSource: "strong source", priority: "priority", hasValue: "has estimated value", status: "status", noEmail: "no email", noPhone: "no phone", noNotes: "no notes" },
  ru: { strengths: "Сильные стороны", gaps: "Пробелы", hasEmail: "есть email", hasPhone: "есть телефон", company: "компания указана", strongSource: "сильный источник", priority: "приоритет", hasValue: "есть оценочная стоимость", status: "статус", noEmail: "нет email", noPhone: "нет телефона", noNotes: "нет заметок" },
  az: { strengths: "Güclü tərəflər", gaps: "Boşluqlar", hasEmail: "e-poçt var", hasPhone: "telefon var", company: "şirkət müəyyən edilib", strongSource: "güclü mənbə", priority: "prioritet", hasValue: "təxmini dəyər var", status: "status", noEmail: "e-poçt yoxdur", noPhone: "telefon yoxdur", noNotes: "qeyd yoxdur" },
}

// Localized labels for raw enum values interpolated into the reasoning text.
// Without these, the priority/source/status code values (e.g. "high", "referral",
// "qualified") leak as raw English into otherwise-localized reasoning strings.
const LANG_PRIORITY_VALUES: Record<string, Record<string, string>> = {
  en: { high: "high", medium: "medium", low: "low", urgent: "urgent", critical: "critical" },
  ru: { high: "высокий", medium: "средний", low: "низкий", urgent: "срочный", critical: "критический" },
  az: { high: "yüksək", medium: "orta", low: "aşağı", urgent: "təcili", critical: "kritik" },
}

const LANG_SOURCE_VALUES: Record<string, Record<string, string>> = {
  en: { website: "website", referral: "referral", cold_call: "cold call", linkedin: "LinkedIn", email: "email" },
  ru: { website: "веб-сайт", referral: "реферал", cold_call: "холодный звонок", linkedin: "LinkedIn", email: "email" },
  az: { website: "veb sayt", referral: "referans", cold_call: "soyuq zəng", linkedin: "LinkedIn", email: "email" },
}

const LANG_STATUS_VALUES: Record<string, Record<string, string>> = {
  en: { new: "new", contacted: "contacted", qualified: "qualified", converted: "converted", lost: "lost" },
  ru: { new: "новый", contacted: "связались", qualified: "квалифицирован", converted: "конвертирован", lost: "потерян" },
  az: { new: "yeni", contacted: "əlaqə quruldu", qualified: "kvalifikasiya edildi", converted: "çevrildi", lost: "itirildi" },
}

function localizeValue(map: Record<string, Record<string, string>>, locale: string, value: string | null | undefined): string {
  if (!value) return ""
  const table = map[locale] || map.en
  return table[value] || value
}

const LANG_FALLBACKS: Record<string, { ruleBasedFallback: string; aiComplete: string }> = {
  en: { ruleBasedFallback: "Da Vinci — rule-based analysis", aiComplete: "Da Vinci analysis complete" },
  ru: { ruleBasedFallback: "Da Vinci — анализ на основе правил", aiComplete: "Анализ Da Vinci завершён" },
  az: { ruleBasedFallback: "Da Vinci — qayda əsaslı təhlil", aiComplete: "Da Vinci təhlili tamamlandı" },
}

type ScoreResult = {
  score: number
  factors: Record<string, number>
  /** Only a probability the model itself returned; the rule-based scheme has none. */
  conversionProb: number | null
  reasoning: string
  /** Whether the model produced this result — not merely whether a key is configured. */
  aiPowered: boolean
}

// Rule-based fallback when no API key, or when the model call fails
function scoreLeadRuleBased(lead: any, locale: string = "en"): ScoreResult {
  const factors: Record<string, number> = {}
  let score = 0

  if (lead.email) { factors.email = 15; score += 15 }
  if (lead.phone) { factors.phone = 10; score += 10 }
  if (lead.companyName) { factors.company = 10; score += 10 }
  if (lead.source === "referral") { factors.source = 20; score += 20 }
  else if (lead.source === "website") { factors.source = 15; score += 15 }
  else if (lead.source === "email") { factors.source = 10; score += 10 }
  else if (lead.source) { factors.source = 5; score += 5 }
  if (lead.priority === "high") { factors.priority = 15; score += 15 }
  else if (lead.priority === "medium") { factors.priority = 10; score += 10 }
  else { factors.priority = 5; score += 5 }
  if (lead.estimatedValue && lead.estimatedValue > 0) { factors.value = 10; score += 10 }
  if (lead.status === "qualified") { factors.status = 15; score += 15 }
  else if (lead.status === "contacted") { factors.status = 10; score += 10 }
  else if (lead.status === "converted") { factors.status = 20; score += 20 }
  if (lead.notes && lead.notes.length > 10) { factors.notes = 5; score += 5 }

  score = Math.min(score, 100)
  // No conversionProb: this scheme adds up points and has no probability
  // model. It used to store round(score × 0.85), which the leads analytics tab
  // then printed as the lead's chance of converting.

  // Build meaningful reasoning from factors in user's language
  const L = LANG_LABELS[locale] || LANG_LABELS.en
  const positives: string[] = []
  const negatives: string[] = []
  if (factors.email) positives.push(L.hasEmail)
  if (factors.phone) positives.push(L.hasPhone)
  if (factors.company) positives.push(L.company)
  if (factors.source >= 15) positives.push(`${L.strongSource} (${localizeValue(LANG_SOURCE_VALUES, locale, lead.source)})`)
  if (factors.priority >= 10) positives.push(`${localizeValue(LANG_PRIORITY_VALUES, locale, lead.priority)} ${L.priority}`)
  if (factors.value) positives.push(L.hasValue)
  if (factors.status >= 15) positives.push(`${L.status}: ${localizeValue(LANG_STATUS_VALUES, locale, lead.status)}`)
  if (!lead.email) negatives.push(L.noEmail)
  if (!lead.phone) negatives.push(L.noPhone)
  if (!lead.notes || lead.notes.length <= 10) negatives.push(L.noNotes)

  const parts: string[] = []
  if (positives.length > 0) parts.push(`${L.strengths}: ${positives.join(", ")}`)
  if (negatives.length > 0) parts.push(`${L.gaps}: ${negatives.join(", ")}`)
  const fb = LANG_FALLBACKS[locale] || LANG_FALLBACKS.en
  const reasoning = parts.length > 0 ? parts.join(". ") + "." : fb.ruleBasedFallback

  return { score, factors, conversionProb: null, reasoning, aiPowered: false }
}

// AI-powered scoring with Claude: what it is told is src/lib/ai/lead-scoring-prompt.ts
async function scoreLeadWithAI(
  client: Anthropic,
  lead: any,
  context: { business: string; currency: string; activities: any[]; deals: any[] },
  locale: string = "en",
): Promise<ScoreResult> {
  try {
    const piiMasker = new PiiMasker()
    const facts = piiMasker.mask(leadFacts({ lead, currency: context.currency, activities: context.activities, deals: context.deals }))
    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 500,
      messages: [{ role: "user", content: leadScoringPrompt({ business: context.business, facts, today: new Date(), locale }) }],
    })

    const answer = readLeadScore(answerText(response.content), (text) => piiMasker.unmask(text))
    // Without the answer's words: they are about a person.
    if (!answer) throw new Error(`no score in the answer (stop_reason ${response.stop_reason})`)
    return {
      ...answer,
      reasoning: answer.reasoning || (LANG_FALLBACKS[locale] || LANG_FALLBACKS.en).aiComplete,
      aiPowered: true,
    }
  } catch (e) {
    console.error("Da Vinci scoring failed, using rule-based fallback:", e)
    return scoreLeadRuleBased(lead, locale)
  }
}

// GET — list leads with scores
export const GET = withRls(async (_req, { orgId }) => {
  const leads = await prisma.lead.findMany({
    where: { organizationId: orgId },
    orderBy: { score: "desc" },
  })

  return NextResponse.json({
    success: true,
    data: {
      leads: leads.map((l: any) => {
        const details = (l.scoreDetails as any) || {}
        return {
          id: l.id,
          contactName: l.contactName,
          companyName: l.companyName,
          email: l.email,
          phone: l.phone,
          source: l.source,
          status: l.status,
          priority: l.priority,
          score: l.score,
          scoreDetails: l.scoreDetails,
          grade: getGrade(l.score),
          // Only the model's own estimate; null otherwise — never the score × 0.85.
          conversionProb: modelConversionProbability(details),
          reasoning: details.reasoning || null,
          lastScoredAt: l.lastScoredAt,
          estimatedValue: l.estimatedValue,
          notes: l.notes,
          createdAt: l.createdAt.toISOString(),
        }
      }),
      total: leads.length,
    },
  })
})

// POST — score leads with Da Vinci (or rule-based fallback)
export const POST = withRls(async (req, { orgId }) => {
  const body = await req.json().catch(() => ({}))
  const leadId = body.leadId as string | undefined
  const locale = (body.locale as string) || "en"

  const where: any = { organizationId: orgId }
  if (leadId) where.id = leadId

  const readAt = new Date()
  const leads = await prisma.lead.findMany({ where })

  // The organization's key or the platform's, within its AI budget; without
  // either every lead is scored by the rules below.
  const ai = await anthropicOrRefusal(orgId, "lead-scoring")
  const client: Anthropic | null = isAiUnavailable(ai) ? null : ai
  const useAI = client !== null

  // The same for every lead of this press.
  const [business, currency] = useAI ? await Promise.all([describeCompanyBusiness(orgId), resolveOrgDefaultCurrency(orgId)]) : ["", ""]

  let scored = 0
  let scoredByModel = 0
  const results: Array<{ id: string; name: string; score: number; grade: string }> = []

  for (const lead of leads) {
    let result: ScoreResult

    if (useAI && client) {
      // Fetch related data for Da Vinci context
      const [activities, deals] = await Promise.all([
        prisma.activity.findMany({
          where: { organizationId: orgId, relatedType: "lead", relatedId: lead.id },
          orderBy: { createdAt: "desc" },
          take: 10,
        }).catch(() => []),
        // This customer's own deals: the person he became, or the company card he is tied to. Five deals of anybody
        // stood here, and the model took a stranger's purchase for this lead's.
        lead.contactId || lead.companyId
          ? prisma.deal.findMany({
              where: { organizationId: orgId, OR: [...(lead.contactId ? [{ contactId: lead.contactId }] : []), ...(lead.companyId ? [{ companyId: lead.companyId }] : [])] },
              orderBy: { createdAt: "desc" },
              take: 5,
            }).catch(() => [])
          : [],
      ])

      result = await scoreLeadWithAI(client, lead, { business, currency, activities, deals }, locale)
    } else {
      result = scoreLeadRuleBased(lead, locale)
    }

    const written = {
      score: result.score,
      // What others keep in there stays: TikTok finds its own lead again by the id in it.
      scoreDetails: rescoredDetails(lead.scoreDetails, {
        factors: result.factors,
        ...(result.conversionProb != null ? { conversionProb: result.conversionProb } : {}),
        grade: getGrade(result.score),
        reasoning: result.reasoning,
        // The model's own result, not "a key is configured": a failed call
        // falls back to the rule-based scheme, and used to be stamped true.
        aiPowered: result.aiPowered,
      }),
    }
    // One moment for both: the score's own write is no change of the lead, so the timer lets it stand
    // (modelScoreStands). A lead somebody changed while the model was thinking was scored as it stood before.
    const now = new Date()
    const { count } = await prisma.lead.updateMany({
      where: { id: lead.id, organizationId: orgId, updatedAt: lead.updatedAt },
      data: { ...written, lastScoredAt: now, updatedAt: now },
    })
    if (count === 0) await prisma.lead.update({ where: { id: lead.id }, data: { ...written, lastScoredAt: readAt } })

    results.push({ id: lead.id, name: lead.contactName, score: result.score, grade: getGrade(result.score) })
    scored++
    if (result.aiPowered) scoredByModel++
  }

  return NextResponse.json({
    success: true,
    data: {
      scored,
      // Whether Da Vinci scored them, not whether there is a key: a screen says it when the rules did.
      aiPowered: scoredByModel > 0,
      results,
    },
  })
})
