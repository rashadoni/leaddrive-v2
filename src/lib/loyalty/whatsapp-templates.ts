/**
 * The three WhatsApp templates of the loyalty messages (owner 2026-12-04,
 * «клиент видит баллы»): points added, points spent, «your card».
 *
 * They go from the company's own number, so they live in the company's own
 * WhatsApp account and Meta reviews them there. CRM submits them itself when
 * the messages are turned on — the company writes nothing.
 *
 * The words are the same for every company; only the company's name and the
 * numbers change. That is deliberate: a factual message about the customer's
 * own account is what Meta prices as «utility» ($0.0212 in Azerbaijan), and a
 * company free to add «come again» or an offer would turn it into «marketing»
 * ($0.086). Meta may still put a template in another category — the settings
 * card shows the category Meta gave, not the one we asked for.
 *
 * Meta's rules the wording keeps: a body neither starts nor ends with a
 * variable, a template parameter is one line, the button's address ends with
 * the variable (`/k/{{1}}` — the card token).
 */
import { prisma } from "@/lib/prisma"
import type { WhatsAppConfig } from "@/lib/whatsapp"
import type { Locale } from "@/i18n/routing"
import { publicAppBase } from "./card-link"

export const GRAPH_API_BASE = "https://graph.facebook.com/v21.0"

/** The texts the messages about points need; submitted when the messages are turned on. */
export const LOYALTY_TEMPLATE_KINDS = ["earned", "spent", "card"] as const
/**
 * «Накопили на награду» (owner 2026-12-07, the panel's «Напомнить в WhatsApp»):
 * submitted only when a company first reminds — a company that never reminds
 * keeps three texts, and the job's «are all texts approved» does not wait on it.
 */
export const REWARD_REMINDER_KIND = "reward_ready" as const
/**
 * «Отправить ссылку» on the wallet (owner 2026-12-15, Google opened Google
 * Wallet to every phone): submitted only when a company first invites, like
 * the reminder.
 */
export const WALLET_INVITE_KIND = "wallet_invite" as const
export type LoyaltyTemplateKind = (typeof LOYALTY_TEMPLATE_KINDS)[number] | typeof REWARD_REMINDER_KIND | typeof WALLET_INVITE_KIND

export const LOYALTY_TEMPLATE_NAMES: Record<LoyaltyTemplateKind, string> = {
  earned: "ld_loyalty_points_added",
  spent: "ld_loyalty_points_spent",
  card: "ld_loyalty_card",
  reward_ready: "ld_loyalty_reward_ready",
  wallet_invite: "ld_loyalty_wallet_invite",
}

/** Meta's language code for the organization's language. */
export function templateLanguage(locale: Locale): string {
  return locale
}

interface Wording {
  body: Record<LoyaltyTemplateKind, string>
  button: string
  footer: string
}

const WORDING: Record<Locale, Wording> = {
  az: {
    body: {
      earned: "Salam! «{{1}}» bonus proqramı: hesabınıza {{2}} xal yazıldı, balansınız {{3}} xaldır. Kartınız və hədiyyələr — aşağıdakı düymədə.",
      spent: "Salam! «{{1}}» bonus proqramı: hesabınızdan {{2}} xal çıxıldı, balansınız {{3}} xaldır. Kartınız və hədiyyələr — aşağıdakı düymədə.",
      card: "Salam! «{{1}}» bonus kartınız: balansınız {{2}} xaldır. Kassada kartdakı kodu göstərin.",
      reward_ready: "Salam! «{{1}}» bonus proqramı: balansınız {{2}} xaldır, bu «{{3}}» hədiyyəsi üçün kifayətdir. Kassada kartdakı kodu göstərin.",
      wallet_invite: "Salam! «{{1}}» bonus kartınızı indi telefonun cüzdanında, bank kartlarınızın yanında saxlaya bilərsiniz. Balansınız {{2}} xaldır. Aşağıdakı düymə ilə kartı açın və cüzdana əlavə edin.",
    },
    button: "Kartımı aç",
    footer: "Dayandırmaq üçün STOP yazın",
  },
  ru: {
    body: {
      earned: "Здравствуйте! Бонусная программа «{{1}}»: начислено баллов — {{2}}, на счёте сейчас — {{3}}. Карта и подарки — по кнопке ниже.",
      spent: "Здравствуйте! Бонусная программа «{{1}}»: списано баллов — {{2}}, на счёте сейчас — {{3}}. Карта и подарки — по кнопке ниже.",
      card: "Здравствуйте! Ваша карта бонусной программы «{{1}}»: на счёте сейчас — {{2}}. Покажите код из карты на кассе.",
      reward_ready: "Здравствуйте! Бонусная программа «{{1}}»: на счёте сейчас — {{2}}, этого хватает на подарок «{{3}}». Покажите код из карты на кассе.",
      wallet_invite: "Здравствуйте! Карту бонусной программы «{{1}}» теперь можно хранить в кошельке телефона, рядом с банковскими картами. На счёте сейчас — {{2}}. Откройте карту по кнопке ниже и добавьте её в кошелёк.",
    },
    button: "Открыть карту",
    footer: "Чтобы отписаться, напишите STOP",
  },
  en: {
    body: {
      earned: "Hello! «{{1}}» rewards: {{2}} points added, your balance is now {{3}} points. Your card and rewards are behind the button below.",
      spent: "Hello! «{{1}}» rewards: {{2}} points used, your balance is now {{3}} points. Your card and rewards are behind the button below.",
      card: "Hello! Your «{{1}}» rewards card: your balance is {{2}} points. Show the code on your card at the till.",
      reward_ready: "Hello! «{{1}}» rewards: your balance is {{2}} points, enough for «{{3}}». Show the code on your card at the till.",
      wallet_invite: "Hello! Your «{{1}}» rewards card can now live in your phone's wallet, next to your bank cards. Your balance is {{2}} points. Open the card below and add it to your wallet.",
    },
    button: "Open my card",
    footer: "Reply STOP to unsubscribe",
  },
}

