/**
 * Every place the CRM spends money on AI, as the spend report names it. A
 * gateway call must say which one it is; the report groups `ai_usage` by
 * these ids, by provider and by agent.
 *
 * Pure data: the settings page imports this file directly (not the gateway
 * index, which reaches the database), so the labels live here, in the three
 * languages of the CRM, next to the id they name.
 */
type Label = { ru: string; az: string; en: string }

export const AI_FEATURES = {
  "davinci-chat": { ru: "Da Vinci — чат", az: "Da Vinci — çat", en: "Da Vinci — chat" },
  "ai-actions": { ru: "ИИ-действия (тексты, задачи, тональность)", az: "AI əməliyyatları (mətnlər, tapşırıqlar, ton)", en: "AI actions (texts, tasks, sentiment)" },
  "inbox-reply": { ru: "Переписка — ответы ИИ", az: "Yazışma — AI cavabları", en: "Inbox — AI replies" },
  "inbox-assist": { ru: "Переписка — подсказки оператору", az: "Yazışma — operatora təkliflər", en: "Inbox — operator suggestions" },
  "inbox-lead-qualification": { ru: "Переписка — квалификация лидов", az: "Yazışma — lidlərin kvalifikasiyası", en: "Inbox — lead qualification" },
  "inbox-customer-stage": { ru: "Переписка — стадия клиента", az: "Yazışma — müştəri mərhələsi", en: "Inbox — customer stage" },
  "inbox-reply-score": { ru: "Переписка — оценка ответа", az: "Yazışma — cavabın qiymətləndirilməsi", en: "Inbox — reply scoring" },
  "inbox-learning": { ru: "Переписка — обучение ИИ", az: "Yazışma — AI-ın öyrədilməsi", en: "Inbox — AI training" },
  "inbox-memory": { ru: "Переписка — память ИИ", az: "Yazışma — AI yaddaşı", en: "Inbox — AI memory" },
  "whatsapp-reply": { ru: "WhatsApp — ответы ИИ", az: "WhatsApp — AI cavabları", en: "WhatsApp — AI replies" },
  "web-chat": { ru: "Чат на сайте", az: "Saytda çat", en: "Website chat" },
  "portal-chat": { ru: "Портал клиента — чат", az: "Müştəri portalı — çat", en: "Customer portal — chat" },
  "booking-agent": { ru: "Встречи — агент WhatsApp", az: "Görüşlər — WhatsApp agenti", en: "Bookings — WhatsApp agent" },
  "telegram-staff": { ru: "Telegram-бот сотрудников", az: "Əməkdaşların Telegram botu", en: "Staff Telegram bot" },
  "demo-assistant": { ru: "Демо — ассистент", az: "Demo — assistent", en: "Demo — assistant" },
  "tickets": { ru: "Тикеты", az: "Tiketlər", en: "Tickets" },
  "complaints": { ru: "Жалобы", az: "Şikayətlər", en: "Complaints" },
  "deals": { ru: "Сделки — анализ и подсказки", az: "Sövdələşmələr — təhlil və təkliflər", en: "Deals — analysis and tips" },
  "contracts": { ru: "Договоры", az: "Müqavilələr", en: "Contracts" },
  "reports": { ru: "Отчёты и аналитика", az: "Hesabatlar və analitika", en: "Reports and analytics" },
  "lead-scoring": { ru: "Оценка лидов", az: "Lidlərin qiymətləndirilməsi", en: "Lead scoring" },
  "email-analysis": { ru: "Анализ писем", az: "Məktubların təhlili", en: "Email analysis" },
  "finance-bills": { ru: "Финансы — счёт поставщика из файла", az: "Maliyyə — təchizatçı hesabının fayldan oxunması", en: "Finance — a supplier's bill from a file" },
  "loyalty-receipts": { ru: "Лояльность — чеки акции с фото", az: "Loyallıq — kampaniya qəbzlərinin şəkildən oxunması", en: "Loyalty — campaign receipts from photos" },
  "cost-model": { ru: "Модель затрат", az: "Xərc modeli", en: "Cost model" },
  "products": { ru: "Товары — заполнение", az: "Məhsullar — doldurma", en: "Products — autofill" },
  "booking-pages": { ru: "Встречи — описание страницы", az: "Görüşlər — səhifə təsviri", en: "Bookings — page description" },
  "meeting-recap": { ru: "Итоги встреч", az: "Görüşlərin yekunları", en: "Meeting recaps" },
  "daily-briefing": { ru: "Утренняя сводка", az: "Səhər icmalı", en: "Morning briefing" },
  "automation": { ru: "Автоматизации ИИ", az: "AI avtomatlaşdırmaları", en: "AI automations" },
  "renewal": { ru: "Продления", az: "Yeniləmələr", en: "Renewals" },
  "social": { ru: "Соцмониторинг", az: "Sosial monitorinq", en: "Social monitoring" },
  "agent-test": { ru: "Проверка ИИ-агента", az: "AI agentinin yoxlanışı", en: "AI agent test" },
  "embeddings": { ru: "Поиск по смыслу", az: "Mənaya görə axtarış", en: "Semantic search" },
  "voice-assistant": { ru: "Голосовой ассистент", az: "Səsli assistent", en: "Voice assistant" },
  "call-transcription": { ru: "Расшифровка звонков", az: "Zənglərin transkripsiyası", en: "Call transcription" },
  "ai-call": { ru: "Звонки ИИ — разговор", az: "AI zəngləri — danışıq", en: "AI calls — conversation" },
  "call-analysis": { ru: "Разбор звонка после разговора", az: "Zəngdən sonra təhlil", en: "After-call analysis" },
  "call-quality": { ru: "Аналитика разговоров — сигналы и настроение", az: "Söhbət analitikası — siqnallar və əhval", en: "Conversation analytics — signals and mood" },
  "inbox-audio": { ru: "Переписка — расшифровка голосовых", az: "Yazışma — səsli mesajların transkripsiyası", en: "Inbox — voice message transcription" },
  "phone-line": { ru: "Телефонная линия заказов", az: "Sifariş telefon xətti", en: "Phone order line" },
  "phone-agent": { ru: "Телефонный ИИ-агент", az: "Telefon AI agenti", en: "Phone AI agent" },
  "whatsapp-orders": { ru: "Заказы аптек в WhatsApp", az: "Apteklərin WhatsApp sifarişləri", en: "Pharmacy orders in WhatsApp" },
} as const satisfies Record<string, Label>

