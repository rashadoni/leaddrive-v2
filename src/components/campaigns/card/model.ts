import { readWizardLetter, wizardLetterIsEmpty, type WizardLetter } from "@/lib/campaigns/wizard-letter"

/**
 * How a campaign stands for the person who opened it: started in the wizard, without a message, with nobody to get it,
 * ready, planned, planned and not gone on time, going out, stopped by the CRM, in its A/B test, and the three ends.
 */
export type CampaignGroup = "wizard" | "empty" | "people" | "ready" | "planned" | "late" | "sending" | "paused" | "testing" | "sent" | "failed" | "cancelled"
export type CampaignAct = "wizard" | "edit" | "send" | "plan" | "unplan" | "resume" | "stop" | "copy"

/** What the send really takes for the text (src/lib/campaigns/send-campaign.ts), in the same order. */
export type CampaignMessage =
  | { kind: "letter"; letter: WizardLetter }
  | { kind: "template"; templateId: string }
  | { kind: "whatsapp"; name: string; language: string | null; variables: [string, string][] }
  | { kind: "text"; text: string }
  /** An e-mail with neither a letter nor a template: the subject alone goes. */
  | { kind: "subject" }
  /** No text at all: people get the campaign's own name. */
  | { kind: "name" }

export interface StandingCampaign {
  type: string
  status: string
  subject?: string | null
  templateId?: string | null
  scheduledAt?: string | null
  isAbTest?: boolean
  flowData?: unknown
}

export const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value))
export const isPlanning = (status: string) => status === "draft" || status === "scheduled"
/** Written in the wizard: the wizard edits and sends it. */
export const isWizard = (campaign: StandingCampaign) => campaign.type === "email" && isRecord(campaign.flowData) && campaign.flowData.wizard === true

export function campaignMessage(campaign: StandingCampaign): CampaignMessage {
  const text = campaign.subject?.trim() ?? ""
  if (campaign.type === "email") {
    const letter = readWizardLetter(campaign.flowData)
    if (letter && !wizardLetterIsEmpty(letter)) return { kind: "letter", letter }
    if (campaign.templateId) return { kind: "template", templateId: campaign.templateId }
    return text ? { kind: "subject" } : { kind: "name" }
  }
  if (campaign.type === "whatsapp" && isRecord(campaign.flowData) && isRecord(campaign.flowData.whatsappTemplate)) {
    const { name, languageCode, variables } = campaign.flowData.whatsappTemplate
    if (typeof name === "string" && name) {
      return { kind: "whatsapp", name, language: typeof languageCode === "string" ? languageCode : null, variables: isRecord(variables) ? Object.entries(variables).map(([key, value]) => [key, String(value)]) : [] }
    }
  }
  return text ? { kind: "text", text } : { kind: "name" }
}

/** The schedule is read every minute: a plan this late has not gone by itself. */
const LATE_MS = 5 * 60_000

export function campaignGroup(campaign: StandingCampaign, has: { nobody: boolean }, now: number): CampaignGroup {
  switch (campaign.status) {
    case "scheduled": return campaign.scheduledAt && new Date(campaign.scheduledAt).getTime() + LATE_MS < now ? "late" : "planned"
    case "sending": case "paused": case "failed": case "cancelled": return campaign.status
    case "ab_testing": return "testing"
    case "draft": break
    default: return "sent"
  }
  if (isWizard(campaign)) return "wizard"
  const message = campaignMessage(campaign).kind
  if (!campaign.isAbTest && (message === "subject" || message === "name")) return "empty"
  return has.nobody ? "people" : "ready"
}

/** A date field's value that cannot be a plan: nothing written, or a time already gone. */
export const isPast = (at: string) => !(new Date(at).getTime() > Date.now())

/** The buttons of the band, the one to press now first. Each changes something, so a reader without the right gets none. */
export function bandActs(group: CampaignGroup, has: { write: boolean; wizard: boolean; whatsapp: boolean }): CampaignAct[] {
  if (!has.write) return []
  const send = has.wizard ? "wizard" : "send"
  const acts: Record<CampaignGroup, CampaignAct[]> = {
    wizard: ["wizard"],
    empty: ["edit", "send"],
    people: ["edit"],
    ready: ["send", "plan", "edit"],
    planned: [send, "plan", "unplan"],
    late: [send, "plan", "unplan"],
    // Only the WhatsApp queue can be stopped: the other channels go in one pass.
    sending: has.whatsapp ? ["stop"] : [],
    paused: ["resume", "stop"],
    testing: [],
    sent: ["copy"],
    failed: ["copy"],
    cancelled: ["copy"],
  }
  return acts[group]
}

/** «1 240», «1,240»: grouped the way the rest of the cards write a sum. */
export function numText(value: number, locale: string, digits = 0): string {
  const [whole, part] = Math.abs(value).toFixed(digits).split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, locale === "en" ? "," : "\u00a0")
  const rest = part?.replace(/0+$/, "")
  return `${value < 0 ? "−" : ""}${grouped}${rest ? `${locale === "en" ? "." : ","}${rest}` : ""}`
}