const EXAMPLE: Record<LoyaltyTemplateKind, string[]> = {
  earned: ["Kofe Bağı", "12", "320"],
  spent: ["Kofe Bağı", "150", "170"],
  card: ["Kofe Bağı", "170"],
  reward_ready: ["Kofe Bağı", "240", "Pulsuz kofe"],
  wallet_invite: ["Kofe Bağı", "240"],
}

export function loyaltyTemplateWording(locale: Locale): Wording {
  return WORDING[locale] ?? WORDING.az
}

/** The body text a member receives, with the values in — what the settings preview shows. */
export function loyaltyMessagePreview(locale: Locale, kind: LoyaltyTemplateKind, values: string[]): string {
  return loyaltyTemplateWording(locale).body[kind].replace(/\{\{(\d)\}\}/g, (_, n: string) => values[Number(n) - 1] ?? "")
}

/** The template as Meta's «create» call takes it. */
export function loyaltyTemplateDefinition(kind: LoyaltyTemplateKind, locale: Locale, base: string = publicAppBase()) {
  const words = loyaltyTemplateWording(locale)
  return {
    name: LOYALTY_TEMPLATE_NAMES[kind],
    language: templateLanguage(locale),
    category: "UTILITY",
    components: [
      { type: "BODY", text: words.body[kind], example: { body_text: [EXAMPLE[kind]] } },
      { type: "FOOTER", text: words.footer },
      { type: "BUTTONS", buttons: [{ type: "URL", text: words.button, url: `${base}/k/{{1}}`, example: [`${base}/k/sample`] }] },
    ],
  }
}

export interface LoyaltyTemplateState {
  kind: LoyaltyTemplateKind
  /** APPROVED | PENDING | REJECTED | PAUSED | DISABLED | MISSING */
  status: string
  /** The category Meta gave — may differ from the one asked for. */
  category: string | null
}

type Fetch = typeof fetch

const TEMPLATE_VARIABLES: Record<LoyaltyTemplateKind, string[]> = {
  earned: ["1", "2", "3"],
  spent: ["1", "2", "3"],
  card: ["1", "2"],
  reward_ready: ["1", "2", "3"],
  wallet_invite: ["1", "2"],
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const body = await response.json().catch(() => null)
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {}
}