export type AiFeature = keyof typeof AI_FEATURES

/** The providers an organization can bring its own key for. */
export const AI_PROVIDERS = ["anthropic", "gemini", "openai", "voyage", "google_vision", "google_speech", "openrouter"] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]

/**
 * Providers whose own key the organization can enter: those whose every call
 * goes through the gateway (stage 3, 2026-11-10). `google_speech` is the
 * organization's Google Cloud project (owner, 2026-11-30: «все расходы по
 * звонку нужно на него поставить… каждый тенант отдельно»): not a typed key
 * but a service-account file, which the phone line's Speech-to-Text takes
 * (google-service-account.ts). `openrouter` (owner, 2027-01-02) is the phone order
 * line's hearing and answers at our own voice service (voice-agent/live-chain-account.ts).
 */
export const SELF_KEY_PROVIDERS = ["anthropic", "gemini", "openai", "voyage", "google_vision", "google_speech", "openrouter"] as const satisfies readonly AiProvider[]

export function isSelfKeyProvider(provider: string): provider is (typeof SELF_KEY_PROVIDERS)[number] {
  return (SELF_KEY_PROVIDERS as readonly string[]).includes(provider)
}

function lang(locale?: string | null): keyof Label {
  return locale === "az" || locale === "en" ? locale : "ru"
}

/** The feature's name in the person's language; an unknown id reads as itself. */
export function aiFeatureLabel(feature: string, locale?: string | null): string {
  const label = (AI_FEATURES as Record<string, Label>)[feature]
  return label ? label[lang(locale)] : feature
}