async function storeTemplate(
  organizationId: string,
  config: WhatsAppConfig,
  kind: LoyaltyTemplateKind,
  locale: Locale,
  meta: { id?: unknown; status?: unknown; category?: unknown },
) {
  const definition = loyaltyTemplateDefinition(kind, locale)
  const words = loyaltyTemplateWording(locale)
  const status = typeof meta.status === "string" && meta.status ? meta.status : "PENDING"
  const category = typeof meta.category === "string" && meta.category ? meta.category : "UTILITY"
  const metaTemplateId = typeof meta.id === "string" || typeof meta.id === "number" ? String(meta.id) : null
  const fields = {
    status,
    category,
    bodyText: words.body[kind],
    footerText: words.footer,
    buttons: definition.components[2].buttons,
    variables: TEMPLATE_VARIABLES[kind],
    lastSyncAt: new Date(),
  }
  await prisma.whatsAppTemplate.upsert({
    where: {
      organizationId_channelConfigId_name_language: {
        organizationId,
        channelConfigId: config.id,
        name: definition.name,
        language: definition.language,
      },
    },
    update: { ...fields, ...(metaTemplateId ? { metaTemplateId } : {}) },
    create: {
      organizationId,
      channelConfigId: config.id,
      name: definition.name,
      language: definition.language,
      metaTemplateId,
      ...fields,
    },
  })
  return { status, category }
}

/** Meta's current word on one of our templates, or null when it has none / cannot be asked. */
async function askMeta(config: WhatsAppConfig, name: string, language: string, doFetch: Fetch) {
  if (!config.businessAccountId) return null
  try {
    const response = await doFetch(
      `${GRAPH_API_BASE}/${config.businessAccountId}/message_templates?name=${encodeURIComponent(name)}&fields=id,name,status,category,language&limit=20`,
      { headers: { Authorization: `Bearer ${config.accessToken}` }, signal: AbortSignal.timeout(10_000) },
    )
    if (!response.ok) return null
    const body = await readJson(response)
    const rows = Array.isArray(body.data) ? (body.data as Array<Record<string, unknown>>) : []
    return rows.find((row) => row.name === name && row.language === language) ?? null
  } catch {
    return null
  }
}

/**
 * Make sure the templates (the three of the messages about points, unless
 * `kinds` names others) exist in the number's WhatsApp account: an
 * approved or pending one is only re-read; a missing one is submitted. Never
 * throws — a template Meta would not take is reported as such, and the
 * messages it would carry simply do not go until it is fixed.
 */
export async function ensureLoyaltyTemplates(
  organizationId: string,
  config: WhatsAppConfig,
  locale: Locale,
  deps: { fetch?: Fetch } = {},
  kinds: readonly LoyaltyTemplateKind[] = LOYALTY_TEMPLATE_KINDS,
): Promise<LoyaltyTemplateState[]> {
  const doFetch = deps.fetch ?? fetch
  const states: LoyaltyTemplateState[] = []
  for (const kind of kinds) {
    const definition = loyaltyTemplateDefinition(kind, locale)
    const existing = await askMeta(config, definition.name, definition.language, doFetch)
    if (existing) {
      states.push({ kind, ...(await storeTemplate(organizationId, config, kind, locale, existing)) })
      continue
    }
    if (!config.businessAccountId) {
      states.push({ kind, status: "MISSING", category: null })
      continue
    }
    try {
      const response = await doFetch(`${GRAPH_API_BASE}/${config.businessAccountId}/message_templates`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(definition),
        signal: AbortSignal.timeout(20_000),
      })
      const body = await readJson(response)
      if (!response.ok) {
        const error = body.error as { code?: unknown } | undefined
        console.warn(`[loyalty/whatsapp] template ${definition.name} refused by Meta`, typeof error?.code === "number" ? error.code : response.status)
        states.push({ kind, status: "REJECTED", category: null })
        continue
      }
      states.push({ kind, ...(await storeTemplate(organizationId, config, kind, locale, body)) })
    } catch (error) {
      console.warn(`[loyalty/whatsapp] template ${definition.name} not submitted`, error instanceof Error ? error.name : typeof error)
      states.push({ kind, status: "MISSING", category: null })
    }
  }
  return states
}

/** What our stored rows say, without asking Meta. */
export async function storedLoyaltyTemplates(
  organizationId: string,
  channelConfigId: string,
  locale: Locale,
  kinds: readonly LoyaltyTemplateKind[] = LOYALTY_TEMPLATE_KINDS,
): Promise<LoyaltyTemplateState[]> {
  const rows: Array<{ name: string; status: string; category: string }> = await prisma.whatsAppTemplate.findMany({
    where: {
      organizationId,
      channelConfigId,
      language: templateLanguage(locale),
      name: { in: kinds.map((kind) => LOYALTY_TEMPLATE_NAMES[kind]) },
    },
    select: { name: true, status: true, category: true },
  })
  return kinds.map((kind) => {
    const row = rows.find((candidate) => candidate.name === LOYALTY_TEMPLATE_NAMES[kind])
    return { kind, status: row?.status ?? "MISSING", category: row?.category ?? null }
  })
}