/**
 * Which parts of the CRM call each provider whose key an organization can
 * bring — named as the menu names them, so a client can tell which key it
 * needs (owner, 2026-11-10: «как клиент поймёт, какой ключ для чего»). Each
 * use is open to an organization by its module (`hasModule`) and, where it
 * has one, its feature flag. Checked against the code that calls each
 * provider through the gateway on 2026-11-10:
 *
 *  - Claude: Da Vinci, the inbox (replies, hints, qualification, WhatsApp, web
 *    chat), deals and leads, contracts, tickets and the portal, social
 *    monitoring, reports and segments, the cost model — and smaller AI helpers.
 *  - Gemini: the voice assistant (Live), the phone order line (reading an
 *    order back out of a call's transcript).
 *  - OpenAI: VoIP calls (transcription, after-call analysis), voice messages
 *    in the inbox (Instagram, TikTok), video in social monitoring, photos of
 *    receipts, suppliers' bills and requisites (since 2026-12-24).
 *  - Voyage: semantic search in the knowledge base (also behind inbox replies)
 *    and in contracts.
 *  - Google Vision: text in photos and videos of social monitoring.
 */
export type AiUse = {
  /** Message key of the menu label: `nav.<key>` or `nav.groups.<key>`. */
  label: { nav: string } | { group: string }
  module: string
  feature?: string
}

export const AI_USES = {
  davinci: { label: { nav: "aiCenter" }, module: "ai" },
  inbox: { label: { group: "Communication" }, module: "omnichannel" },
  sales: { label: { group: "Sales" }, module: "sales" },
  contracts: { label: { group: "Contracts Control" }, module: "contracts" },
  support: { label: { group: "Support" }, module: "support" },
  social: { label: { group: "Social Monitoring" }, module: "social" },
  analytics: { label: { group: "Analytics" }, module: "analytics" },
  finance: { label: { group: "Finance" }, module: "finance" },
  loyalty: { label: { group: "Loyalty Program" }, module: "loyalty" },
  voice: { label: { nav: "voiceControl" }, module: "ai" },
  phoneOrders: { label: { nav: "pharmacyPhoneOrders" }, module: "sales", feature: "pharmacy_phone_orders" },
  voipCalls: { label: { nav: "voipCalls" }, module: "voip" },
  knowledgeBase: { label: { nav: "knowledgeBase" }, module: "support" },
} as const satisfies Record<string, AiUse>

export type AiUseId = keyof typeof AI_USES

export const PROVIDER_USES: Record<(typeof SELF_KEY_PROVIDERS)[number], readonly AiUseId[]> = {
  anthropic: ["davinci", "inbox", "sales", "contracts", "support", "social", "analytics", "finance"],
  gemini: ["voice", "voipCalls"],
  openai: ["voipCalls", "inbox", "social", "finance", "contracts", "loyalty"],
  voyage: ["knowledgeBase", "inbox", "contracts"],
  google_vision: ["social"],
  google_speech: ["phoneOrders"],
  openrouter: ["phoneOrders"],
}

/** Where a client gets its own key, and how the key begins. */
export const PROVIDER_KEY_SOURCE: Record<(typeof SELF_KEY_PROVIDERS)[number], { url: string; prefix: string }> = {
  anthropic: { url: "https://console.anthropic.com/settings/keys", prefix: "sk-ant-" },
  gemini: { url: "https://aistudio.google.com/app/apikey", prefix: "AIza" },
  openai: { url: "https://platform.openai.com/api-keys", prefix: "sk-" },
  voyage: { url: "https://dashboard.voyageai.com/api-keys", prefix: "pa-" },
  google_vision: { url: "https://console.cloud.google.com/apis/credentials", prefix: "AIza" },
  google_speech: { url: "https://console.cloud.google.com/iam-admin/serviceaccounts", prefix: "{" },
  openrouter: { url: "https://openrouter.ai/settings/keys", prefix: "sk-or-" },
}
