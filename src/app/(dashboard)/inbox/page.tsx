"use client"

/**
 * Whelp-grade omni-channel inbox — Phase 1 SHELL (new screen, parallel to the
 * live `/inbox`). 4-zone workspace: folders rail · conversation list · message
 * thread · customer context panel. Wired to the existing `/api/v1/inbox`.
 *
 * Phase 1 = layout + real data (conversations, messages, channel filter, send
 * reply). Interactive primitives that need data the current API doesn't carry
 * (assignment, status, snooze, tags, notes) are rendered as clearly-labelled
 * placeholders — NOT faked — and light up in Phases 2–4. See
 * docs/inbox-whelp-redesign.md.
 *
 * The legacy `/inbox` screen is intentionally left untouched until this reaches
 * parity and is verified.
 */
import { nativeTikTokReplyTarget } from "@/lib/tiktok-messaging/identity"
import { Fragment, useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { cn } from "@/lib/utils"
import { normalizeInboxFolderName } from "@/lib/inbox-folder-name"
import { toast } from "sonner"
import { MessagePhoto } from "@/components/inbox/message-photo"
import { storedMessageAdReferral } from "@/lib/inbox/ad-referral-view"
import { isAudioPreview, isImagePreview, isTikTokPlayerUrl, isVideoPreview, sharedPostLabel } from "@/lib/media-preview"
import { readJsonSafely } from "@/lib/http/read-json-safely"
import { applySnippetVariables, type MessageSnippetLike } from "@/lib/inbox/snippet-vars"
import { QUOTE_CHANNELS, quotePreview, storedCorrection, storedEdit, storedQuote, storedQuotedExternalId } from "@/lib/inbox/message-quote"
import { WhatsAppTemplateDialog } from "@/components/inbox/whatsapp-template-dialog"
import { MaterialPickDialog } from "@/components/inbox/materials/material-picker"
import { useMaterialWords } from "@/components/inbox/materials/material-words"
import { lightPicture } from "@/lib/client/material-file"
import { sendInParts } from "@/lib/client/send-in-parts"
import { materialTypeOf } from "@/lib/inbox/materials/limits"
import { whatsappCallAuditLines } from "@/lib/whatsapp-call-audit"
import { channelAccountLine, channelAccountShortLabel, sameChannelAddress } from "@/lib/inbox/conversation-channel"
import { callStatusWord, callSummaryLine } from "@/lib/inbox/call-summary"
import { META_OUTSIDE_WINDOW, hoursSinceCustomerWrote, metaWindowNotice } from "@/lib/inbox/meta-reply-window"
import { INSTAGRAM_COMMENT_TEXT_ONLY, privateReplyAvailable, storedInstagramComment } from "@/lib/social/instagram-comments"
import { dialFailureDiagnostic, formatDialDiagnostic } from "@/lib/calls/dial-diagnostics"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { InboxBulkBar } from "@/components/inbox/inbox-bulk-bar"
import { BulkCloseDialog } from "@/components/inbox/bulk-close-dialog"
import { AssigneeTransferDialog } from "@/components/inbox/assignee-transfer-dialog"
import { HelpButton } from "@/components/help/help-button"
import { Hint } from "@/components/hint"
import {
  LeadAssigneePicker,
  useLeadBlockerText,
  type LeadAssigneeOption,
  type LeadPromotionOption,
} from "@/components/inbox/lead-assignee-picker"
import { leadConversionBlockers } from "@/lib/inbox/lead-conversion-blockers"
import { ClickToCallButton } from "@/components/call-widget"
import { WhatsAppCallControls } from "@/components/inbox/whatsapp-call-controls"
import { WhatsAppOutboundCallControl } from "@/components/inbox/whatsapp-outbound-call-control"
import { InboxChannelAccounts } from "@/components/inbox/inbox-channel-accounts"
import { AiDraftPanel } from "@/components/inbox/ai-draft-panel"
import { ContactLinkBar } from "@/components/inbox/contact-link-bar"
import { useListWindow } from "@/components/inbox/use-list-window"
import { newestMessageMs, takeEarlyInboxList } from "@/lib/inbox/early-list"
import { useCustomerThread } from "@/components/inbox/use-customer-thread"
import { defaultReplyTarget, replyTargetsOf, threadConversationIds } from "@/lib/inbox/thread-conversations"
import { AiDebugDrawer } from "@/components/inbox/ai-debug-drawer"
import { MessageDeliveryStatus } from "@/components/inbox/message-delivery-status"
import { ChannelLogo } from "@/components/inbox/channel-logo"
import { InboxTodayCard } from "@/components/inbox/inbox-today-card"
import {
  CHIP_TONE_CLASS, TAG_DOT_CLASS, conversationResponder, conversationRowChips, labelCounts,
  separatorDayLabel, tagTone, threadChannelCounts, threadSeparators,
} from "@/lib/inbox/dense-inbox"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Search, Send, Plus, Loader2, Inbox as InboxIcon, ArrowLeft,
  User, Users, UserX, UserPlus, Ban, Hash, Folder, Check, Clock,
  Paperclip, Smile, Sparkles, Zap, SlidersHorizontal,
  Mail, Phone, Eye, CalendarClock, ChevronDown, ChevronRight, X, RotateCcw, CheckCircle2,
  Trash2, Megaphone, AtSign, Smartphone, PanelRight, Menu, MessageCircle, Globe, Lock, ExternalLink,
  Reply, Pencil,
} from "lucide-react"
import { messageAuthor } from "@/lib/inbox/message-author"
import { checkPermission, type Role } from "@/lib/permissions"
import { DealForm } from "@/components/deal-form"
import { PanelCard } from "@/components/inbox/customer-panel/panel-card"
import { CustomerCard } from "@/components/inbox/customer-panel/customer-card"
import { QuickActions } from "@/components/inbox/customer-panel/quick-actions"
import { JourneyCard } from "@/components/inbox/customer-panel/journey-card"
import { DealCard } from "@/components/inbox/customer-panel/deal-card"
import { ReminderCard } from "@/components/inbox/customer-panel/reminder-card"
import { AiMemoryCard } from "@/components/inbox/customer-panel/ai-memory-card"
import { MeetingDialog } from "@/components/inbox/customer-panel/meeting-dialog"
import { useConversationPanel } from "@/components/inbox/customer-panel/use-conversation-panel"
import { ConversationLearningBanner, LearningAnswerMark, useConversationLearning } from "@/components/inbox-learning/conversation-learning"
import { placeholderPreview, placeholderView, voiceTranscript } from "@/lib/inbox/media-placeholder"
import { threadHeaderActionInline, threadHeaderTier, type ThreadHeaderAction } from "@/lib/inbox/thread-header-layout"
import { inboxListBesideThread, inboxPanelBesideThread, inboxRailFolded } from "@/lib/inbox/inbox-columns"
import { importChipLabel, WhatsAppImportBanner, WhatsAppImportPanel } from "@/components/inbox/whatsapp-import-screen"
import { convMatchesAssignee, inboxAssigneeOptions, inboxTransferTargets, type InboxAssigneeHolder, type InboxAssigneeOption } from "@/lib/inbox/assignee-filter"
import { pastedImage } from "@/lib/inbox/pasted-image"
import { replyBoxHeight } from "@/lib/inbox/reply-box-fit"
import { aiSuggestionWarning } from "@/lib/inbox/ai-suggest-warning"
import {
  CHANNELS, ChannelIcon, channelColor, channelLabel,
  avatarTint, initials, extractQuickReplies, appendTag, dropTag, convStatusTab, convMatchesView, extractAttachments,
  normalizeInboxConversations, normalizeInboxChannelAccounts, inboxAccountsByChannel,
  type InboxConversation, type InboxStats, type MacroLike, type InboxCallLog, type InboxChannelAccountEntry,
} from "@/lib/inbox-channels"

/* ── Folder rail definitions ── */
type ViewKey = "all" | "me" | "unassigned" | "others" | "chatbot" | "awaiting" | "comments" | "participating" | "spam" | "trash"
// The dense inbox's order (owner-approved mock-up, 2026-11-15): Hamısı, Mənim, Təyin edilməyib,
// AI cavablayır, Cavab gözləyir — then the views the mock-up did not draw, as they were.
const VIEWS: { key: ViewKey; icon: typeof User; later?: boolean }[] = [
  { key: "all", icon: InboxIcon },
  { key: "me", icon: User },
  { key: "unassigned", icon: UserX },
  { key: "chatbot", icon: Sparkles },
  { key: "awaiting", icon: Clock },
  // Instagram comments (2026-11-16) — shown only once the workspace has one (see the rail).
  { key: "comments", icon: MessageCircle },
  { key: "others", icon: Users },
  { key: "participating", icon: UserPlus },
  { key: "spam", icon: Ban, later: true },
  // Last in the rail: it is where things go, not somewhere you work.
  { key: "trash", icon: Trash2 },
]

type StatusTab = "opened" | "closed" | "snoozed"

// The rail lists the messengers first, in the mock-up's order, then calls, mail and the website
// chat, and last the channels few workspaces connect. Every channel the API knows is still listed.
const RAIL_CHANNEL_FIRST: string[] = ["whatsapp", "instagram", "telegram", "facebook", "tiktok", "voip", "email", "web-chat", "sms", "vkontakte"]
const RAIL_CHANNEL_ORDER: string[] = [
  ...RAIL_CHANNEL_FIRST,
  ...CHANNELS.filter((c) => c !== "all" && !RAIL_CHANNEL_FIRST.includes(c)),
]

// The channel names the rail, the thread's chips and its day lines say, in the screen's language
// («Zənglər», «E-poçt», «Sayt çatı», «Messenger» — the mock-up's words; brands stay brands).
const CHANNEL_NAME_KEY: Record<string, string> = {
  email: "channelName_email",
  telegram: "channelName_telegram",
  sms: "channelName_sms",
  whatsapp: "channelName_whatsapp",
  facebook: "channelName_facebook",
  instagram: "channelName_instagram",
  vkontakte: "channelName_vkontakte",
  tiktok: "channelName_tiktok",
  voip: "channelName_voip",
  "web-chat": "channelName_webChat",
}

// Phase 4 — composer emoji set. Module-level: it never changes, no per-render alloc.
const EMOJI = ["👍", "🙏", "😊", "🎉", "✅", "❤️", "🔥", "👏", "🙌", "💯", "🤝", "👌", "💪", "⭐", "✨", "🚀", "💡", "📌", "⏰", "📞", "📧", "🎯", "😍", "🤔", "🆗", "❓"]

// E3.2 — AI Assist action labels, localized inline so we don't have to touch the shared
// messages/*.json (held by a parallel session). Keys mirror AiAssistAction in lib/inbox/ai-assist.
const AI_ASSIST_ORDER = ["rewrite", "shorten", "polite", "translate", "suggest"] as const
const AI_ASSIST_LABELS: Record<string, { en: string; ru: string; az: string }> = {
  rewrite: { en: "Rewrite", ru: "Переписать", az: "Yenidən yaz" },
  shorten: { en: "Shorten", ru: "Сократить", az: "Qısalt" },
  polite: { en: "Make polite", ru: "Вежливее", az: "Nəzakətli et" },
  translate: { en: "Translate", ru: "Перевести", az: "Tərcümə et" },
  suggest: { en: "Suggest reply", ru: "Предложить ответ", az: "Cavab təklif et" },
}

type ApiEnvelope<T> = {
  success?: boolean
  data?: T
  error?: string
  hint?: string
}

type SalesAssignmentCandidate = LeadAssigneeOption
type LeadAssigneeLists = {
  candidates?: SalesAssignmentCandidate[]
  standIns?: SalesAssignmentCandidate[]
  promotable?: LeadPromotionOption[]
  recommendedAssigneeId?: string | null
}

type InboxLeadDraft = {
  contactName: string
  companyName: string
  email: string
  phone: string
  phoneWhatsApp: string
  telegramHandle: string
  source: string
  sourceDetail: string
  sourceProfileUrl: string
  interest: string
  brand: string
  category: string
  priority: "low" | "medium" | "high"
  estimatedValue: string
  notes: string
}

// N3 — lifecycle + conversation-label UI copy. Kept local to avoid touching shared
// messages/*.json while another workstream owns translation files.
const CONTACT_LIFECYCLE_ORDER = ["lead", "engaged", "mql", "sql", "opportunity", "customer", "churned"] as const
const CONTACT_LIFECYCLE_LABELS: Record<string, { en: string; ru: string; az: string }> = {
  lead: { en: "Lead", ru: "Лид", az: "Lid" },
  engaged: { en: "Engaged", ru: "Вовлечён", az: "Aktiv" },
  mql: { en: "MQL", ru: "MQL", az: "MQL" },
  sql: { en: "SQL", ru: "SQL", az: "SQL" },
  opportunity: { en: "Opportunity", ru: "Сделка", az: "Fürsət" },
  customer: { en: "Customer", ru: "Клиент", az: "Müştəri" },
  churned: { en: "Churned", ru: "Ушёл", az: "İtirilmiş" },
}
const CUSTOMER_STAGE_ORDER = [
  "interested",
  "potential",
  "marketing_contacted",
  "sales_contacted",
  "unable_to_contact",
  "sold",
  "not_sold",
  "no_result",
] as const
const CUSTOMER_STAGE_LABELS: Record<string, { en: string; ru: string; az: string }> = {
  interested: { en: "Interested follower", ru: "Интересующийся", az: "Maraqlanan izləyici" },
  potential: { en: "Potential customer", ru: "Потенциальный клиент", az: "Potensial izləyici" },
  marketing_contacted: { en: "Marketing contacted", ru: "Маркетинг связался", az: "Marketinq əlaqə saxladı" },
  sales_contacted: { en: "Sales contacted", ru: "Продажи связались", az: "Satış əlaqə saxladı" },
  unable_to_contact: { en: "Could not contact", ru: "Не удалось связаться", az: "Satış əlaqə saxlaya bilmədi" },
  sold: { en: "Sold", ru: "Продано", az: "Satıldı" },
  not_sold: { en: "Not sold", ru: "Не продано", az: "Satılmadı" },
  no_result: { en: "No result", ru: "Без результата", az: "Nəticəsiz" },
}
const CUSTOMER_STAGE_COPY = {
  en: {
    title: "Customer segment",
    all: "All customer segments",
    unclassified: "Not classified",
    aiSuggestion: "AI suggestion",
    sourceAgent: "Marketing contacted the customer",
    sourceLead: "Reported by salesperson in the lead",
    sourceAi: "Set by AI",
    sourceSystem: "Set by workflow",
    sourceBackfill: "Classified from message history",
    phoneRequired: "A phone number is required for a potential customer.",
    saveFailed: "Could not save customer segment.",
  },
  ru: {
    title: "Сегмент клиента",
    all: "Все сегменты клиентов",
    unclassified: "Не классифицирован",
    aiSuggestion: "Предложение AI",
    sourceAgent: "Маркетинг связался с клиентом",
    sourceLead: "Отчёт продавца из карточки лида",
    sourceAi: "Определил AI",
    sourceSystem: "Установил процесс",
    sourceBackfill: "Определено по истории сообщений",
    phoneRequired: "Для потенциального клиента обязателен номер телефона.",
    saveFailed: "Не удалось сохранить сегмент клиента.",
  },
  az: {
    title: "Müştəri seqmenti",
    all: "Bütün müştəri seqmentləri",
    unclassified: "Təsnif edilməyib",
    aiSuggestion: "AI təklifi",
    sourceAgent: "Marketinq müştəri ilə əlaqə saxlayıb",
    sourceLead: "Satıcı lid kartında hesabat verib",
    sourceAi: "AI müəyyən edib",
    sourceSystem: "Proses müəyyən edib",
    sourceBackfill: "Mesaj tarixçəsinə görə müəyyən edilib",
    phoneRequired: "Potensial müştəri üçün telefon nömrəsi məcburidir.",
    saveFailed: "Müştəri seqmentini saxlamaq mümkün olmadı.",
  },
} as const
const N3_UI_COPY = {
  en: {
    allLifecycle: "All lifecycle",
    allLabels: "All labels",
    lifecycle: "Lifecycle",
    conversationLabels: "Conversation labels",
    addConversationLabel: "Add label",
    noConversationLabels: "No conversation labels",
    labelsUnavailable: "Conversation labels are available after this thread is persisted.",
    unreplied: "Unreplied",
    newest: "Newest",
    oldest: "Oldest",
    sortNewestShort: "Newest",
    sortOldestShort: "Oldest",
    clearFilters: "Clear filters",
    filters: "Filters",
    sort: "Sort",
    showingConversations: "Showing {shown} of {total}",
    emptyConversations: "No conversations match this view",
  },
  ru: {
    allLifecycle: "Все стадии",
    allLabels: "Все метки",
    lifecycle: "Стадия",
    conversationLabels: "Метки диалога",
    addConversationLabel: "Добавить метку",
    noConversationLabels: "Нет меток диалога",
    labelsUnavailable: "Метки диалога доступны после сохранения переписки.",
    unreplied: "Без ответа",
    newest: "Сначала новые",
    oldest: "Сначала старые",
    sortNewestShort: "Новые",
    sortOldestShort: "Старые",
    clearFilters: "Сбросить",
    filters: "Фильтры",
    sort: "Сортировка",
    showingConversations: "Показано {shown} из {total}",
    emptyConversations: "Нет диалогов под эти фильтры",
  },
  az: {
    allLifecycle: "Bütün mərhələlər",
    allLabels: "Bütün etiketlər",
    lifecycle: "Mərhələ",
    conversationLabels: "Söhbət etiketləri",
    addConversationLabel: "Etiket əlavə et",
    noConversationLabels: "Söhbət etiketi yoxdur",
    labelsUnavailable: "Söhbət etiketləri yazışma saxlanandan sonra əlçatandır.",
    unreplied: "Cavabsız",
    newest: "Əvvəl yeni",
    oldest: "Əvvəl köhnə",
    sortNewestShort: "Yeni",
    sortOldestShort: "Köhnə",
    clearFilters: "Sıfırla",
    filters: "Filtrlər",
    sort: "Sıralama",
    showingConversations: "{total} içindən {shown} göstərilir",
    emptyConversations: "Bu filtrə uyğun söhbət yoxdur",
  },
} as const

const CALL_UI_COPY = {
  en: {
    call: "Call",
    callContact: "Call contact",
    noPhone: "No phone number for this conversation.",
    callFailed: "Call failed: {error}",
    callStarted: "Call started.",
    voipCall: "VoIP call",
    whatsappInboundOnly: "WhatsApp Calling requires user permission for outbound calls. Request permission first, then call from this thread.",
    calls: "Calls",
    chats: "Chats",
    noCalls: "No calls yet",
    linkedCallsHint: "WhatsApp inbound and permission-approved outbound calls from this customer appear here.",
    callEventsHint: "Request WhatsApp call permission from the thread header, or answer active inbound calls from their call cards.",
    duration: "{seconds}s",
    recording: "Recording",
    transcript: "Transcript",
    insights: "AI insights",
    diagnostics: "WhatsApp diagnostics",
    technicalDetails: "Technical details",
    outgoingCall: "Outgoing call",
    incomingCall: "Incoming call",
  },
  ru: {
    call: "Позвонить",
    callContact: "Позвонить клиенту",
    noPhone: "В этом диалоге нет номера телефона.",
    callFailed: "Звонок не начался: {error}",
    callStarted: "Звонок начат.",
    voipCall: "VoIP-звонок",
    whatsappInboundOnly: "Для исходящего WhatsApp-звонка нужно разрешение клиента. Сначала запросите разрешение, затем звоните из этого диалога.",
    calls: "Звонки",
    chats: "Чаты",
    noCalls: "Звонков ещё нет",
    linkedCallsHint: "Здесь отображаются входящие и разрешённые исходящие WhatsApp-звонки этого клиента.",
    callEventsHint: "Запросите разрешение на WhatsApp-звонок в шапке диалога или отвечайте на активные входящие звонки из карточек.",
    duration: "{seconds}с",
    recording: "Запись",
    transcript: "Транскрипт",
    insights: "AI-инсайты",
    diagnostics: "Диагностика WhatsApp",
    technicalDetails: "Технические подробности",
    outgoingCall: "Исходящий звонок",
    incomingCall: "Входящий звонок",
  },
  az: {
    call: "Zəng et",
    callContact: "Müştəriyə zəng et",
    noPhone: "Bu söhbətdə telefon nömrəsi yoxdur.",
    callFailed: "Zəng başlamadı: {error}",
    callStarted: "Zəng başladı.",
    voipCall: "VoIP zəngi",
    whatsappInboundOnly: "Outbound WhatsApp zəngi üçün müştəri icazəsi lazımdır. Əvvəl icazə istəyin, sonra bu söhbətdən zəng edin.",
    calls: "Zənglər",
    chats: "Çatlar",
    noCalls: "Hələ zəng yoxdur",
    linkedCallsHint: "Bu müştərinin inbound və icazəli outbound WhatsApp zəngləri burada görünür.",
    callEventsHint: "Söhbət başlığından WhatsApp zəng icazəsi istəyin və ya aktiv inbound zəng kartından cavablayın.",
    duration: "{seconds} san",
    recording: "Yazı",
    transcript: "Transkript",
    insights: "AI analitika",
    diagnostics: "WhatsApp diaqnostikası",
    technicalDetails: "Texniki təfərrüat",
    outgoingCall: "Gedən zəng",
    incomingCall: "Gələn zəng",
  },
} as const

function localeKey(locale: string): "en" | "ru" | "az" {
  if (locale === "ru" || locale === "az") return locale
  return "en"
}

function formatCallCopy(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => values[key] ?? "")
}

function callStatusClass(status: string): string {
  switch (status) {
    case "completed":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300"
    case "failed":
    case "no-answer":
    case "busy":
      return "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300"
    case "initiated":
    case "ringing":
    case "in-progress":
      return "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
    default:
      return "bg-muted text-muted-foreground"
  }
}

function conversationPhone(convo: InboxConversation): string | null {
  if (convo.contactPhone?.trim()) return convo.contactPhone.trim()
  for (const m of convo.messages) {
    const meta = (m as { metadata?: { waPhone?: string } }).metadata
    if (typeof meta?.waPhone === "string" && meta.waPhone.trim()) return meta.waPhone.trim()
    if (m.channelType === "sms" || m.channelType === "whatsapp") {
      const candidate = m.direction === "inbound" ? m.from : m.to
      if (candidate && /[+\d]/.test(candidate)) return candidate.trim()
    }
  }
  return null
}

function isWhatsAppConversation(convo: InboxConversation): boolean {
  return convo.lastChannel === "whatsapp" || convo.channels.includes("whatsapp")
}

function formatLifecycleStage(stage: string | null | undefined, locale: string): string {
  if (!stage) return "—"
  return CONTACT_LIFECYCLE_LABELS[stage]?.[localeKey(locale)] ?? stage
}

function formatCustomerStage(stage: string | null | undefined, locale: string): string {
  if (!stage) return CUSTOMER_STAGE_COPY[localeKey(locale)].unclassified
  return CUSTOMER_STAGE_LABELS[stage]?.[localeKey(locale)] ?? stage
}

/** Channels whose customers can be sent a file from the composer. */
const ATTACH_CHANNELS = new Set(["whatsapp", "telegram", "instagram", "facebook"])
/** Where «Materiallar» are offered: the channels that take a file, and those a link still reaches as words. */
const MATERIAL_REPLY_CHANNELS = new Set([...ATTACH_CHANNELS, "vkontakte", "sms", "email"])
/** At most this many files wait in the composer; each leaves as a message of its own. */
const MAX_ATTACHMENTS = 10
/** A file uploaded for the next reply; `preview` is the browser's own copy of a picture, for its thumbnail. */
/** `materialId` — taken from «Materiallar»: the server reads the file by the id, `url` is only its key here. */
type ComposerAttachment = { url: string; name: string; type: string; preview: string | null; materialId?: string }
/**
 * The message a bubble answers, drawn over it — the same thing WhatsApp and Instagram show their
 * own users. `label` names «düzəliş» when the reply corrects one of ours (lib/inbox/message-quote).
 */
function QuotedMessage({ preview, label }: { preview: string; label?: string }) {
  return (
    <div className="mb-1 rounded-md border-l-2 border-primary/60 bg-foreground/[0.06] px-2 py-1" data-testid="inbox-message-quote">
      {label && <div className="text-[10px] font-semibold text-primary">{label}</div>}
      <div className="truncate text-[11px] text-muted-foreground">{preview || "…"}</div>
    </div>
  )
}

/**
 * The number a WhatsApp reply goes to, by the same rule as the composer: the phone Meta itself put
 * on an inbound message, then the contact's own. The template dialog must not invent a second rule.
 */
function whatsAppReplyTo(convo: InboxConversation | null | undefined): string {
  if (!convo) return ""
  for (const m of convo.messages) {
    const meta = (m as { metadata?: { waPhone?: string } }).metadata
    if (meta?.waPhone) return meta.waPhone
  }
  return convo.contactPhone || convo.contactName || ""
}

function previewOf(file: File): string | null {
  if (!file.type.startsWith("image/") || typeof URL.createObjectURL !== "function") return null
  try { return URL.createObjectURL(file) } catch { return null }
}
function releasePreview(file: ComposerAttachment) {
  if (file.preview?.startsWith("blob:") && typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(file.preview)
}

export default function InboxV2Page() {
  const { data: session } = useSession()
  const orgId = session?.user?.organizationId
  const myUserId = session?.user?.id ?? null
  // A5 — the AI-badge debug drawer is admin/manager only (the API enforces it too).
  const canDebugAi = session?.user?.role === "admin" || session?.user?.role === "manager"
  // Same rule the DELETE route enforces. The button is hidden rather than
  // disabled: an agent has no way to act on it, so offering it teaches nothing.
  const canManageConversations = session?.user?.role === "admin" || session?.user?.role === "manager" || session?.user?.role === "superadmin"
  const [trashSaving, setTrashSaving] = useState(false)
  const [aiDebug, setAiDebug] = useState<{ logId: string; quality?: Record<string, unknown> | null; draftReason?: string | null } | null>(null)
  const locale = useLocale()
  const t = useTranslations("inboxV2")
  const materialWords = useMaterialWords()
  const tm = materialWords.t
  // The linked-lead card borrows «assignee»/«unassigned» from the shared
  // namespace, and its two buttons navigate to the lead. Both were used below
  // without ever being declared here, which threw ReferenceError while
  // rendering any conversation that already had a lead — the whole screen went
  // to the error boundary. Declared here, next to the translator they sit
  // beside everywhere else in the app.
  const tc = useTranslations("common")
  const tp = useTranslations("inboxPanel")
  // What the panel offers is what the server will allow (each route checks again on its own).
  const sessionRole = (session?.user?.role || "viewer") as Role
  const canReadDeals = checkPermission(sessionRole, "deals", "read")
  const canWriteDeals = checkPermission(sessionRole, "deals", "write")
  const canBookMeetings = checkPermission(sessionRole, "bookings", "write")
  const canWriteTasks = checkPermission(sessionRole, "tasks", "write")
  // Dial-failure diagnostics reuse the voip namespace so the Q.850/DIALSTATUS
  // dictionary is written once for every surface that renders a call.
  const tVoip = useTranslations("voip")
  // One diagnostics source per call, shared by the feed card and the side
  // panel: WhatsApp calls carry audit note lines, asterisk calls carry the
  // raw dial-failure evidence.
  const callDiagnosticLines = useCallback((call: InboxCallLog, auditLimit: number): string[] => {
    if (call.provider === "whatsapp") return whatsappCallAuditLines(call.notes).slice(-auditLimit)
    const diagnostic = dialFailureDiagnostic(call)
    return diagnostic ? [formatDialDiagnostic(diagnostic, tVoip)] : []
  }, [tVoip])
  // The reader's own clock, 24-hour: the summary line says when the customer picked up.
  const callTime = useCallback((at: Date) => at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), [locale])
  const channelName = (ch: string) => (CHANNEL_NAME_KEY[ch] ? t(CHANNEL_NAME_KEY[ch]) : channelLabel(ch))
  const router = useRouter()
  const n3Text = N3_UI_COPY[localeKey(locale)]
  const callText = CALL_UI_COPY[localeKey(locale)]
  const customerStageText = CUSTOMER_STAGE_COPY[localeKey(locale)]

  const [conversations, setConversations] = useState<InboxConversation[]>([])
  const [stats, setStats] = useState<InboxStats>({ totalMessages: 0, inbound: 0, outbound: 0, conversations: 0 })
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  // The WhatsApp import screen (components/inbox/whatsapp-import-screen) shown in the thread's place.
  const [importChannelId, setImportChannelId] = useState<string | null>(null)
  // /inbox?whatsappImport=<channelId> — the channels screen's «open the import» link. Read once,
  // after hydration, like the conversation deep link below.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("whatsappImport")
    if (id) setImportChannelId(id)
  }, [])
  // Bulk selection (keys = convoKey). Only rows backed by a SocialConversation or
  // WebChatSession are selectable — same gating as the single-thread actions.
  const [bulkSelected, setBulkSelected] = useState<Set<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkCloseOpen, setBulkCloseOpen] = useState(false)
  // One UUID per dialog attempt, retained across an HTTP/network retry. The
  // server stores it per conversation before sending the optional farewell.
  const bulkCloseOperationIdRef = useRef<string | null>(null)
  // Bulk outcome banner — rendered above the list (NOT the composer's sendError,
  // which is invisible unless a thread is open; bulk actions usually run without one).
  const [bulkNotice, setBulkNotice] = useState<{ tone: "success" | "warning" | "error"; text: string } | null>(null)
  const [search, setSearch] = useState("")
  const [channelFilter, setChannelFilter] = useState<string>("all")
  // One number or page of the workspace, inside `channelFilter`'s platform; null = all of them.
  const [accountFilter, setAccountFilter] = useState<string | null>(null)
  const [channelAccounts, setChannelAccounts] = useState<InboxChannelAccountEntry[]>([])
  const [view, setView] = useState<ViewKey>("all")
  const [statusTab, setStatusTab] = useState<StatusTab>("opened")
  const [lifecycleFilter, setLifecycleFilter] = useState<string>("all")
  const [conversationTagFilter, setConversationTagFilter] = useState<string>("all")
  const [customerStageFilter, setCustomerStageFilter] = useState<string>("all")
  const [unrepliedOnly, setUnrepliedOnly] = useState(false)
  // «Ответственный»: the conversations one person holds (lib/inbox/assignee-filter); null — everybody's.
  // The label is kept with the id: someone whose last conversation was just handed over is no longer
  // in the list of holders, and the strip above the list still has to say whose conversations these are.
  const [assigneeChoice, setAssigneeChoice] = useState<{ id: string; label: string } | null>(null)
  const assigneeId = assigneeChoice?.id ?? null
  const [assigneeHolders, setAssigneeHolders] = useState<InboxAssigneeHolder[]>([])
  const [assigneeMore, setAssigneeMore] = useState(false)
  // «Hand over all»: everything the chosen person holds goes to another at once (components/inbox/assignee-transfer-dialog).
  const [transferOpen, setTransferOpen] = useState(false)
  const [transferBusy, setTransferBusy] = useState(false)
  const [transferError, setTransferError] = useState<string | null>(null)
  // What a read of the list asks for. An answer for the channel, the trash or the person chosen
  // BEFORE must not replace the list of the one chosen after: with a person chosen, the answer
  // carries her older conversations, and the other answer would silently drop them until the next
  // refresh. Compared by what was asked, not by which read is newest — the stream may ask again
  // before a slow answer arrives, and that answer is still the right list.
  const inboxAsk = `${channelFilter}|${view === "trash" ? "trash" : "live"}|${assigneeId ?? ""}`
  const inboxAskRef = useRef(inboxAsk)
  inboxAskRef.current = inboxAsk
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest")
  const [threadTab, setThreadTab] = useState<"chats" | "calls">("chats")
  // A channel chip over the thread: only that channel's messages (null — every channel, notes and calls).
  const [threadChannelFilter, setThreadChannelFilter] = useState<string | null>(null)

  // /inbox?conversation=<socialConversationId> opens that thread: a drill-down from analytics, and every
  // notification about a customer. The address may change while the page stays — a notification pressed in the
  // inbox itself (2026-12-23: the address changed and nothing opened) — so each address is answered once, on the
  // list as it stands or, for a conversation newer than it, on the next one; a later choice in the list is never
  // overridden. `address` only says that it changed; what it says is read from window.location.
  const address = useSearchParams()?.toString() ?? ""
  const deepLink = useRef({ id: "", tries: 0 })
  const openFromAddress = useRef<(c: InboxConversation) => void>(() => {})
  const showWholeList = useRef<() => void>(() => {})
  useEffect(() => {
    if (loading || conversations.length === 0) return
    const params = new URLSearchParams(window.location.search)
    const id = params.get("conversation") ?? ""
    if (id !== deepLink.current.id) deepLink.current = { id, tries: 2 }
    if (!id || deepLink.current.tries === 0) return
    deepLink.current.tries -= 1
    const c = conversations.find((x) => x.socialConversationId === id || x.threadConversations?.some((tc) => tc.id === id))
    if (!c) {
      // Not in this list: it may be another channel's, or newer than the list — the whole list is asked once.
      if (deepLink.current.tries > 0) showWholeList.current()
      return
    }
    deepLink.current.tries = 0
    openFromAddress.current(c)
    if (params.get("tab") === "calls") setThreadTab("calls")
  }, [loading, conversations, address])

  const [replyText, setReplyText] = useState("")
  /**
   * The message of this thread the next reply answers — «Cavabla», or «Düzəliş» of our own message
   * (lib/inbox/message-quote). A correction is a new message quoting the wrong one: no Meta API
   * rewrites a message already delivered, and the operator is not told otherwise.
   */
  const [quoting, setQuoting] = useState<{ id: string; preview: string; correction: boolean } | null>(null)
  /** The «Şablon» dialog: the only way to answer once Meta's 24 hours are over. */
  const [templateDialog, setTemplateDialog] = useState(false)
  const [materialDialog, setMaterialDialog] = useState(false)
  /** The last send was refused because that window is closed — the error offers the template. */
  const [sendWindowRefused, setSendWindowRefused] = useState(false)
  const [mentionQuery, setMentionQuery] = useState<string | null>(null) // @-mention autocomplete query (internal/team tab); null = closed
  const [mentionedUserIds, setMentionedUserIds] = useState<string[]>([]) // userIds @-mentioned in the current note draft
  const [replyChannel, setReplyChannel] = useState("email")
  const [composerTab, setComposerTab] = useState<"reply" | "note">("reply")
  // Surface send failures (e.g. WhatsApp's 24h-window rule) instead of clearing silently.
  const [sendError, setSendError] = useState<string | null>(null)
  const [sendDeliveryUnknown, setSendDeliveryUnknown] = useState(false)
  const [sendUnknownAttemptId, setSendUnknownAttemptId] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [callError, setCallError] = useState<string | null>(null)
  const [callNoticeTone, setCallNoticeTone] = useState<"success" | "error" | "info">("error")
  const [conversationCalls, setConversationCalls] = useState<InboxCallLog[]>([])
  const [callsLoading, setCallsLoading] = useState(false)
  // Media SEND (Slice 3c) — the uploaded files to send with the next reply, in the order they were
  // added. Several at once, each shown as itself (owner, 2026-12-10: every pasted photo replaced the last
  // under the same «image.png» line, so a paste looked like it did nothing — «не вставляется и там нет
  // фото»). `preview` is the browser's own copy of a picture, for the thumbnail.
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([])
  // Uploads under way: a second photo pasted while the first is still going is taken, not dropped.
  const [uploadingCount, setUploadingCount] = useState(0)
  const uploading = uploadingCount > 0
  const fileInputRef = useRef<HTMLInputElement>(null)
  const sendOperationRef = useRef<{ key: string; payload: string } | null>(null)

  // A retry of the exact same payload keeps its UUID (including after a lost
  // response). Editing any delivery input is an intentional new operation.
  const attachmentKey = attachments.map((a) => a.url).join("\n")
  // Files a send has just delivered leave the composer; that is not a new operation, and a refusal of
  // the next file (its retry key, «delivery unknown») must survive it.
  const keepDeliveryStateRef = useRef(false)
  useEffect(() => {
    if (keepDeliveryStateRef.current) { keepDeliveryStateRef.current = false; return }
    sendOperationRef.current = null
    setSendDeliveryUnknown(false)
    setSendUnknownAttemptId(null)
  }, [selected, replyText, replyChannel, attachmentKey])
  const dropAttachment = (url: string) => setAttachments((prev) => {
    for (const a of prev) if (a.url === url) releasePreview(a)
    return prev.filter((a) => a.url !== url)
  })
  const clearAttachments = () => setAttachments((prev) => { prev.forEach(releasePreview); return [] })

  // Phase 4 — rich composer: quick-replies (reuse TicketMacro add_comment text) + emoji
  const [macros, setMacros] = useState<MacroLike[]>([])
  const [showEmoji, setShowEmoji] = useState(false)
  const [showQuickReplies, setShowQuickReplies] = useState(false)
  // E3.1b — "/" snippet picker: org snippet library + trailing "/<query>" the agent is typing.
  const [snippets, setSnippets] = useState<MessageSnippetLike[]>([])
  const [snippetQuery, setSnippetQuery] = useState<string | null>(null)
  // E3.2 — AI Assist compose helper popover + in-flight flag.
  const [showAiAssist, setShowAiAssist] = useState(false)
  const [aiAssisting, setAiAssisting] = useState(false)

  // Phase 3 — contact-level tags (conversation-level tags blocked until the D pass; pinned to Contact).
  const [contactTags, setContactTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState("")
  const [tagSaving, setTagSaving] = useState(false)
  const [tagsLoading, setTagsLoading] = useState(false)
  const [conversationTagInput, setConversationTagInput] = useState("")
  const [conversationTagSaving, setConversationTagSaving] = useState(false)

  // Phase 3b — conversation notes (unblocked: keyed to socialConversationId).
  const [notes, setNotes] = useState<{ id: string; authorName: string; body: string; createdAt: string }[]>([])
  const [noteInput, setNoteInput] = useState("")
  const [noteSaving, setNoteSaving] = useState(false)

  // Phase 2 — conversation status (close/reopen) + snooze. Only conversations
  // backed by a SocialConversation row (socialConversationId present) carry these.
  const [statusSaving, setStatusSaving] = useState(false)
  const [agents, setAgents] = useState<{ id: string; name: string | null }[]>([])
  const [showAssign, setShowAssign] = useState(false)
  const [showParticipants, setShowParticipants] = useState(false)
  const [leadAssignmentOpen, setLeadAssignmentOpen] = useState(false)
  const [leadAssignmentLoading, setLeadAssignmentLoading] = useState(false)
  const [leadAssignmentCandidates, setLeadAssignmentCandidates] = useState<SalesAssignmentCandidate[]>([])
  // Nobody holds the «Sales» role: the people already working here who may take the lead, and
  // (for an administrator) the ones who can be given the role from the dialog.
  const [leadStandIns, setLeadStandIns] = useState<SalesAssignmentCandidate[]>([])
  const [leadPromotable, setLeadPromotable] = useState<LeadPromotionOption[]>([])
  const [leadAssigneeId, setLeadAssigneeId] = useState("")
  const [leadDraft, setLeadDraft] = useState<InboxLeadDraft | null>(null)

  // Phase 5 — team folders (CRUD + filter + assign).
  const [folders, setFolders] = useState<{ id: string; name: string; color: string | null }[]>([])
  const [newFolderName, setNewFolderName] = useState("")
  const [folderSaving, setFolderSaving] = useState(false)
  const [showNewFolder, setShowNewFolder] = useState(false) // rail declutter: input hidden behind the "+"
  const [folderFilter, setFolderFilter] = useState<string | null>(null)
  // Context-panel declutter: empty label/tag sections collapse to a "+ add" row until expanded.
  const [showAddConvLabel, setShowAddConvLabel] = useState(false)
  const [showAddContactTag, setShowAddContactTag] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const replyInputRef = useRef<HTMLTextAreaElement>(null)
  // The conversation's messages and the composer under them: the reply box grows only as far as both
  // fit in the column (lib/inbox/reply-box-fit).
  const threadListRef = useRef<HTMLDivElement>(null)
  const composerBoxRef = useRef<HTMLDivElement>(null)
  // The customer panel (owner-approved mock-up, 2026-11-15): «Zəng et» presses the real call
  // control beside the phone, «Etiket»/«Qeyd» bring their inputs up, «Görüş»/«Sövdələşmə» open
  // the Meetings and Deals forms with the customer filled in.
  const panelCallControlRef = useRef<HTMLSpanElement>(null)
  const panelLabelInputRef = useRef<HTMLInputElement>(null)
  const panelNoteInputRef = useRef<HTMLInputElement>(null)
  const [panelMeetingOpen, setPanelMeetingOpen] = useState(false)
  const [panelDealOpen, setPanelDealOpen] = useState(false)
  const [panelRefresh, setPanelRefresh] = useState(0)
  const composerRef = useRef<HTMLDivElement>(null)
  const assignRef = useRef<HTMLDivElement>(null)
  const participantsRef = useRef<HTMLDivElement>(null)
  // «Daha çox» in the thread header: every action that does not stand in the
  // header at the column's width, written out (thread-header-layout.ts). A list
  // action (assign, participants, snooze, folder) opens its list in place.
  const [showMore, setShowMore] = useState(false)
  const [moreView, setMoreView] = useState<"root" | "assign" | "participants" | "snooze" | "folder">("root")
  const moreRef = useRef<HTMLDivElement>(null)
  const [threadHeaderEl, setThreadHeaderEl] = useState<HTMLElement | null>(null)
  const [threadHeaderWidth, setThreadHeaderWidth] = useState(0)
  // The inbox's own width decides whether the list stands beside an open
  // conversation or steps aside for it (inbox-columns.ts); «Söhbətlər» in the
  // thread header brings it back.
  const [inboxRootEl, setInboxRootEl] = useState<HTMLDivElement | null>(null)
  const [inboxWidth, setInboxWidth] = useState(0)
  const threadBackRef = useRef<HTMLButtonElement>(null)
  // On a phone the folder rail folds behind «Qovluqlar» in the list's header and
  // opens over the list (inbox-columns.ts); «Bağla», a press beside it, Escape or
  // a choice in it closes it.
  const [railOpen, setRailOpen] = useState(false)
  const railRef = useRef<HTMLElement>(null)
  const railToggleRef = useRef<HTMLButtonElement>(null)
  // The customer card on the right. Where the inbox has room for a fourth column
  // (inbox-columns.ts) it stands open beside the conversation, as the mock-up
  // draws it (owner, 2026-11-16), and the avatar hides it and brings it back —
  // that choice holds from one conversation to the next. Narrower, it is closed
  // until the avatar opens it over the conversation (owner, 2026-11-15: open for
  // good it squeezed the conversation), and any press outside it or Escape closes it.
  const [contactPanelOpen, setContactPanelOpen] = useState(false)
  const [contactPanelHidden, setContactPanelHidden] = useState(false)
  const contactPanelRef = useRef<HTMLElement>(null)
  const contactPanelToggleRef = useRef<HTMLButtonElement>(null)
  const selectedContactIdRef = useRef<string | null>(null)
  const selectedScidRef = useRef<string | null>(null)
  // Phase 6 — realtime SSE: ref so the stream's refresh handler always calls the
  // latest fetchInbox (with the current channel filter) without re-opening the stream.
  const fetchInboxRef = useRef<() => void>(() => {})
  // The open customer's conversations, for handlers declared above the hook that reads them.
  const customerThreadIdsRef = useRef<string[]>([])
  const [streamLive, setStreamLive] = useState(false)

  const headers = useMemo(
    () => (orgId ? { "x-organization-id": String(orgId) } : {}) as Record<string, string>,
    [orgId],
  )

  const loadConversationCalls = useCallback(async (scid: string | null | undefined) => {
    if (!scid) {
      setConversationCalls([])
      return
    }
    setCallsLoading(true)
    try {
      const res = await fetch(`/api/v1/calls?conversationId=${encodeURIComponent(scid)}&limit=5`, { headers })
      const json = await readJsonSafely<{ data?: InboxCallLog[] }>(res)
      setConversationCalls(Array.isArray(json?.data) ? json.data : [])
    } catch {
      setConversationCalls([])
    } finally {
      setCallsLoading(false)
    }
  }, [headers])

  /** The trash takes the open customer's every channel, so no half of him stays in the list. */
  const trashTargets = (scid: string): string[] => {
    const ids = customerThreadIdsRef.current
    return ids.includes(scid) ? ids : [scid]
  }

  const deleteConversation = async (scid: string) => {
    if (!confirm(t("deleteConfirm"))) return
    setTrashSaving(true)
    try {
      const responses = await Promise.all(trashTargets(scid).map((id) => fetch(`/api/v1/inbox/conversations/${id}`, { method: "DELETE", headers })))
      const res = responses.find((r) => !r.ok) ?? responses[0]
      if (!res.ok) {
        toast.error((await readJsonSafely<{ error?: string }>(res))?.error || t("deleteFailed"))
        return
      }
      toast.success(t("conversationDeleted"))
      setSelected(null)
      await fetchInbox()
    } finally {
      setTrashSaving(false)
    }
  }

  const restoreConversation = async (scid: string) => {
    setTrashSaving(true)
    try {
      const responses = await Promise.all(trashTargets(scid).map((id) => fetch(`/api/v1/inbox/conversations/${id}`, { method: "POST", headers })))
      const res = responses.find((r) => !r.ok) ?? responses[0]
      if (!res.ok) {
        toast.error((await readJsonSafely<{ error?: string }>(res))?.error || t("restoreFailed"))
        return
      }
      toast.success(t("conversationRestored"))
      setSelected(null)
      await fetchInbox()
    } finally {
      setTrashSaving(false)
    }
  }

  // The early list and the stream's first look are taken at different moments: a message that came
  // between them is in neither, and nothing later would say so. Compared once, when both are here.
  const earlyNewestRef = useRef<number | null>(null)
  const streamLatestRef = useRef<number | null>(null)
  const rereadIfEarlyMissed = () => {
    if (earlyNewestRef.current === null || streamLatestRef.current === null) return
    const missed = streamLatestRef.current > earlyNewestRef.current
    earlyNewestRef.current = null
    if (missed) void fetchInboxRef.current()
  }

  const fetchInbox = async () => {
    const asked = inboxAsk
    try {
      const query = new URLSearchParams()
      if (channelFilter !== "all") query.set("channel", channelFilter)
      // The trash is the same listing filtered the other way round, so the
      // request has to say which side of it is wanted.
      if (view === "trash") query.set("view", "trash")
      // One person's conversations: the server adds her open ones that are older than the list's window.
      else if (assigneeId) query.set("assignee", assigneeId)
      const params = query.toString() ? `?${query}` : ""
      type ListAnswer = ApiEnvelope<{ conversations?: InboxConversation[]; channels?: unknown; stats?: InboxStats; assignee?: { id: string; more: boolean } }>
      // The plain list was asked for while the page was still loading (lib/inbox/early-list).
      const early = params === "" ? await takeEarlyInboxList<ListAnswer>() : null
      const json = early?.success ? early : await readJsonSafely<ListAnswer>(await fetch(`/api/v1/inbox${params}`, { headers }))
      if (asked !== inboxAskRef.current) return
      if (early?.success) {
        earlyNewestRef.current = newestMessageMs(early.data?.conversations ?? [])
        rereadIfEarlyMissed()
      }
      if (json?.success && json.data) {
        setConversations(normalizeInboxConversations(json.data.conversations))
        setChannelAccounts(normalizeInboxChannelAccounts(json.data.channels))
        setStats(json.data.stats || { totalMessages: 0, inbound: 0, outbound: 0, conversations: 0 })
        setAssigneeMore(json.data.assignee?.more === true)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  // orgId, not `session`: the object is replaced on every session read
  // next-auth makes — including one per return to the tab — and this refetch
  // repopulates the whole list. `view` is here because the trash is fetched,
  // not filtered client-side; the chosen person — because the server adds her older conversations.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchInbox() }, [orgId, channelFilter, view, assigneeId])

  // Keep the ref pointing at the latest fetchInbox (captures the current channelFilter)
  // so the SSE refresh handler + fallback poll always re-fetch the active view.
  useEffect(() => { fetchInboxRef.current = fetchInbox })

  // Phase 6 — realtime via SSE. While the stream is live it drives updates (≤5s);
  // the 15s poll is now the FALLBACK and only runs when the stream is down.
  useEffect(() => {
    if (streamLive) return
    const id = setInterval(() => fetchInboxRef.current(), 15000)
    return () => clearInterval(id)
  }, [streamLive])

  // Phase 6 — open the inbox SSE stream once per org. EventSource auth is the
  // session cookie (same-origin, no custom header needed). On `refresh`, re-fetch;
  // on a transient error EventSource auto-reconnects and the poll fallback resumes
  // meanwhile. A `connected` resets the failure count; after MAX consecutive
  // failures (e.g. an expired session → permanent 401) we close the stream to stop
  // the native reconnect storm and fall back to poll-only.
  useEffect(() => {
    if (!orgId) return
    const MAX_FAILS = 4
    let fails = 0
    let stopped = false
    let es: EventSource | null = null
    const open = () => {
      if (stopped) return
      es = new EventSource("/api/v1/inbox/stream")
      es.addEventListener("connected", (event) => {
        fails = 0
        setStreamLive(true)
        try { streamLatestRef.current = Number(JSON.parse((event as MessageEvent).data)?.latestMs) || 0 } catch { streamLatestRef.current = 0 }
        rereadIfEarlyMissed()
      })
      es.addEventListener("refresh", () => fetchInboxRef.current())
      es.onerror = () => {
        setStreamLive(false)
        if (++fails >= MAX_FAILS) { stopped = true; es?.close() } // give up → poll-only
      }
    }
    open()
    return () => { stopped = true; es?.close(); setStreamLive(false) }
  }, [orgId])

  // Phase 4 — load quick-reply macros once (reuse the org's TicketMacro library).
  useEffect(() => {
    fetch("/api/v1/ticket-macros", { headers })
      .then((r) => readJsonSafely<ApiEnvelope<MacroLike[]>>(r))
      .then((j) => { if (j?.success) setMacros(j.data || []) })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, session?.user?.organizationId])

  // E3.1b — load the org's snippet library, re-filtered by the active reply channel.
  useEffect(() => {
    fetch(`/api/v1/message-snippets?channel=${encodeURIComponent(replyChannel)}`, { headers })
      .then((r) => readJsonSafely<ApiEnvelope<MessageSnippetLike[]>>(r))
      .then((j) => { if (j?.success) setSnippets(j.data || []) })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replyChannel, session?.user?.id, session?.user?.organizationId])

  // Phase 2c — load assignable agents once (for the assignment dropdown).
  useEffect(() => {
    fetch("/api/v1/users/assignable?module=omnichannel", { headers })
      .then((r) => readJsonSafely<ApiEnvelope<{ id: string; name: string | null }[]>>(r))
      .then((j) => { if (j?.success) setAgents(j.data || []) })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, session?.user?.organizationId])

  // Who holds conversations, for the «Ответственный» filter — people who left included; the assign
  // list above knows active accounts only. Read again whenever the filters are opened.
  const loadAssigneeHolders = useCallback(() => {
    fetch("/api/v1/inbox/assignees", { headers })
      .then((r) => readJsonSafely<ApiEnvelope<InboxAssigneeHolder[]>>(r))
      .then((j) => { if (j?.success) setAssigneeHolders(j.data || []) })
      .catch(() => {})
  }, [headers])
  useEffect(() => { loadAssigneeHolders() }, [loadAssigneeHolders])

  // Phase 5 — load team folders once.
  useEffect(() => {
    fetch("/api/v1/inbox/folders", { headers })
      .then((r) => readJsonSafely<ApiEnvelope<{ id: string; name: string; color: string | null }[]>>(r))
      .then((j) => { if (j?.success) setFolders(j.data || []) })
      .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id, session?.user?.organizationId])

  const createFolder = async () => {
    const name = normalizeInboxFolderName(newFolderName)
    if (!name) {
      toast.error(t("folderNameInvalid"))
      return
    }
    setFolderSaving(true)
    try {
      const res = await fetch("/api/v1/inbox/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ name }),
      })
      const j = await res.json()
      if (res.ok && j.success) {
        setFolders((prev) => [...prev, j.data])
        setNewFolderName("")
        setShowNewFolder(false)
      } else {
        console.error("inbox: folder create failed", res.status)
        toast.error(t("folderCreateFailed"))
      }
    } catch (err) {
      console.error(err)
      toast.error(t("folderCreateFailed"))
    } finally {
      setFolderSaving(false)
    }
  }

  const deleteFolder = async (id: string) => {
    // Team-shared + destructive — confirm before removing (undo-toast is a 5b nicety).
    if (typeof window !== "undefined" && !window.confirm(t("deleteFolderConfirm"))) return
    try {
      const res = await fetch(`/api/v1/inbox/folders/${id}`, { method: "DELETE", headers })
      if (res.ok) {
        setFolders((prev) => prev.filter((f) => f.id !== id))
        // If the deleted folder was the active filter, clear it — else the list
        // locks empty with no rail row left to toggle the filter off.
        if (folderFilter === id) { setFolderFilter(null); setSelected(null) }
      } else {
        console.error("inbox: folder delete failed", res.status)
      }
    } catch (err) {
      console.error(err)
    }
  }

  // Phase 5b — file a conversation into a folder (or null = unfile). Deselect
  // after, since it may leave the active folder filter.
  const setConvFolder = async (folderId: string | null) => {
    const scid = selectedConvo?.socialConversationId
    if (!scid) return
    setStatusSaving(true)
    try {
      const ok = await patchThreadConversations({ folderId })
      if (!ok) console.error("inbox: folder assign failed")
      else { await fetchInbox(); setSelected(null) }
    } catch (err) {
      console.error(err)
    } finally {
      setStatusSaving(false)
    }
  }

  useEffect(() => {
    if (selected === null) return
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [selected])

  // With a person chosen in «Ответственный», the list and every count beside it are her conversations
  // only — the server's answer then also holds her older ones, which no other count should take in.
  const scopedConversations = useMemo(
    () => (assigneeId ? conversations.filter((c) => convMatchesAssignee(c, assigneeId)) : conversations),
    [conversations, assigneeId],
  )

  /* ── Per-channel counts for the rail ── */
  const channelCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const c of scopedConversations) {
      for (const ch of c.channels) counts[ch] = (counts[ch] || 0) + 1
    }
    return counts
  }, [scopedConversations])

  // A platform with several live numbers or pages lists them under itself, always open (owner,
  // 2026-11-10: «если номеров несколько, то должно быть раскрытым всегда, не только ватсап»).
  // One account — nothing to tell apart, the platform line stands alone as before.
  const accountsByChannel = useMemo(() => inboxAccountsByChannel(channelAccounts), [channelAccounts])

  const accountCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const c of scopedConversations) {
      const id = c.channelAccount?.id
      if (id) counts[id] = (counts[id] || 0) + 1
    }
    return counts
  }, [scopedConversations])

  const lifecycleOptions = useMemo(() => {
    const present = new Set(conversations.map((c) => c.contactLifecycleStage).filter(Boolean) as string[])
    return [
      ...CONTACT_LIFECYCLE_ORDER.filter((stage) => present.has(stage)),
      ...Array.from(present).filter((stage) => !CONTACT_LIFECYCLE_ORDER.includes(stage as typeof CONTACT_LIFECYCLE_ORDER[number])).sort(),
    ]
  }, [conversations])

  const conversationTagOptions = useMemo(() => {
    const tags = new Set<string>()
    for (const c of conversations) {
      for (const tag of c.conversationTags ?? []) tags.add(tag)
    }
    return Array.from(tags).sort((a, b) => a.localeCompare(b))
  }, [conversations])

  useEffect(() => {
    if (lifecycleFilter !== "all" && !lifecycleOptions.includes(lifecycleFilter)) setLifecycleFilter("all")
  }, [lifecycleFilter, lifecycleOptions])

  useEffect(() => {
    if (conversationTagFilter !== "all" && !conversationTagOptions.includes(conversationTagFilter)) setConversationTagFilter("all")
  }, [conversationTagFilter, conversationTagOptions])

  const matchesSearchAndN3Filters = useCallback((c: InboxConversation, query: string) => {
    if (lifecycleFilter !== "all" && c.contactLifecycleStage !== lifecycleFilter) return false
    if (customerStageFilter !== "all") {
      if (
        customerStageFilter === "unclassified"
        && (c.customerStage || (c.salesCallOutcomes?.length ?? 0) > 0)
      ) return false
      if (
        customerStageFilter !== "unclassified"
        && c.customerStage !== customerStageFilter
        && !c.salesCallOutcomes?.includes(customerStageFilter)
      ) return false
    }
    if (conversationTagFilter !== "all" && !(c.conversationTags ?? []).includes(conversationTagFilter)) return false
    if (unrepliedOnly && c.lastDirection !== "inbound") return false
    if (!query) return true
    return (
      c.contactName.toLowerCase().includes(query) ||
      c.lastMessage.toLowerCase().includes(query) ||
      (c.contactEmail || "").toLowerCase().includes(query)
    )
  }, [lifecycleFilter, customerStageFilter, conversationTagFilter, unrepliedOnly])

  // Phase 2c — per-view counts WITHIN the current status tab, so the rail badges
  // match the visible list (which is filtered by tab + view + search).
  const viewCounts = useMemo(() => {
    const now = Date.now()
    const inTab = scopedConversations.filter((c) => convStatusTab(c, now) === statusTab)
    return {
      all: inTab.length,
      me: inTab.filter((c) => convMatchesView(c, "me", myUserId)).length,
      unassigned: inTab.filter((c) => convMatchesView(c, "unassigned", myUserId)).length,
      others: inTab.filter((c) => convMatchesView(c, "others", myUserId)).length,
      chatbot: inTab.filter((c) => convMatchesView(c, "chatbot", myUserId)).length,
      awaiting: inTab.filter((c) => convMatchesView(c, "awaiting", myUserId)).length,
      comments: inTab.filter((c) => convMatchesView(c, "comments", myUserId)).length,
      participating: inTab.filter((c) => convMatchesView(c, "participating", myUserId)).length,
    } as Record<string, number>
  }, [scopedConversations, myUserId, statusTab])

  // «Etiketlər» in the rail: each label with how many conversations of this status tab carry it.
  const railLabels = useMemo(() => {
    const now = Date.now()
    return labelCounts(scopedConversations.filter((c) => convStatusTab(c, now) === statusTab)).slice(0, 8)
  }, [scopedConversations, statusTab])

  // Phase 2 — count badges for the status tabs (opened/closed/snoozed), within the CURRENT view +
  // folder + search so each badge matches what the list shows when that tab is selected. Mirrors the
  // `filtered` predicate minus the statusTab gate.
  const statusCounts = useMemo(() => {
    const now = Date.now()
    const q = search.toLowerCase()
    const base = scopedConversations.filter((c) => {
      if (!convMatchesView(c, view, myUserId)) return false
      if (folderFilter && c.folderId !== folderFilter) return false
      if (accountFilter && c.channelAccount?.id !== accountFilter) return false
      return matchesSearchAndN3Filters(c, q)
    })
    return {
      opened: base.filter((c) => convStatusTab(c, now) === "opened").length,
      closed: base.filter((c) => convStatusTab(c, now) === "closed").length,
      snoozed: base.filter((c) => convStatusTab(c, now) === "snoozed").length,
    } as Record<StatusTab, number>
  }, [scopedConversations, search, view, myUserId, folderFilter, accountFilter, matchesSearchAndN3Filters])

  /* ── Filtered list: status tab (Phase 2) + search ── */
  const pendingFolderActive = folders.find((folder) => folder.id === folderFilter)?.name === "Gözləmədə"
  const filtered = useMemo(() => {
    const now = Date.now()
    const q = search.toLowerCase()
    return scopedConversations.filter((c) => {
      // Gözləmədə is a workflow folder, so it must show both active and
      // date-snoozed pending conversations in one place.
      if (!pendingFolderActive && convStatusTab(c, now) !== statusTab) return false
      if (!convMatchesView(c, view, myUserId)) return false
      if (folderFilter && c.folderId !== folderFilter) return false
      if (accountFilter && c.channelAccount?.id !== accountFilter) return false
      return matchesSearchAndN3Filters(c, q)
    }).sort((a, b) => {
      const diff = new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()
      return sortOrder === "newest" ? diff : -diff
    })
  }, [scopedConversations, search, statusTab, view, myUserId, folderFilter, accountFilter, matchesSearchAndN3Filters, sortOrder, pendingFolderActive])

  const listWindow = useListWindow(filtered.length)

  // Track the open conversation by a STABLE key (social-conversation / contact / first-message id),
  // NOT the list index — a re-sort after sending or a new inbound message would otherwise point the
  // open thread at the wrong conversation, so the just-sent message only appeared after a manual
  // page refresh. Keying by identity keeps the right thread open + live-updating.
  // `threadKey` first: a customer's thread keeps its key when his next message arrives on another channel.
  const convoKey = (c: InboxConversation) => c.webChatSessionId || c.threadKey || c.socialConversationId || c.contactId || c.messages[0]?.id || ""
  const selectedConvo = selected !== null ? (filtered.find((c) => convoKey(c) === selected) ?? null) : null
  // AI training on this conversation's channel (lib/inbox/learning): the strip and the marks under answers.
  const learning = useConversationLearning(selectedConvo?.socialConversationId, selectedConvo?.messages.length)
  // The open customer: his whole history, all his conversations, and where a reply goes.
  const customerThread = useCustomerThread(selectedConvo, headers, selectedConvo?.lastMessageAt)
  customerThreadIdsRef.current = customerThread.conversationIds
  // The conversation a reply goes through — the one of the chosen channel, never another channel's.
  const replyConversationId = (() => {
    const target = customerThread.replyTarget
    if (target && target.channel === replyChannel) return target.conversationId
    return customerThread.replyTargets.find((x) => x.channel === replyChannel)?.conversationId ?? null
  })()
  useEffect(() => {
    if (customerThread.replyTarget) setReplyChannel(customerThread.replyTarget.channel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerThread.replyTarget?.key])
  // An answer to an Instagram comment (lib/social/instagram-comments): when the person's newest
  // message on this Instagram conversation is a comment, the reply answers it — in Direct by default
  // (owner, 2026-11-16), or publicly under the post. Direct is locked when Meta would refuse it: the
  // comment's one private reply is spent or 7 days old, and the person has not written in Direct.
  const [commentMode, setCommentMode] = useState<"direct" | "public">("direct")
  // Direct is closed and the operator pressed send without choosing: the composer asks once whether this
  // goes publicly under the post (owner, 2026-12-09 — a grey send button explained nothing).
  const [askPublicReply, setAskPublicReply] = useState(false)
  useEffect(() => { setCommentMode("direct"); setAskPublicReply(false); setPhotoRefused(false); setQuoting(null) }, [replyConversationId])
  // A quote names a message of ONE channel's thread; the other channel's API has never heard of it.
  useEffect(() => { setQuoting(null) }, [replyChannel])
  const replyComment = (() => {
    if (composerTab !== "reply" || replyChannel !== "instagram" || !replyConversationId) return null
    let newest: (typeof customerThread.messages)[number] | null = null
    for (const m of customerThread.messages) {
      if (m.direction !== "inbound" || m.channelType !== "instagram" || m.conversationId !== replyConversationId) continue
      if (!newest || new Date(m.createdAt).getTime() > new Date(newest.createdAt).getTime()) newest = m
    }
    const stored = newest ? storedInstagramComment(newest.metadata) : null
    if (!newest || !stored) return null
    const sinceDirect = hoursSinceCustomerWrote(
      customerThread.messages.filter((m) => m.conversationId === replyConversationId),
      "instagram",
    )
    const directLocked = !privateReplyAvailable(newest) && (sinceDirect === null || sinceDirect >= 7 * 24)
    // Why Direct is closed: our one private reply is spent and they have not answered, or the comment
    // is older than the 7 days Meta allows for it.
    const lockReason: "spent" | "expired" | null = directLocked ? (stored.privateReplyAt ? "spent" : "expired") : null
    // The private reply is the only message Meta lets through until they answer (Meta, Private
    // Replies: «Only one message can be sent to the commenter»). Say so before it goes.
    const onlyOneDirect = !directLocked && privateReplyAvailable(newest) && (sinceDirect === null || sinceDirect >= 24)
    // Direct answers the comment through its private reply while that is unspent (send-conversation-reply).
    const privateReply = privateReplyAvailable(newest)
    return { messageId: newest.id, text: newest.body, directLocked, lockReason, onlyOneDirect, privateReply }
  })()
  // Locked Direct never turns into «under the post» by itself. Owner, 2026-12-08: after the first
  // Direct answer the composer silently switched to the public reply, so the next message he meant for
  // Direct would have gone under the post for everyone to read. Public needs his own click.
  const commentReplyMode: "direct" | "public" | null = replyComment
    ? (replyComment.directLocked ? (commentMode === "public" ? "public" : null) : commentMode)
    : null
  // An answer to a comment carries no file: under the post Instagram takes text, and the one private reply
  // it lets through until the person writes back is text too (send-conversation-reply refuses both). The
  // composer says so the moment a photo is added, not after the send (owner, 2026-12-10).
  const filesBarred: "private" | "public" | null = !replyComment ? null
    : commentReplyMode === "direct" ? (replyComment.privateReply ? "private" : null)
    : "public"
  // The operator tried to add a file where none can go: the line saying why stays up for this conversation.
  const [photoRefused, setPhotoRefused] = useState(false)
  const showNoPhoto = !!filesBarred && (photoRefused || attachments.length > 0)
  /** PATCH every conversation of the open customer — assign, folder, snooze, reopen act on all his channels. */
  const patchThreadConversations = async (body: Record<string, unknown>): Promise<boolean> => {
    const ids = customerThread.conversationIds
    if (ids.length === 0) return false
    const results = await Promise.all(ids.map((id) => fetch(`/api/v1/inbox/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    })))
    const failed = results.find((res) => !res.ok)
    if (failed) console.error("inbox: conversation save failed", failed.status)
    return !failed
  }
  // After «Bu eyni müştəridir» / «Ayır» the conversation belongs to another thread — open that one.
  const [pendingThreadConversation, setPendingThreadConversation] = useState<string | null>(null)
  useEffect(() => {
    if (!pendingThreadConversation) return
    const next = conversations.find((c) => c.threadConversations?.some((tc) => tc.id === pendingThreadConversation))
    if (next) {
      setSelected(convoKey(next))
      setThreadTab("chats")
      setThreadChannelFilter(null)
      setPendingThreadConversation(null)
    }
  }, [conversations, pendingThreadConversation])
  // Another conversation opens on all its channels, whatever chip the previous one had pressed.
  useEffect(() => { setThreadChannelFilter(null) }, [selected])

  /* ── Bulk selection & actions ── */
  const BULK_LIMIT = 50
  // Selectable = anything the server can address: a persisted conversation, a
  // web-chat session, or a channel thread with a stable identity the bulk API
  // can materialize into a shell (contact / email / phone / telegram chat).
  const bulkSelectable = (c: InboxConversation) =>
    Boolean(c.socialConversationId || c.webChatSessionId || c.contactId || c.contactEmail || c.contactPhone || c.telegramChatId)
  const toggleBulk = (c: InboxConversation) => {
    const key = convoKey(c)
    setBulkSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else if (next.size < BULK_LIMIT) {
        next.add(key)
      } else {
        // The 51st click must not fail silently — say why the box stayed unchecked.
        setBulkNotice({ tone: "warning", text: t("bulkLimitReached", { count: BULK_LIMIT }) })
        return prev
      }
      return next
    })
  }
  const clearBulk = () => setBulkSelected(new Set())
  const openBulkClose = () => {
    bulkCloseOperationIdRef.current = crypto.randomUUID()
    setBulkCloseOpen(true)
  }
  const handleBulkCloseOpenChange = (open: boolean) => {
    if (open && !bulkCloseOperationIdRef.current) {
      bulkCloseOperationIdRef.current = crypto.randomUUID()
    }
    if (!open && !bulkBusy) bulkCloseOperationIdRef.current = null
    setBulkCloseOpen(open)
  }
  const allVisibleSelectable = filtered.filter(bulkSelectable)
  const selectAllVisible = () => {
    setBulkSelected((prev) => {
      const keys = allVisibleSelectable.slice(0, BULK_LIMIT).map(convoKey)
      const allIn = keys.length > 0 && keys.every((k) => prev.has(k))
      return allIn ? new Set() : new Set(keys)
    })
  }
  // Filter/view switches change what the keys refer to visually — never carry a
  // selection across them (mirrors every place the single `selected` resets).
  useEffect(() => { setBulkSelected(new Set()) }, [view, statusTab, channelFilter, accountFilter, folderFilter, search, lifecycleFilter, customerStageFilter, conversationTagFilter, unrepliedOnly, assigneeId])

  const runBulk = async (
    action: "close" | "pending" | "assign" | "folder" | "tags",
    extra: { message?: string; operationId?: string; assignedTo?: string | null; folderId?: string | null; tags?: string[]; closeOutcome?: string; followUpAt?: string } = {},
  ) => {
    if (bulkBusy || bulkSelected.size === 0) return
    const chosen = conversations.filter((c) => bulkSelected.has(convoKey(c)))
    // Web-chat threads are session-driven (status/assignee live on WebChatSession);
    // persisted conversations go by their SocialConversation id; everything else
    // (WhatsApp/SMS/Telegram/Email groupings) travels as a threadRef the server
    // materializes into an idempotent platform-"inbox" shell.
    const webChatSessionIds = chosen.filter((c) => c.webChatSessionId).map((c) => c.webChatSessionId as string)
    // A customer's thread is all his channels: the action reaches every one of his conversations, and a
    // farewell goes once — to the channel being answered (the open thread) or where he wrote last.
    const isOpen = (c: InboxConversation) => selectedConvo !== null && convoKey(c) === convoKey(selectedConvo)
    const persisted = chosen.filter((c) => !c.webChatSessionId && c.socialConversationId)
    const ids = [...new Set(persisted.flatMap((c) => (isOpen(c) && customerThread.conversationIds.length ? customerThread.conversationIds : threadConversationIds(c))))]
    const farewellIds = [...new Set(persisted.map((c) => (isOpen(c)
      ? replyConversationId
      : defaultReplyTarget(replyTargetsOf(c), c.lastChannel)?.conversationId) || c.socialConversationId as string))]
    const threadRefs = chosen
      .filter((c) => !c.webChatSessionId && !c.socialConversationId)
      .map((c) => ({
        key: convoKey(c),
        channel: c.lastChannel,
        ...(c.contactId ? { contactId: c.contactId } : {}),
        ...(c.contactEmail ? { contactEmail: c.contactEmail } : {}),
        ...(c.contactPhone ? { contactPhone: c.contactPhone } : {}),
        ...(c.telegramChatId ? { telegramChatId: c.telegramChatId } : {}),
        contactName: c.contactName,
        messageIds: c.messages.map((m) => m.id),
      }))
    if (ids.length + webChatSessionIds.length + threadRefs.length === 0) return
    setBulkBusy(true)
    setBulkNotice(null)
    try {
      const res = await fetch("/api/v1/inbox/conversations/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ action, ids, webChatSessionIds, threadRefs, ...(action === "close" ? { farewellIds } : {}), ...extra }),
      })
      const json = await readJsonSafely<ApiEnvelope<{ summary?: { requested: number; updated: number; sendFailed: number; deliveryUnknown: number } }>>(res)
      if (!res.ok || !json?.success) {
        // Hard failure: keep the selection (and the dialog) so the operator can retry.
        setBulkNotice({ tone: "error", text: (json as { error?: string } | null)?.error || t("bulkFailed") })
        return
      }
      const summary = json.data?.summary
      const updated = summary?.updated ?? 0
      const skipped = (summary?.requested ?? 0) - updated
      if (skipped > 0 || (summary?.sendFailed ?? 0) > 0 || (summary?.deliveryUnknown ?? 0) > 0) {
        const parts: string[] = []
        if (skipped > 0) parts.push(t("bulkPartialFailed", { count: skipped }))
        if ((summary?.sendFailed ?? 0) > 0) parts.push(t("bulkSendFailed", { count: summary!.sendFailed }))
        if ((summary?.deliveryUnknown ?? 0) > 0) {
          parts.push(t("bulkDeliveryUnknown", { count: summary!.deliveryUnknown }))
        }
        setBulkNotice({ tone: "warning", text: parts.join(" · ") })
      } else {
        setBulkNotice({ tone: "success", text: t("bulkDone", { count: updated }) })
      }
      bulkCloseOperationIdRef.current = null
      setBulkCloseOpen(false)
      clearBulk()
      await fetchInbox()
      // Who holds conversations changed with an assignment.
      if (action === "assign") loadAssigneeHolders()
    } catch {
      // Network-level rejection (offline/proxy reset) — surface it, keep state for retry.
      setBulkNotice({ tone: "error", text: t("bulkFailed") })
    } finally {
      setBulkBusy(false)
    }
  }
  // «Hand over all»: the server moves every open conversation the person holds — the ones this list
  // has no room for included — and answers with how many it really moved. The filter stays on the
  // person afterwards: her list, now empty, is the proof that nothing was left behind.
  const transferAll = async (toUserId: string) => {
    if (!assigneeChoice || transferBusy) return
    setTransferBusy(true)
    setTransferError(null)
    try {
      const res = await fetch("/api/v1/inbox/assignees/transfer", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ from: assigneeChoice.id, to: toUserId }),
      })
      const json = await readJsonSafely<ApiEnvelope<{ total?: number }>>(res)
      if (!res.ok || !json?.success) {
        // Nothing was moved: the dialog stays open and says so.
        setTransferError(t("assigneeTransferFailed"))
        return
      }
      const name = agents.find((agent) => agent.id === toUserId)?.name || toUserId
      setBulkNotice({ tone: "success", text: t("assigneeTransferDone", { count: json.data?.total ?? 0, name }) })
      setTransferOpen(false)
      clearBulk()
      await fetchInbox()
      loadAssigneeHolders()
    } catch {
      setTransferError(t("assigneeTransferFailed"))
    } finally {
      setTransferBusy(false)
    }
  }
  const confirmBulkClose = (
    farewell: string,
    outcome: "won" | "lost" | "pending" | "none",
    followUpAt?: string,
  ) => {
    if (outcome === "pending") {
      return runBulk("pending", { ...(followUpAt ? { followUpAt: new Date(followUpAt).toISOString() } : {}) })
    }
    const operationId = bulkCloseOperationIdRef.current ?? crypto.randomUUID()
    bulkCloseOperationIdRef.current = operationId
    return runBulk("close", {
      ...(farewell ? { message: farewell } : {}),
      operationId,
      closeOutcome: outcome,
    })
  }
  const selectedCallLogs = useMemo(() => {
    const byId = new Map<string, InboxCallLog>()
    for (const call of customerThread.callLogs) byId.set(call.id, call)
    for (const call of selectedConvo?.callLogs ?? []) byId.set(call.id, call)
    for (const call of conversationCalls) byId.set(call.id, call)
    return Array.from(byId.values()).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
  }, [conversationCalls, selectedConvo?.callLogs, customerThread.callLogs])

  /* ── First / last seen for the context panel ── */
  const seen = useMemo(() => {
    if (!selectedConvo || selectedConvo.messages.length === 0) return null
    const times = selectedConvo.messages.map((m) => new Date(m.createdAt).getTime())
    return { first: new Date(Math.min(...times)), last: new Date(Math.max(...times)) }
  }, [selectedConvo])

  /**
   * Which of our accounts the open thread reached — «Lead Drive · +994 77 320 10 00» — written the
   * way «Ayarlar → Kanallar» writes it, down to the «Meta ID» word in front of a row that has only
   * Meta's id. The server resolves the channel (lib/inbox/conversation-channel); the screen only
   * puts the pieces in one line.
   */
  const accountLine = useMemo(
    () => channelAccountLine(selectedConvo?.channelAccount, t("channelMetaIdPrefix")),
    [selectedConvo, t],
  )

  /**
   * And the address the customer writes from — shown only when «Təfərrüatlar» a few lines above is
   * not already showing it. That row prints `conversationPhone`, which itself falls back to the
   * WhatsApp number in the message metadata, so on most WhatsApp threads the two are the same string
   * and this line stays away. It appears where they differ — a contact whose saved phone is not the
   * number this chat comes from — and where the address is of a kind the details never print at all,
   * such as a Telegram handle.
   */
  const customerChannelAddress = useMemo(() => {
    const address = selectedConvo?.channelAddress
    if (!address || !selectedConvo) return null
    if (sameChannelAddress(address, conversationPhone(selectedConvo))) return null
    if (sameChannelAddress(address, selectedConvo.contactEmail)) return null
    return address
  }, [selectedConvo])

  /* ── Phase 4 — quick replies (a macro's `add_comment` text) + emoji insert ── */
  const quickReplies = useMemo(() => extractQuickReplies(macros), [macros])

  const insertIntoReply = (snippet: string) => {
    setReplyText((prev) => (prev ? `${prev}${prev.endsWith(" ") ? "" : " "}${snippet}` : snippet))
    setShowEmoji(false)
    setShowQuickReplies(false)
    replyInputRef.current?.focus()
  }

  // E3.1b — insert a snippet: substitute {{vars}} from the open conversation, then replace
  // the trailing "/<query>" the agent typed with the filled body. Best-effort atomic
  // usage-count bump (closes the [P3] usageCount tail).
  const applySnippet = (s: MessageSnippetLike) => {
    const filled = applySnippetVariables(s.body, {
      contact: { name: selectedConvo?.contactName, email: selectedConvo?.contactEmail },
      agent: { name: session?.user?.name },
    })
    setReplyText((prev) =>
      /(^|\s)\/[^\s/]*$/.test(prev)
        ? prev.replace(/(^|\s)\/[^\s/]*$/, (_m, p1) => `${p1}${filled}`)
        : prev
          ? `${prev} ${filled}`
          : filled,
    )
    setSnippetQuery(null)
    replyInputRef.current?.focus()
    fetch(`/api/v1/message-snippets/${s.id}/use`, { method: "POST", headers }).catch(() => {})
  }

  // E3.2 — AI Assist: send the current draft (+ the last inbound message) to the
  // compose-assist endpoint and drop the suggestion into the reply box to edit.
  const assistCompose = async (action: string) => {
    setShowAiAssist(false)
    const lastInbound = [...(selectedConvo?.messages ?? [])].reverse().find((m) => m.direction === "inbound")?.body
    const fail = locale === "ru" ? "Не удалось получить ответ ИИ" : locale === "az" ? "AI köməyi alınmadı" : "AI assist failed"
    setAiAssisting(true)
    try {
      const res = await fetch("/api/v1/inbox/ai-assist", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        // «Suggest» on a conversation answers it as the page's AI would: its character, its knowledge,
        // the whole thread (lib/inbox/ai-suggest-reply). The other actions work on the typed draft.
        // On a comment the suggestion is written for where the answer goes — Direct or under the post.
        body: JSON.stringify({
          action, draft: replyText, lastInbound, lang: locale,
          conversationId: selectedConvo?.socialConversationId || undefined,
          ...(replyComment && commentReplyMode ? { commentMode: commentReplyMode } : {}),
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok && j.success && j.data?.suggestion) {
        setReplyText(j.data.suggestion)
        replyInputRef.current?.focus()
        // Names the rule the reply broke and the sentence — not «price» for every reason (lib/inbox/ai-suggest-warning).
        if (j.data.unverifiedOffer) setSendError(aiSuggestionWarning(locale, j.data.unverified))
      } else if (j.error === "no_customer_message") {
        setSendError(locale === "ru" ? "В переписке нет сообщения клиента, на которое отвечать" : locale === "az" ? "Söhbətdə cavablanacaq müştəri mesajı yoxdur" : "There is no customer message to answer")
      } else if (res.status === 429) {
        setSendError(locale === "ru" ? "Месячный лимит ИИ исчерпан" : locale === "az" ? "Aylıq AI limiti bitib" : "Monthly AI budget reached")
      } else {
        setSendError(fail)
      }
    } catch {
      setSendError(fail)
    } finally {
      setAiAssisting(false)
    }
  }

  // Phase 4 — close the emoji / quick-reply popovers on outside click or Escape.
  useEffect(() => {
    if (!showEmoji && !showQuickReplies && !showAiAssist && !showAssign && !showParticipants && !showMore) return
    const close = () => { setShowEmoji(false); setShowQuickReplies(false); setShowAiAssist(false); setShowAssign(false); setShowParticipants(false); setShowMore(false) }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      const inside = composerRef.current?.contains(t) || assignRef.current?.contains(t) || participantsRef.current?.contains(t) || moreRef.current?.contains(t)
      if (!inside) close()
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [showEmoji, showQuickReplies, showAiAssist, showAssign, showParticipants, showMore])

  // The inbox's width, measured before paint and on every resize: the window,
  // the CRM menu collapsed or not.
  useLayoutEffect(() => {
    if (!inboxRootEl) return
    const measure = () => setInboxWidth(Math.round(inboxRootEl.getBoundingClientRect().width))
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(inboxRootEl)
    return () => observer.disconnect()
  }, [inboxRootEl])
  const listBesideThread = inboxListBesideThread(inboxWidth)
  const railFolded = inboxRailFolded(inboxWidth)
  const contactPanelBeside = inboxPanelBesideThread(inboxWidth)

  // A card opened over the conversation is not left open for when the window
  // narrows again past the column: there it would cover the conversation.
  useEffect(() => {
    if (contactPanelBeside) setContactPanelOpen(false)
  }, [contactPanelBeside])
  const railDrawerOpen = railFolded && railOpen

  // A rail that stands again (the window grew) is not left open for the next phone width.
  useEffect(() => {
    if (!railFolded) setRailOpen(false)
  }, [railFolded])

  // The open rail takes the keyboard, and Escape closes it back onto «Qovluqlar».
  // Focus goes to the rail itself, not to a button in it: a focused button opens
  // its hint, and on a phone that bubble would stand over the list after every
  // tap. For the same reason a tap that closes the rail leaves focus alone.
  useEffect(() => {
    if (!railDrawerOpen) return
    railRef.current?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      setRailOpen(false)
      railToggleRef.current?.focus()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [railDrawerOpen])

  // Where the list stands, in words, beside «Qovluqlar»: the rail that says it is folded.
  const railFolder = folderFilter ? folders.find((f) => f.id === folderFilter)?.name ?? null : null
  const railAccount = accountFilter ? (accountsByChannel[channelFilter] ?? []).find((a) => a.id === accountFilter) ?? null : null
  const railChannel = channelFilter !== "all"
    ? (railAccount ? channelAccountShortLabel(railAccount) ?? channelLabel(channelFilter) : channelLabel(channelFilter))
    : null
  const railPlace = [
    view !== "all" || (!railChannel && !railFolder) ? t(`view_${view}`) : null,
    railChannel,
    railFolder,
  ].filter(Boolean).join(" · ")

  // The thread header's width decides which actions stand in it (see
  // thread-header-layout.ts). Measured before paint, then on every resize: the
  // column changes with the window, the CRM menu and the list beside it. When
  // the list has stepped aside, «Söhbətlər» stands at the start of the same row,
  // so the name and the actions get what is left beside it (and the 12 px gap).
  useLayoutEffect(() => {
    if (!threadHeaderEl) return
    const measure = () => {
      const back = threadBackRef.current?.getBoundingClientRect().width ?? 0
      setThreadHeaderWidth(Math.round(threadHeaderEl.getBoundingClientRect().width - (back > 0 ? back + 12 : 0)))
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(threadHeaderEl)
    return () => observer.disconnect()
  }, [threadHeaderEl, listBesideThread])
  const threadHeaderLayout = threadHeaderTier(threadHeaderWidth)

  // «Daha çox» opens on its list of actions, never on a list left from last time,
  // and never on top of another header list still standing open.
  const toggleMore = () => {
    setMoreView("root")
    setShowAssign(false)
    setShowParticipants(false)
    setShowMore((open) => !open)
  }

  // The reply box grows with its text (owner, 2026-11-15: a long text pasted
  // into the one-line box could not be read back). It starts one line high,
  // grows to the CSS max-height and scrolls inside after that; an emptied box
  // (sent, switched tab or conversation) is one line again. Measured on the
  // width it has now, so a resized window refits it too.
  // It also stops where the column ends (owner, 2026-12-10, «нет кнопки отправить»): in a short window
  // the send row went below the edge — the conversation keeps a few lines and the composer stays whole.
  const fitReplyBox = useCallback(() => {
    const box = replyInputRef.current
    if (!box) return
    box.style.height = "auto"
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`
    const column = box.closest("section")
    const composer = composerBoxRef.current
    const thread = threadListRef.current
    if (!column || !composer || !thread) return
    const current = box.offsetHeight
    const height = replyBoxHeight({
      current,
      composerBottom: composer.getBoundingClientRect().bottom,
      columnBottom: column.getBoundingClientRect().bottom,
      threadHeight: thread.clientHeight,
      threadSqueezed: thread.scrollHeight > thread.clientHeight + 1,
    })
    if (height < current) box.style.height = `${height}px`
  }, [])
  useLayoutEffect(() => { fitReplyBox() }, [fitReplyBox, replyText, composerTab, selected])
  useEffect(() => {
    window.addEventListener("resize", fitReplyBox)
    // Anything else in the column that grows or shrinks (a warning line, a banner that loads late, a photo
    // added) changes the conversation's height: refit then too. Same answer twice is no change — no loop.
    const thread = threadListRef.current
    const watcher = thread && typeof ResizeObserver === "function" ? new ResizeObserver(() => fitReplyBox()) : null
    if (thread && watcher) watcher.observe(thread)
    return () => { window.removeEventListener("resize", fitReplyBox); watcher?.disconnect() }
  }, [fitReplyBox, selected])

  // The customer card over the conversation: a press anywhere outside it closes
  // it, and so does Escape. The column beside it stays put. Inside means the card itself, the avatar that toggles it (its own click does
  // that), and a dialog or popover: the lead handoff dialog is opened from the
  // card but renders beside it, and a press there must not take the card away.
  // A dialog swallows its own Escape in the capture phase, so Escape there
  // closes the dialog and leaves the card. A target already gone from the page
  // was removed by the press itself — never read that as «outside».
  const contactPanelVisible = selectedConvo !== null && (contactPanelBeside ? !contactPanelHidden : contactPanelOpen)
  // Read only while the card is open: a closed card costs the conversation nothing.
  const conversationPanel = useConversationPanel(
    contactPanelVisible ? selectedConvo?.socialConversationId : null,
    headers,
    customerThread.conversationIds,
  )
  const contactPanelOverlay = contactPanelVisible && !contactPanelBeside
  useEffect(() => {
    if (!contactPanelOverlay) return
    const onDown = (e: MouseEvent) => {
      const target = e.target
      if (!(target instanceof Element) || !target.isConnected) return
      if (contactPanelRef.current?.contains(target) || contactPanelToggleRef.current?.contains(target)) return
      if (target.closest("[data-dialog-root], [role='dialog'], [data-radix-popper-content-wrapper], [data-sonner-toaster]")) return
      setContactPanelOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setContactPanelOpen(false) }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [contactPanelOverlay])

  // Phase 3 — load the selected conversation's contact tags (contact-level).
  // `selectedContactIdRef` + the `ignore` flag guard against a stale write when
  // the user switches conversations while a GET/PATCH is still in flight.
  useEffect(() => {
    const cid = selectedConvo?.contactId ?? null
    selectedContactIdRef.current = cid
    setContactTags([]) // drop the previous contact's tags immediately
    if (!cid) { setTagsLoading(false); return }
    let ignore = false
    setTagsLoading(true)
    fetch(`/api/v1/contacts/${cid}`, { headers })
      .then((r) => readJsonSafely<ApiEnvelope<{ tags?: string[] }>>(r))
      .then((j) => { if (!ignore && j?.success) setContactTags(j.data?.tags || []) })
      .catch(() => {})
      .finally(() => { if (!ignore) setTagsLoading(false) })
    return () => { ignore = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConvo?.contactId])

  // Phase 3b — load the selected conversation's internal notes.
  // A customer's thread keeps its key while his newest message moves between channels, so what belongs
  // to the opened customer resets on the key, and only the primary conversation's calls follow `scid`.
  useEffect(() => {
    const scid = selectedConvo?.socialConversationId ?? null
    setNotes([])
    setCallError(null)
    setCallNoticeTone("error")
    const params = new URLSearchParams(window.location.search)
    const deepLinked = params.get("conversation")
    const deepLinkedCallsTab = !!deepLinked && params.get("tab") === "calls"
      && (deepLinked === scid || customerThreadIdsRef.current.includes(deepLinked))
    setThreadTab(deepLinkedCallsTab ? "calls" : "chats")
    // The address names a thread that is no longer open: it goes, so that the same notification opens it again.
    const answered = !!deepLinked && deepLink.current.id === deepLinked && deepLink.current.tries === 0
    if (answered && deepLinked !== scid && !customerThreadIdsRef.current.includes(deepLinked)) {
      params.delete("conversation")
      params.delete("tab")
      window.history.replaceState(null, "", `${window.location.pathname}${params.size > 0 ? `?${params}` : ""}`)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])
  useEffect(() => {
    const scid = selectedConvo?.socialConversationId ?? null
    selectedScidRef.current = scid
    void loadConversationCalls(scid)
  }, [selectedConvo?.socialConversationId, loadConversationCalls])

  // The team's notes on every channel of the customer, in one list (notes are about him, not a channel).
  const threadNoteConversationIds = customerThread.conversationIds.join(",")
  useEffect(() => {
    const scid = selectedConvo?.socialConversationId ?? null
    if (!scid) return
    let ignore = false
    const ids = [...new Set([scid, ...threadNoteConversationIds.split(",").filter(Boolean)])]
    Promise.all(ids.map((id) => fetch(`/api/v1/inbox/conversations/${id}/notes`, { headers })
      .then((r) => readJsonSafely<ApiEnvelope<{ id: string; authorName: string; body: string; createdAt: string }[]>>(r))
      .then((j) => (j?.success ? j.data || [] : []))
      .catch(() => [])))
      .then((lists) => {
        if (ignore) return
        const byId = new Map(lists.flat().map((n) => [n.id, n]))
        setNotes([...byId.values()].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()))
      })
    return () => { ignore = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedConvo?.socialConversationId, threadNoteConversationIds])

  const saveContactTags = async (next: string[]) => {
    const cid = selectedConvo?.contactId
    if (!cid) return
    const prev = contactTags
    setContactTags(next) // optimistic
    setTagSaving(true)
    try {
      const res = await fetch(`/api/v1/contacts/${cid}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ tags: next }),
      })
      // revert only if the user is still viewing this same contact
      if (!res.ok) {
        console.error("inbox: contact tag save failed", res.status)
        if (selectedContactIdRef.current === cid) setContactTags(prev)
      }
    } catch (err) {
      console.error(err)
      if (selectedContactIdRef.current === cid) setContactTags(prev)
    } finally {
      setTagSaving(false)
    }
  }

  const addTag = () => {
    const next = appendTag(contactTags, tagInput)
    if (next !== contactTags) saveContactTags(next)
    setTagInput("")
  }
  const removeTag = (t: string) => saveContactTags(dropTag(contactTags, t))

  const saveConversationTags = async (next: string[]) => {
    const convo = selectedConvo
    const scid = convo?.socialConversationId
    if (!convo || !scid) return
    const key = convoKey(convo)
    const previous = convo.conversationTags ?? []
    setConversations((prev) => prev.map((c) => (convoKey(c) === key ? { ...c, conversationTags: next } : c)))
    setConversationTagSaving(true)
    try {
      const ok = await patchThreadConversations({ tags: next })
      if (!ok) {
        console.error("inbox: conversation tag save failed")
        setConversations((prev) => prev.map((c) => (convoKey(c) === key ? { ...c, conversationTags: previous } : c)))
      }
    } catch (err) {
      console.error(err)
      setConversations((prev) => prev.map((c) => (convoKey(c) === key ? { ...c, conversationTags: previous } : c)))
    } finally {
      setConversationTagSaving(false)
    }
  }

  const addConversationTag = () => {
    const current = selectedConvo?.conversationTags ?? []
    const next = appendTag(current, conversationTagInput)
    if (next !== current) saveConversationTags(next)
    setConversationTagInput("")
  }

  const removeConversationTag = (tag: string) => {
    saveConversationTags(dropTag(selectedConvo?.conversationTags ?? [], tag))
  }

  // Phase 3b — add an internal note; prepends to the list after the server confirms.
  const addNote = async (overrideText?: string) => {
    if (!selectedConvo) return
    const scid = selectedConvo.socialConversationId
    const text = (overrideText ?? noteInput).trim()
    if (!text) return
    const key = convoKey(selectedConvo)
    // @-mentions only come from the composer (overrideText). Keep only those whose @name is still in the
    // final text — the user may have deleted a mention after picking it.
    const mentions = overrideText === undefined ? [] : mentionedUserIds.filter((uid) => {
      const nm = agents.find((a) => a.id === uid)?.name || uid
      return text.includes(`@${nm}`)
    })
    // No scid yet (email/sms/web-chat thread not ensured) → id="new" + the thread identity so the API
    // ensure-creates the conversation before saving the note (mirrors addParticipant). «Команда» then
    // works on any thread without waiting for an inbound. Web-chat keys by session (not contactId).
    const noteBody: Record<string, unknown> = { body: text, mentionedUserIds: mentions }
    if (!scid) {
      noteBody.channel = selectedConvo.lastChannel
      noteBody.contactName = selectedConvo.contactName
      noteBody.messageIds = selectedConvo.messages.map((m) => m.id)
      if (selectedConvo.webChatSessionId) noteBody.webChatSessionId = selectedConvo.webChatSessionId
      else { noteBody.contactId = selectedConvo.contactId; noteBody.contactEmail = selectedConvo.contactEmail; noteBody.contactPhone = selectedConvo.contactPhone }
    }
    setNoteSaving(true)
    try {
      const res = await fetch(`/api/v1/inbox/conversations/${scid || "new"}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(noteBody),
      })
      const j = await res.json()
      if (res.ok && j.success) {
        // Only prepend if still viewing this conversation (avoid a stale write landing in another thread).
        if (selectedScidRef.current === scid) setNotes((prev) => [j.data, ...prev])
        // Self-heal: an ensure-created thread now has a real scid — stamp it so the notes panel + the next
        // note use it directly (ensure is idempotent, so a second "new" would be harmless regardless).
        const newScid = j.data?.socialConversationId
        if (!scid && newScid) setConversations((prev) => prev.map((c) => (convoKey(c) === key ? { ...c, socialConversationId: newScid } : c)))
        // Clear whichever input drove this — the composer "note" tab passes overrideText (replyText);
        // the right-panel note field uses noteInput.
        if (overrideText === undefined) setNoteInput(""); else { setReplyText(""); setMentionedUserIds([]); setMentionQuery(null) }
      } else {
        console.error("inbox: note save failed", res.status)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setNoteSaving(false)
    }
  }

  // Phase 2 — close/reopen a conversation via its SocialConversation row. After a
  // status change the thread usually leaves the current tab, so we deselect.
  const setConvStatus = async (status: string) => {
    const scid = selectedConvo?.socialConversationId
    if (!scid) return
    setStatusSaving(true)
    try {
      const ok = await patchThreadConversations({ status })
      if (!ok) {
        console.error("inbox: conversation status save failed")
      } else {
        await fetchInbox()
        setSelected(null)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setStatusSaving(false)
    }
  }

  const openLeadConversion = async () => {
    const scid = selectedConvo?.socialConversationId
    if (!scid || statusSaving) return
    setLeadAssignmentOpen(true)
    setLeadAssignmentLoading(true)
    setLeadAssignmentCandidates([])
    setLeadStandIns([])
    setLeadPromotable([])
    setLeadAssigneeId("")
    setLeadDraft(null)
    try {
      const res = await fetch(`/api/v1/inbox/conversations/${scid}/convert-to-lead`, { headers })
      const json = await readJsonSafely<ApiEnvelope<LeadAssigneeLists & {
        draft: Omit<InboxLeadDraft, "estimatedValue"> & { estimatedValue: number | null }
      }>>(res)
      if (!res.ok || !json?.success) throw new Error("assignment_load_failed")
      applyLeadAssignees(json.data ?? {})
      if (json.data?.draft) {
        setLeadDraft({
          ...json.data.draft,
          estimatedValue: json.data.draft.estimatedValue == null ? "" : String(json.data.draft.estimatedValue),
        })
      }
    } catch {
      toast.error(t("leadAssignmentLoadFailed"))
      setLeadAssignmentOpen(false)
    } finally {
      setLeadAssignmentLoading(false)
    }
  }

  const applyLeadAssignees = (lists: LeadAssigneeLists) => {
    setLeadAssignmentCandidates(lists.candidates ?? [])
    setLeadStandIns(lists.standIns ?? [])
    setLeadPromotable(lists.promotable ?? [])
    setLeadAssigneeId(lists.recommendedAssigneeId ?? "")
  }

  // «Make a seller» in the lead dialog: the ordinary user update (administrators only, with its own
  // guards), then the lists again — the card the person has been filling in is left as it is.
  const promoteToSeller = async (person: LeadPromotionOption) => {
    const scid = selectedConvo?.socialConversationId
    if (!scid) return
    try {
      const res = await fetch(`/api/v1/users/${person.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ role: "sales" }),
      })
      if (!res.ok) {
        const json = await readJsonSafely<{ error?: string }>(res)
        toast.error(json?.error || t("leadAssignmentPromoteFailed"))
        return
      }
      const again = await fetch(`/api/v1/inbox/conversations/${scid}/convert-to-lead`, { headers })
      const json = await readJsonSafely<ApiEnvelope<LeadAssigneeLists>>(again)
      if (!again.ok || !json?.success) throw new Error("assignment_reload_failed")
      applyLeadAssignees(json.data ?? {})
      toast.success(t("leadAssignmentPromoteDone", { name: person.name }))
    } catch {
      toast.error(t("leadAssignmentPromoteFailed"))
    }
  }

  const leadBlockers = leadDraft
    ? leadConversionBlockers({
        contactName: leadDraft.contactName,
        phone: leadDraft.phone,
        assigneeId: leadAssigneeId,
        offered: (leadAssignmentCandidates.length > 0 ? leadAssignmentCandidates : leadStandIns).length,
      })
    : []
  const leadBlockerText = useLeadBlockerText()(leadBlockers)

  const convertConversationToLead = async () => {
    const convo = selectedConvo
    const scid = convo?.socialConversationId
    if (!convo || !scid || !leadAssigneeId || !leadDraft || statusSaving || leadBlockers.length > 0) return
    setStatusSaving(true)
    try {
      const leadRes = await fetch(`/api/v1/inbox/conversations/${scid}/convert-to-lead`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          ...leadDraft,
          assignedTo: leadAssigneeId,
          estimatedValue: leadDraft.estimatedValue.trim()
            ? Number(leadDraft.estimatedValue)
            : null,
        }),
      })
      const json = await readJsonSafely<{ error?: string; code?: string; data?: { contactState?: string } }>(leadRes)
      if (!leadRes.ok) {
        if (json?.code === "profile_url_source_mismatch") {
          toast.error(t("leadProfileSourceMismatch"))
          return
        }
        toast.error(json?.error || t("convertToLeadFailed"))
        return
      }
      // The person is in «Контакты» too (lib/inbox/lead-contact): say whether this made the card,
      // found one, or could not make it.
      const contactState = json?.data?.contactState
      toast.success(t("convertedToLead"), contactState === "created"
        ? { description: t("leadContactCreated") }
        : contactState === "existing" || contactState === "linked"
          ? { description: t("leadContactExisting") }
          : undefined)
      if (contactState === "limit") toast.warning(t("leadContactLimit"))
      setLeadAssignmentOpen(false)
      await fetchInbox()
      setSelected(null)
    } catch {
      toast.error(t("convertToLeadFailed"))
    } finally {
      setStatusSaving(false)
    }
  }

  // Phase 2b — snooze (untilMs in the future) or unsnooze (null) a conversation.
  const setConvSnooze = async (untilMs: number | null) => {
    const scid = selectedConvo?.socialConversationId
    if (!scid) return
    setStatusSaving(true)
    try {
      const ok = await patchThreadConversations({ snoozedUntil: untilMs === null ? null : new Date(untilMs).toISOString() })
      if (!ok) {
        console.error("inbox: snooze save failed")
      } else {
        await fetchInbox()
        setSelected(null)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setStatusSaving(false)
    }
  }

  // Phase 2c — assign (userId) or unassign (null) a conversation. Deselect after,
  // since the thread may leave the current Me/Unassigned/Others view.
  const setConvAssign = async (userId: string | null) => {
    const scid = selectedConvo?.socialConversationId
    if (!scid) return
    setShowAssign(false)
    setStatusSaving(true)
    try {
      const ok = await patchThreadConversations({ assignedTo: userId })
      if (!ok) {
        console.error("inbox: assign save failed")
      } else {
        await fetchInbox()
        setSelected(null)
      }
    } catch (err) {
      console.error(err)
    } finally {
      setStatusSaving(false)
    }
  }

  // Collaborators (model B) — add/remove an internal participant on the open conversation. Refetch
  // after so the header avatars + the "Со мной" view update (fetchInbox returns participant userIds).
  const addParticipant = async (userId: string) => {
    if (!selectedConvo) return
    const scid = selectedConvo.socialConversationId
    setShowParticipants(false)
    // Non-social thread (no SocialConversation yet) → send id="new" + the thread identity so the API
    // ensure-creates one and links THIS thread's messages before attaching. ([P3])
    const body: Record<string, unknown> = { userId }
    if (!scid) {
      body.channel = selectedConvo.lastChannel
      body.contactName = selectedConvo.contactName
      body.messageIds = selectedConvo.messages.map((m) => m.id)
      if (selectedConvo.webChatSessionId) {
        // Web-chat: key the ensured conversation by the session (w:<id>) to MATCH the inbox GET —
        // sending contactId would key by c:<id> and create a DUPLICATE row for the same session.
        body.webChatSessionId = selectedConvo.webChatSessionId
      } else {
        body.contactId = selectedConvo.contactId
        body.contactEmail = selectedConvo.contactEmail
        body.contactPhone = selectedConvo.contactPhone
      }
    }
    try {
      const res = await fetch(`/api/v1/inbox/conversations/${scid || "new"}/participants`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      })
      if (res.ok) await fetchInbox()
      else console.error("inbox: add participant failed", res.status)
    } catch (err) {
      console.error(err)
    }
  }
  const removeParticipant = async (userId: string) => {
    const scid = selectedConvo?.socialConversationId
    if (!scid) return
    try {
      const res = await fetch(`/api/v1/inbox/conversations/${scid}/participants/${userId}`, {
        method: "DELETE",
        headers: { ...headers },
      })
      if (res.ok) await fetchInbox()
      else console.error("inbox: remove participant failed", res.status)
    } catch (err) {
      console.error(err)
    }
  }

  const markConversationRead = (c: InboxConversation) => {
    // Clear the sidebar Inbox badge for THIS conversation — mark its inbox_message notifications read.
    // The badge counts unread NOTIFICATIONS, which marking messages read never touched (the bug). Runs
    // even when message-unread is 0, since a note/@-mention notification can be unread on an all-read thread.
    for (const conversationId of threadConversationIds(c)) {
      fetch("/api/v1/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ entityType: "inbox_message", entityId: conversationId }),
      }).then(() => { try { window.dispatchEvent(new Event("inbox-notifs-read")) } catch {} }).catch(() => {})
    }
    if (!c.unreadCount) return
    const ids = c.messages.filter((m) => m.direction === "inbound" && m.status !== "read").map((m) => m.id)
    // Optimistically clear the badge now; persist the inbound messages as read in the background.
    setConversations((prev) => prev.map((x) => (convoKey(x) === convoKey(c) ? { ...x, unreadCount: 0 } : x)))
    if (ids.length === 0) return
    // Reuse the existing PATCH /api/v1/inbox mark-read (the same endpoint the legacy inbox uses) —
    // don't add a second route for a solved job.
    fetch("/api/v1/inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ messageIds: ids }),
    }).then(() => { try { window.dispatchEvent(new Event("inbox-notifs-read")) } catch {} }).catch(() => {})
  }

  /** One way in, from the list and from the address: what was being written to the previous customer stays with him. */
  const openThread = (c: InboxConversation) => {
    setImportChannelId(null)
    setSelected(convoKey(c))
    setReplyChannel(c.lastChannel || "email")
    setSendError(null)
    setSendDeliveryUnknown(false)
    clearAttachments()
    setPhotoRefused(false)
    setReplyText("")
    setQuoting(null)
    setMentionedUserIds([])
    setMentionQuery(null)
    setShowAddConvLabel(false)
    setShowAddContactTag(false)
    markConversationRead(c)
  }
  // A thread the list does not show stays closed: a search, a folder or «Bağlı» must not swallow a notification.
  const clearListFilters = () => {
    setSearch("")
    setChannelFilter("all")
    setAccountFilter(null)
    setAssigneeChoice(null)
    setView("all")
    setFolderFilter(null)
    setLifecycleFilter("all")
    setCustomerStageFilter("all")
    setConversationTagFilter("all")
    setUnrepliedOnly(false)
  }
  showWholeList.current = () => {
    clearListFilters()
    void fetchInbox()
  }
  openFromAddress.current = (c) => {
    if (!filtered.some((row) => convoKey(row) === convoKey(c))) {
      clearListFilters()
      setStatusTab(convStatusTab(c, Date.now()))
    }
    openThread(c)
  }

  const handleAttach = async (files: File[]) => {
    if (files.length === 0) return
    setSendError(null)
    if (filesBarred) { setPhotoRefused(true); return }
    const room = MAX_ATTACHMENTS - attachments.length
    if (room <= 0) { setSendError(t("attachLimit", { max: MAX_ATTACHMENTS })); return }
    setUploadingCount((n) => n + 1)
    try {
      for (const chosen of files.slice(0, room)) {
        const file = await lightPicture(chosen)
        // What the channel would refuse after the send is said before the upload.
        const kind = materialTypeOf(file.name)
        const said = kind && ATTACH_CHANNELS.has(replyChannel) ? materialWords.verdict({ kind: kind.kind, mimeType: kind.mime, sizeBytes: file.size }, replyChannel) : null
        if (said && !said.goes) {
          setSendError(`${file.name} — ${said.text}`)
          return
        }
        // In parts of 8 MB: whole, a file over ten never reached the route (lib/upload-parts).
        const sent = await sendInParts<{ url: string; name: string; type: string }>("/api/v1/inbox/upload/parts", file, file.name)
        if (!sent.ok || !sent.data?.url) {
          setSendError((!sent.ok && sent.message) || t("uploadFailed"))
          return
        }
        const added: ComposerAttachment = { url: sent.data.url, name: sent.data.name, type: sent.data.type, preview: previewOf(file) }
        setAttachments((prev) => {
          if (prev.length < MAX_ATTACHMENTS) return [...prev, added]
          releasePreview(added)
          return prev
        })
      }
      if (files.length > room) setSendError(t("attachLimit", { max: MAX_ATTACHMENTS }))
    } catch {
      setSendError(t("uploadFailed"))
    } finally {
      setUploadingCount((n) => Math.max(0, n - 1))
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  const handleSend = async (confirmedPublic = false) => {
    if (sendDeliveryUnknown || (!replyText.trim() && attachments.length === 0) || !selectedConvo || composerTab !== "reply") return
    // A file where an answer to a comment takes none: the line says why; nothing goes until it is removed.
    if (filesBarred && attachments.length > 0) {
      setPhotoRefused(true)
      return
    }
    // Direct is closed for this comment and the operator has not chosen «under the post»: nothing goes until
    // they say so — the composer asks, and «Postun altına göndər» sends it (confirmedPublic).
    if (replyComment && !commentReplyMode && !confirmedPublic) {
      setAskPublicReply(true)
      return
    }
    setAskPublicReply(false)
    const commentSendMode: "direct" | "public" | null = confirmedPublic ? "public" : commentReplyMode
    const convo = selectedConvo
    if (replyChannel === "whatsapp" && convo.whatsappReplyBlocked) {
      setSendError(t("whatsappChannelMismatch"))
      return
    }
    let tgChatId = convo.telegramChatId
    if (!tgChatId && replyChannel === "telegram") {
      for (const m of convo.messages) {
        const meta = (m as { metadata?: { chatId?: string } }).metadata
        if (meta?.chatId) { tgChatId = meta.chatId; break }
      }
    }
    let waPhone = ""
    if (replyChannel === "whatsapp") {
      for (const m of convo.messages) {
        const meta = (m as { metadata?: { waPhone?: string } }).metadata
        if (meta?.waPhone) { waPhone = meta.waPhone; break }
      }
    }
    // TikTok-via-Chatwoot: the reply target is the Chatwoot conversation id, carried
    // on inbound messages' metadata (set by the chatwoot webhook).
    let cwConvId = nativeTikTokReplyTarget(convo.messages) || ""
    if (replyChannel === "tiktok" && !cwConvId) {
      for (const m of convo.messages) {
        const meta = (m as { metadata?: { chatwootConversationId?: string } }).metadata
        if (meta?.chatwootConversationId) { cwConvId = meta.chatwootConversationId; break }
      }
    }
    const to =
      replyChannel === "email" ? (convo.contactEmail || convo.contactName)
      : replyChannel === "sms" ? (convo.contactPhone || convo.contactName)
      : replyChannel === "telegram" ? (tgChatId || convo.contactName)
      : replyChannel === "whatsapp" ? (waPhone || convo.contactPhone || convo.contactName)
      : replyChannel === "tiktok" ? cwConvId
      : replyChannel === "web-chat" ? (convo.webChatSessionId || "")
      : convo.contactName

    // One message per file, as Instagram and WhatsApp send them; the text rides with the last file, so it
    // reads after the photos. A refusal stops there: what went is off the composer, the rest stays.
    const outgoing: (ComposerAttachment | null)[] = attachments.length > 0 ? attachments : [null]
    const deliver = async (file: ComposerAttachment | null, body: string): Promise<boolean> => {
      const deliveryPayload = JSON.stringify({
        conversationId: replyConversationId,
        channel: replyChannel,
        to,
        body,
        attachmentUrl: file?.url ?? null,
        materialId: file?.materialId ?? null,
        replyToMessageId: quoting?.id ?? null,
      })
      const deliveryIdempotencyKey = sendOperationRef.current?.payload === deliveryPayload
        ? sendOperationRef.current.key
        : crypto.randomUUID()
      sendOperationRef.current = { key: deliveryIdempotencyKey, payload: deliveryPayload }
      const res = await fetch("/api/v1/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          to,
          body,
          contactId: convo.contactId,
          conversationId: replyConversationId,
          channel: replyChannel,
          ...(file?.materialId ? { materialId: file.materialId } : { attachmentUrl: file?.url }),
          deliveryIdempotencyKey,
          ...(replyComment && commentSendMode ? { commentReply: { messageId: replyComment.messageId, mode: commentSendMode } } : {}),
          ...(quoting ? { replyToMessageId: quoting.id, ...(quoting.correction ? { correction: true } : {}) } : {}),
        }),
      })
      const json = await res.json().catch(() => ({} as { success?: boolean; error?: string; hint?: string; deliveryUnknown?: boolean; attemptId?: string }))
      if (!res.ok || json.success === false) {
        // Don't silently clear — surface WHY nothing sent. WhatsApp's 24h-window rule
        // returns "outside_window_no_template"; tokens/config errors come through too.
        const code = json.error || `HTTP ${res.status}`
        const metaWindow = code === META_OUTSIDE_WINDOW ? metaWindowNotice(convo.messages, replyChannel) : null
        setSendWindowRefused(code === "outside_window_no_template" || code === META_OUTSIDE_WINDOW)
        setSendError(code === "whatsapp_reply_channel_mismatch" ? t("whatsappChannelMismatch")
          // Refused a file in an answer to a comment: in Direct it is the one private reply, not the post.
          : code === INSTAGRAM_COMMENT_TEXT_ONLY ? (commentSendMode === "direct" ? t("commentPhotoPrivate") : t("commentTextOnly"))
          : code === "outside_window_no_template" ? t("sendWindowClosed")
          : metaWindow ? t(metaWindow.key, metaWindow.values) : t("sendFailed", { error: code }))
        if (json.deliveryUnknown === false && nativeTikTokReplyTarget(convo.messages)) {
          sendOperationRef.current = null
        }
        if (json.deliveryUnknown === true) {
          setSendDeliveryUnknown(true)
          setSendUnknownAttemptId(typeof json.attemptId === "string" ? json.attemptId : null)
        }
        return false
      }
      sendOperationRef.current = null
      setSendUnknownAttemptId(null)
      setSendWindowRefused(false)
      return true
    }

    setSending(true)
    setSendError(null)
    setSendDeliveryUnknown(false)
    let delivered = 0
    try {
      for (let i = 0; i < outgoing.length; i++) {
        const ok = await deliver(outgoing[i], i === outgoing.length - 1 ? replyText : "")
        if (!ok) break
        delivered += 1
      }
    } catch (err) {
      setSendError(t("sendFailed", { error: (err as Error)?.message || "network error" }))
    }
    try {
      if (delivered === outgoing.length) {
        setReplyText("")
        setQuoting(null)
        clearAttachments()
        await fetchInbox()
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: "smooth" }), 100)
      } else if (delivered > 0) {
        const sent = new Set(outgoing.slice(0, delivered).flatMap((file) => (file ? [file.url] : [])))
        keepDeliveryStateRef.current = true
        setAttachments((prev) => {
          prev.filter((a) => sent.has(a.url)).forEach(releasePreview)
          return prev.filter((a) => !sent.has(a.url))
        })
        await fetchInbox()
      }
    } catch {
      // The list reloads on its own; what was sent is already off the composer.
    } finally {
      setSending(false)
    }
  }

  const reconcileChatwootDelivery = async (outcome: "delivered" | "not_delivered") => {
    const conversationId = selectedConvo?.socialConversationId
    if (!conversationId || !sendUnknownAttemptId || sending) return
    const provider = nativeTikTokReplyTarget(selectedConvo?.messages ?? []) ? "TikTok" : "Chatwoot"
    const prompt = locale === "ru"
      ? `Подтвердите: вы открыли диалог в ${provider} и проверили, что сообщение ${outcome === "delivered" ? "отправлено" : "НЕ отправлено"}.`
      : locale === "az"
        ? `Təsdiqləyin: ${provider} dialoqunu açıb mesajın ${outcome === "delivered" ? "göndərildiyini" : "göndərilmədiyini"} yoxladınız.`
        : `Confirm that you opened the ${provider} conversation and verified the message was ${outcome === "delivered" ? "delivered" : "NOT delivered"}.`
    if (!window.confirm(prompt)) return

    setSending(true)
    try {
      const res = await fetch(`/api/v1/inbox/conversations/${conversationId}/delivery-reconciliation`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          attemptId: sendUnknownAttemptId,
          outcome,
          confirmation: provider === "TikTok" ? "verified_in_tiktok" : "verified_in_chatwoot",
        }),
      })
      const json = await res.json().catch(() => ({} as { error?: string }))
      if (!res.ok) {
        setSendError(t("sendFailed", { error: json.error || `HTTP ${res.status}` }))
        return
      }
      sendOperationRef.current = null
      setSendDeliveryUnknown(false)
      setSendUnknownAttemptId(null)
      setSendError(null)
      if (outcome === "delivered") {
        setReplyText("")
        clearAttachments()
      }
      await fetchInbox()
    } catch (err) {
      setSendError(t("sendFailed", { error: (err as Error)?.message || "network error" }))
    } finally {
      setSending(false)
    }
  }

  const formatListTime = (date: string) => {
    const d = new Date(date)
    const now = new Date()
    const diff = now.getTime() - d.getTime()
    if (diff < 86400000 && d.getDate() === now.getDate()) {
      return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    }
    if (diff < 604800000) return formatDate(d, locale, { weekday: "short" })
    return formatDate(d, locale, { day: "numeric", month: "short" })
  }

  // The people the «Ответственный» filter lists, and how each is written: a switched-off account by
  // its name with a note, a deleted one — in words, because its row holds a placeholder, not a name.
  const assigneeOptions = inboxAssigneeOptions(agents, assigneeHolders)
  const assigneeOptionLabel = (option: InboxAssigneeOption): string =>
    option.state === "removed"
      ? t("assigneeFilterRemoved")
      : option.state === "inactive"
        ? t("assigneeFilterInactive", { name: option.name || option.id })
        : option.name || option.id
  const chooseAssignee = (id: string) => {
    const option = assigneeOptions.find((x) => x.id === id)
    setAssigneeChoice(option ? { id, label: assigneeOptionLabel(option) } : null)
    setAssigneeMore(false)
    setTransferOpen(false)
    setSelected(null)
    // «Mine», «unassigned» and «other agents» each exclude most people outright: a person picked
    // from inside one of them would open onto an empty list.
    if (option && (view === "me" || view === "unassigned" || view === "others")) setView("all")
  }
  // How many open conversations the chosen person holds — every one of them, not only the list's;
  // and who can take them all at once.
  const assigneeOpenCount = assigneeHolders.find((holder) => holder.id === assigneeId)?.open ?? 0
  const transferTargets = inboxTransferTargets(agents, assigneeId)
  const openTransfer = () => {
    setTransferError(null)
    setTransferOpen(true)
    // The count the dialog names is read again: the list may have been open for an hour.
    loadAssigneeHolders()
  }

  const activeFilterCount = [
    assigneeId !== null,
    lifecycleFilter !== "all",
    customerStageFilter !== "all",
    conversationTagFilter !== "all",
    unrepliedOnly,
    sortOrder !== "newest",
  ].filter(Boolean).length
  const n3FiltersActive = activeFilterCount > 0

  if (loading) {
    return (
      <div className="flex h-[calc(100vh-8rem)] gap-px rounded-xl border bg-border overflow-hidden">
        <div className="w-56 bg-card animate-pulse" />
        <div className="w-80 bg-card animate-pulse" />
        <div className="flex-1 bg-card animate-pulse" />
      </div>
    )
  }

  return (
    <div
      ref={setInboxRootEl}
      data-testid="inbox-root"
      data-list-beside-thread={listBesideThread ? "true" : "false"}
      className="relative flex h-[calc(100vh-7rem)] gap-px rounded-xl border border-border/60 bg-border/60 overflow-hidden text-sm"
    >
      {/* ─────────── ZONE 1 · Folders rail ───────────
          On a phone it folds behind «Qovluqlar» and opens over the list
          (inbox-columns.ts): the same rail, nothing in it moves. */}
      {railDrawerOpen && (
        <div
          aria-hidden="true"
          data-testid="inbox-rail-backdrop"
          onClick={() => setRailOpen(false)}
          className="absolute inset-0 z-30 bg-black/30"
        />
      )}
      <aside
        ref={railRef}
        id="inbox-folder-rail"
        data-testid="inbox-folder-rail"
        aria-label={railFolded ? t("railOpenHint") : undefined}
        tabIndex={railFolded ? -1 : undefined}
        className={cn(
          "w-56 shrink-0 bg-card flex flex-col outline-none",
          railFolded && (railDrawerOpen
            ? "absolute inset-y-0 left-0 z-40 max-w-[calc(100%-3rem)] border-r border-border/60 shadow-2xl"
            : "hidden"),
        )}
      >
        <div className="flex items-center justify-between gap-1 px-4 h-14 shrink-0">
          <span className="min-w-0 truncate text-base font-semibold tracking-tight">{t("inbox")}</span>
          <div className="flex shrink-0 items-center gap-1">
            <HelpButton slug="inbox" />
            {railFolded && (
              <Hint text={t("railCloseHint")} side="bottom" align="end">
                <button
                  type="button"
                  onClick={() => setRailOpen(false)}
                  data-testid="inbox-rail-close"
                  className="inline-flex min-h-9 items-center gap-1 rounded-md border border-border/70 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t("railClose")}</span>
                </button>
              </Hint>
            )}
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {VIEWS.map((v) => {
            const active = view === v.key
            const count = viewCounts[v.key]
            // «Şərhlər» leads somewhere only where Instagram comments arrive.
            if (v.key === "comments" && !active && !scopedConversations.some((c) => c.hasComment)) return null
            return (
              <button
                key={v.key}
                data-view={v.key}
                disabled={v.later}
                onClick={() => { if (!v.later) { setView(v.key); setSelected(null); setRailOpen(false); if (v.key === "all") { setChannelFilter("all"); setAccountFilter(null) } } }}
                title={v.later ? t("comingLater") : undefined}
                className={cn(
                  "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                  active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  v.later && "opacity-40 cursor-not-allowed",
                )}
              >
                <v.icon className="h-4 w-4 shrink-0" />
                <span className="flex-1 text-left truncate">{t(`view_${v.key}`)}</span>
                {count !== undefined && !v.later && count > 0 && <span className="text-[11px] tabular-nums text-muted-foreground/70">{count}</span>}
                {v.later && <span className="text-[9px] uppercase tracking-wide rounded bg-muted px-1 py-0.5">soon</span>}
              </button>
            )
          })}

          <div className="px-2.5 pt-5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">{t("channels")}</div>
          {RAIL_CHANNEL_ORDER.map((ch) => {
            const active = channelFilter === ch
            const count = channelCounts[ch] || 0
            const accounts = accountsByChannel[ch] ?? []
            return (
              <div key={ch}>
                <button
                  onClick={() => {
                    // The platform line is «all its numbers»: from one of them it widens, from itself it clears.
                    setChannelFilter(active && !accountFilter ? "all" : ch)
                    setAccountFilter(null)
                    setSelected(null)
                    setRailOpen(false)
                  }}
                  className={cn(
                    "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                    active && !accountFilter ? "bg-muted text-foreground font-medium" : active ? "text-foreground font-medium hover:bg-muted/60" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                  )}
                >
                  <ChannelLogo channel={ch} className="h-[18px] w-[18px]" />
                  <span className="flex-1 text-left truncate">{channelName(ch)}</span>
                  {count > 0 && <span className="text-[11px] tabular-nums text-muted-foreground/70">{count}</span>}
                </button>
                <InboxChannelAccounts
                  channel={ch}
                  accounts={accounts}
                  counts={accountCounts}
                  activeId={accountFilter}
                  fallbackLabel={channelName(ch)}
                  onSelect={(accountId) => { setChannelFilter(ch); setAccountFilter(accountId); setSelected(null); setRailOpen(false) }}
                />
              </div>
            )
          })}

          {/* «Etiketlər» — the conversation labels in use, each with its count; a press filters the list
              by it (the same filter as in the list's filter popover), a second press clears it. */}
          {railLabels.length > 0 && (
            <div data-testid="inbox-rail-labels">
              <div className="px-2.5 pt-5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">{t("railLabels")}</div>
              {railLabels.map(({ tag, count }) => {
                const active = conversationTagFilter === tag
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => { setConversationTagFilter(active ? "all" : tag); setSelected(null); setRailOpen(false) }}
                    className={cn(
                      "w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                      active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <span className={cn("ml-1 h-2 w-2 shrink-0 rounded-full", TAG_DOT_CLASS[tagTone(tag)])} aria-hidden="true" />
                    <span className="flex-1 text-left truncate">{tag}</span>
                    <span className="text-[11px] tabular-nums text-muted-foreground/70">{count}</span>
                  </button>
                )
              })}
            </div>
          )}

          <div className="px-2.5 pt-5 pb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
            <span>{t("folders")}</span>
            <button
              type="button"
              onClick={() => setShowNewFolder((v) => !v)}
              aria-label={t("newFolderName")}
              title={t("newFolder")}
              className="rounded p-0.5 hover:bg-muted hover:text-foreground transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          {folders.map((f) => {
            const active = folderFilter === f.id
            return (
              <div
                key={f.id}
                className={cn(
                  "group w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                  active ? "bg-muted text-foreground font-medium" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {f.name !== "Gözləmədə" && <button
                  type="button"
                  onClick={() => { setFolderFilter(active ? null : f.id); setSelected(null); setRailOpen(false) }}
                  className="flex items-center gap-2.5 flex-1 min-w-0 text-left"
                >
                  <Folder className="h-4 w-4 shrink-0" style={f.color ? { color: f.color } : undefined} />
                  <span className="flex-1 truncate">{f.name}</span>
                </button>}
                <button
                  type="button"
                  onClick={() => deleteFolder(f.id)}
                  aria-label={`Delete folder ${f.name}`}
                  className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-500 transition-opacity shrink-0"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
          {showNewFolder && (
            <div className="flex items-center gap-1 px-2.5 py-1.5">
              <Input
                autoFocus
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                maxLength={60}
                onKeyDown={(e) => {
                  if (e.key === "Enter") createFolder()
                  if (e.key === "Escape") { setShowNewFolder(false); setNewFolderName("") }
                }}
                placeholder={t("newFolder")}
                aria-label={t("newFolderName")}
                className="h-7 text-xs"
              />
              {folderSaving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
            </div>
          )}
        </nav>
        <InboxTodayCard headers={headers} />
      </aside>

      {/* ─────────── ZONE 2 · Conversation list ───────────
          Where the inbox is too narrow for three columns, an open conversation
          takes the list's place (inbox-columns.ts). On a phone the list takes
          the whole inbox, and «Qovluqlar» at its top opens the folded rail. */}
      <section
        data-testid="inbox-conversation-list"
        className={cn(
          railFolded ? "min-w-0 flex-1" : "w-80 shrink-0",
          "bg-card flex flex-col",
          (selectedConvo || importChannelId) && !listBesideThread && "hidden",
        )}
      >
        {railFolded && (
          <div className="flex h-12 items-center gap-2 px-3 shrink-0">
            <Hint text={t("railOpenHint")} side="bottom" align="start">
              <button
                ref={railToggleRef}
                type="button"
                onClick={() => setRailOpen(true)}
                aria-expanded={railDrawerOpen}
                aria-controls="inbox-folder-rail"
                data-testid="inbox-rail-toggle"
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-border/70 px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <Menu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("railOpen")}</span>
              </button>
            </Hint>
            <span data-testid="inbox-rail-place" className="min-w-0 truncate text-sm font-semibold tracking-tight">{railPlace}</span>
          </div>
        )}
        <div className="h-14 flex items-center gap-1.5 px-3 shrink-0">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder={t("searchConversations")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 h-9 text-sm border-transparent bg-muted/50 shadow-none focus-visible:bg-background"
            />
          </div>
          {/* All secondary filters live in ONE popover — the list header stays calm (Whelp-style). */}
          <Popover onOpenChange={(open) => { if (open) loadAssigneeHolders() }}>
            <PopoverTrigger asChild>
              <button
                type="button"
                title={n3Text.filters}
                aria-label={n3Text.filters}
                className={cn(
                  "relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                  n3FiltersActive && "text-foreground",
                )}
              >
                <SlidersHorizontal className="h-4 w-4" />
                {activeFilterCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold text-primary-foreground tabular-nums">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="w-64 p-3">
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">{t("assigneeFilter")}</label>
                  <select
                    value={assigneeId ?? ""}
                    onChange={(e) => chooseAssignee(e.target.value)}
                    aria-label={t("assigneeFilter")}
                    data-testid="inbox-assignee-filter"
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="">{t("assigneeFilterAll")}</option>
                    {assigneeOptions.map((option) => (
                      <option key={option.id} value={option.id}>{assigneeOptionLabel(option)}</option>
                    ))}
                    {assigneeChoice && !assigneeOptions.some((option) => option.id === assigneeChoice.id) && (
                      <option value={assigneeChoice.id}>{assigneeChoice.label}</option>
                    )}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">{n3Text.lifecycle}</label>
                  <select
                    value={lifecycleFilter}
                    onChange={(e) => { setLifecycleFilter(e.target.value); setSelected(null) }}
                    aria-label={n3Text.lifecycle}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="all">{n3Text.allLifecycle}</option>
                    {lifecycleOptions.map((stage) => (
                      <option key={stage} value={stage}>{formatLifecycleStage(stage, locale)}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">{customerStageText.title}</label>
                  <select
                    value={customerStageFilter}
                    onChange={(e) => { setCustomerStageFilter(e.target.value); setSelected(null) }}
                    aria-label={customerStageText.title}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="all">{customerStageText.all}</option>
                    <option value="unclassified">{customerStageText.unclassified}</option>
                    {CUSTOMER_STAGE_ORDER.map((stage) => (
                      <option key={stage} value={stage}>{formatCustomerStage(stage, locale)}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">{n3Text.conversationLabels}</label>
                  <select
                    value={conversationTagFilter}
                    onChange={(e) => { setConversationTagFilter(e.target.value); setSelected(null) }}
                    aria-label={n3Text.conversationLabels}
                    className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="all">{n3Text.allLabels}</option>
                    {conversationTagOptions.map((tag) => (
                      <option key={tag} value={tag}>{tag}</option>
                    ))}
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs">{n3Text.unreplied}</span>
                  <Switch
                    checked={unrepliedOnly}
                    onCheckedChange={(v) => { setUnrepliedOnly(v); setSelected(null) }}
                    aria-label={n3Text.unreplied}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-muted-foreground">{n3Text.sort}</label>
                  <div className="flex rounded-md bg-muted/50 p-0.5" aria-label={n3Text.sort}>
                    {(["newest", "oldest"] as const).map((order) => (
                      <button
                        key={order}
                        type="button"
                        onClick={() => setSortOrder(order)}
                        className={cn(
                          "h-7 flex-1 rounded px-2 text-xs font-medium transition-colors",
                          sortOrder === order ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                        aria-pressed={sortOrder === order}
                      >
                        {order === "newest" ? n3Text.sortNewestShort : n3Text.sortOldestShort}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between border-t pt-2.5">
                  <span className="text-[11px] text-muted-foreground">
                    {n3Text.showingConversations
                      .replace("{shown}", String(filtered.length))
                      .replace("{total}", String(statusCounts[statusTab] ?? filtered.length))}
                  </span>
                  {n3FiltersActive && (
                    <button
                      type="button"
                      onClick={() => {
                        chooseAssignee("")
                        setLifecycleFilter("all")
                        setCustomerStageFilter("all")
                        setConversationTagFilter("all")
                        setUnrepliedOnly(false)
                        setSortOrder("newest")
                        setSelected(null)
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {n3Text.clearFilters}
                    </button>
                  )}
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>

        {/* Status tabs — quiet segments, not filled pills. A tab that does not fit
            beside the others (a 360 px phone, Russian) moves to the next line
            whole, never breaking «Təxirə salınmış» or its count; the live dot
            stays at the end of the first line. On a phone the tabs pad 8 px a
            side instead of 10, so the three Azerbaijani tabs keep one line at 360. */}
        <div className="flex items-start gap-1 px-3 pb-2 border-b border-border/60 shrink-0">
          <div className="flex min-w-0 flex-wrap items-center gap-0.5 gap-y-1">
            {(["opened", "snoozed", "closed"] as StatusTab[]).map((s) => (
              <button
                key={s}
                data-status-tab={s}
                onClick={() => { setStatusTab(s); setSelected(null) }}
                className={cn(
                  "whitespace-nowrap py-1 rounded-md text-xs font-medium transition-colors",
                  railFolded ? "px-2" : "px-2.5",
                  statusTab === s ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`tab_${s}`)}
                <span className="ml-1 tabular-nums text-[10px] opacity-60">{statusCounts[s]}</span>
              </button>
            ))}
          </div>
          {/* Phase 6 — realtime status. The dot says it in a word too («canlı»): the owner does not
              read icons; the hint explains live SSE vs the 15 s poll fallback. */}
          <Hint text={streamLive ? t("liveTooltip") : t("pollingTooltip")} side="bottom" align="end">
            <span
              data-testid="inbox-live-status"
              className={cn(
                "ml-auto flex h-6 shrink-0 items-center gap-1 px-1 text-[11px] font-medium",
                streamLive ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
              )}
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", streamLive ? "bg-emerald-500" : "bg-muted-foreground/40")} />
              {streamLive ? t("liveWord") : t("pollingWord")}
            </span>
          </Hint>
        </div>

        {/* Whose conversations the list holds while «Ответственный» is set — the filter itself sits in
            a popover, and a narrowed list must say so. Under it, the two ways on to handing them over:
            all of them at once to one person, or the visible ones ticked for the card below — to give
            a part to one colleague and a part to another. */}
        {assigneeChoice && (
          <div
            data-testid="inbox-assignee-strip"
            className="mx-3 mt-2 space-y-1.5 rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 font-medium">{t("assigneeFilterActive", { name: assigneeChoice.label })}</span>
              <button
                type="button"
                onClick={() => chooseAssignee("")}
                className="shrink-0 font-medium text-primary hover:underline"
              >
                {t("assigneeFilterClear")}
              </button>
            </div>
            {assigneeMore && <p className="text-muted-foreground">{t("assigneeFilterMore")}</p>}
            {bulkSelected.size === 0 && (
              <div className="flex flex-wrap gap-1.5 empty:hidden">
                {assigneeOpenCount > 0 && transferTargets.length > 0 && (
                  <Hint text={t("assigneeTransferHint")} side="bottom" align="start">
                    {/* The shared Button: the screen's one filled action takes the CRM's own action
                        colour (crm-workspace.css), which a native button with `bg-primary` does not. */}
                    <Button
                      type="button"
                      size="sm"
                      onClick={openTransfer}
                      data-testid="inbox-assignee-transfer-all"
                      className="h-7 px-2.5"
                    >
                      {t("assigneeTransferAll", { count: assigneeOpenCount })}
                    </Button>
                  </Hint>
                )}
                {allVisibleSelectable.length > 0 && (
                  <Hint text={t("assigneeFilterSelectHint")} side="bottom" align="start">
                    <button
                      type="button"
                      onClick={selectAllVisible}
                      data-testid="inbox-assignee-select-all"
                      className="inline-flex min-h-7 items-center rounded-md border border-border/70 bg-background px-2 font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t("bulkSelectAllVisible", { count: Math.min(allVisibleSelectable.length, BULK_LIMIT) })}
                    </button>
                  </Hint>
                )}
              </div>
            )}
          </div>
        )}
        {/* Select-all appears once a selection exists (rows are the entry point via the
            avatar hover checkbox) — the always-on row was visual noise. */}
        {bulkSelected.size > 0 && allVisibleSelectable.length > 0 && (
          <div className="flex items-center gap-2 border-b border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="rounded"
                checked={allVisibleSelectable.slice(0, BULK_LIMIT).every((c) => bulkSelected.has(convoKey(c)))}
                onChange={selectAllVisible}
              />
              {t("bulkSelectAllVisible", { count: Math.min(allVisibleSelectable.length, BULK_LIMIT) })}
            </label>
          </div>
        )}
        {bulkNotice && (
          <div
            role="status"
            className={cn(
              "mx-3 mt-2 flex items-start justify-between gap-2 rounded-md border px-3 py-2 text-xs",
              bulkNotice.tone === "success" && "border-green-200 bg-green-50 text-green-800 dark:border-green-900/50 dark:bg-green-900/15 dark:text-green-200",
              bulkNotice.tone === "warning" && "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-100",
              bulkNotice.tone === "error" && "border-red-200 bg-red-50 text-red-800 dark:border-red-900/50 dark:bg-red-900/15 dark:text-red-200",
            )}
          >
            <span>{bulkNotice.text}</span>
            <button type="button" className="shrink-0 opacity-60 hover:opacity-100" aria-label={n3Text.clearFilters} onClick={() => setBulkNotice(null)}>
              ×
            </button>
          </div>
        )}
        <InboxBulkBar
          selectedCount={bulkSelected.size}
          busy={bulkBusy}
          agents={agents}
          folders={folders}
          onClearSelection={clearBulk}
          onOpenClose={openBulkClose}
          onAssign={(userId) => runBulk("assign", { assignedTo: userId })}
          onFolder={(folderId) => runBulk("folder", { folderId })}
          onTags={(tags) => runBulk("tags", { tags })}
        />
        <BulkCloseDialog
          open={bulkCloseOpen}
          selectedCount={bulkSelected.size}
          busy={bulkBusy}
          allowNoResult={pendingFolderActive}
          onOpenChange={handleBulkCloseOpenChange}
          onConfirm={confirmBulkClose}
        />
        <AssigneeTransferDialog
          open={transferOpen && assigneeChoice !== null}
          fromLabel={assigneeChoice?.label ?? ""}
          count={assigneeOpenCount}
          targets={transferTargets}
          busy={transferBusy}
          error={transferError}
          onOpenChange={setTransferOpen}
          onConfirm={(toUserId) => { void transferAll(toUserId) }}
        />
        {/* A number's contacts and six months of chats coming over from the WhatsApp Business
            app (lib/whatsapp-history-import): the card opens the import screen in the thread's place. */}
        <WhatsAppImportBanner locale={locale} onOpen={(channelId) => { setImportChannelId(channelId); setSelected(null) }} />
        <div className="flex-1 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-muted-foreground text-xs">
              <InboxIcon className="h-7 w-7 mx-auto mb-2 opacity-30" />
              {n3Text.emptyConversations}
            </div>
          ) : (
            <>{filtered.slice(0, listWindow.shown).map((c) => {
              // The dense inbox's row (owner-approved mock-up, 2026-11-15): the channel's logo on the
              // avatar, several coloured labels on one line, and on the right either the unread count
              // or who answers — a colleague's initials or the AI (lib/inbox/dense-inbox).
              const rowChips = conversationRowChips(c, {
                awaiting: t("view_awaiting"),
                stage: c.customerStage
                  ? formatCustomerStage(c.customerStage, locale)
                  : c.contactLifecycleStage
                    ? formatLifecycleStage(c.contactLifecycleStage, locale)
                    : null,
                aiAnswered: t("rowAiAnswered"),
              })
              const responder = conversationResponder(c, agents)
              const key = convoKey(c)
              const isChecked = bulkSelected.has(key)
              const openConversation = () => openThread(c)
              return (
              <div
                key={key}
                role="button"
                tabIndex={0}
                onClick={openConversation}
                onKeyDown={(e) => { if (e.key === "Enter") openConversation() }}
                className={cn(
                  "group w-full text-left flex gap-3 px-3 py-3.5 border-b border-border/40 transition-colors cursor-pointer",
                  selected === key ? "bg-muted/60" : "hover:bg-muted/40",
                )}
              >
                <div className="relative h-10 w-10 shrink-0">
                  <div className={cn("h-10 w-10 rounded-full flex items-center justify-center text-xs font-semibold text-white", avatarTint(c.contactName))}>
                    {initials(c.contactName)}
                  </div>
                  {/* Where the customer wrote last, as that channel's own logo on the avatar. */}
                  {c.lastChannel && (
                    <span className="absolute -bottom-0.5 -right-0.5 z-[5] rounded-full bg-card p-px" data-testid="inbox-row-channel">
                      <ChannelLogo channel={c.lastChannel} title={channelName(c.lastChannel)} className="h-4 w-4" />
                    </span>
                  )}
                  {/* Whelp-style bulk select: the avatar turns into a check circle on hover /
                      while a selection is active. stopPropagation keeps the row from opening. */}
                  <button data-crm-color-role="toggle"
                    type="button"
                    aria-label={t("bulkSelectAria")}
                    aria-pressed={isChecked}
                    disabled={!bulkSelectable(c)}
                    title={bulkSelectable(c) ? undefined : t("bulkNotPersisted")}
                    onClick={(e) => { e.stopPropagation(); toggleBulk(c) }}
                    className={cn(
                      "absolute inset-0 z-10 flex items-center justify-center rounded-full border-2 transition-opacity",
                      isChecked
                        ? "opacity-100 border-primary bg-primary text-primary-foreground"
                        : cn(
                            "border-border bg-background/85 text-muted-foreground/60 hover:text-foreground",
                            bulkSelected.size > 0 ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                            !bulkSelectable(c) && "cursor-not-allowed text-muted-foreground/30 hover:text-muted-foreground/30",
                          ),
                    )}
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  {selected === key && <span className="absolute -left-3 top-1/2 -translate-y-1/2 h-7 w-0.5 rounded-full bg-primary" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn("truncate text-[13px]", c.unreadCount > 0 ? "font-semibold" : "font-medium")}>{c.contactName}</span>
                    <span className={cn("text-[11px] shrink-0", c.unreadCount > 0 ? "font-semibold text-primary" : "text-muted-foreground")}>{formatListTime(c.lastMessageAt)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground truncate mt-0.5" data-testid="inbox-conversation-preview">{(() => {
                    // «[media]», «[Видео]», «[template:…]» are stored words, not for a person (lib/inbox/media-placeholder).
                    const label = placeholderPreview(c.lastMessage)
                    if (label) return t(label.key, label.values)
                    const spoken = voiceTranscript(c.lastMessage)
                    if (spoken) return `${t("placeholderVoice")}: ${spoken}`
                    return c.lastIsComment ? `${t("commentChip")}: ${c.lastMessage}` : c.lastMessage
                  })()}</p>
                  <div className="mt-1.5 flex items-center gap-1.5 min-h-5">
                    {/* Which of the workspace's numbers or pages the thread reached — only where there is a choice. */}
                    {(() => {
                      const account = c.channelAccount
                      if (!account?.channelType || !accountsByChannel[account.channelType]) return null
                      const label = channelAccountShortLabel(account)
                      if (!label) return null
                      return (
                        <span
                          title={channelAccountLine(account, t("channelMetaIdPrefix")) ?? label}
                          className="min-w-0 max-w-[60%] truncate rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground"
                        >
                          {label}
                        </span>
                      )
                    })()}
                    {rowChips.chips.map((chip) => (
                      <span
                        key={chip.key}
                        data-row-chip={chip.key}
                        className={cn(
                          "inline-flex min-w-0 items-center gap-0.5 truncate rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                          chip.ai ? "shrink-0" : "max-w-[7rem]",
                          CHIP_TONE_CLASS[chip.tone],
                        )}
                      >
                        {chip.ai && <Sparkles className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />}
                        <span className="truncate">{chip.text}</span>
                      </span>
                    ))}
                    {c.hasComment && (
                      <span data-testid="conversation-comment-chip" className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-pink-50 px-1.5 py-0.5 text-[10px] font-semibold text-pink-700 dark:bg-pink-950/30 dark:text-pink-300">
                        <MessageCircle className="h-2.5 w-2.5" aria-hidden="true" />{t("commentChip")}
                      </span>
                    )}
                    {c.historyImport && (
                      <span data-testid="conversation-history-import" className="shrink-0 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">
                        {importChipLabel(locale)}
                      </span>
                    )}
                    {rowChips.more > 0 && (
                      <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        +{rowChips.more}
                      </span>
                    )}
                    {/* Collaborators visibility — icon-only when I'm a participant; tooltip carries the label. */}
                    {!!myUserId && (c.participants?.includes(myUserId) ?? false) && (
                      <span title={t("youAreParticipant")} className="inline-flex shrink-0 text-primary/70">
                        <UserPlus className="h-3 w-3" />
                      </span>
                    )}
                    {c.unreadCount > 0 ? (
                      <span className="ml-auto inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
                        {c.unreadCount}
                      </span>
                    ) : responder ? (
                      // Who answers this conversation: the colleague it is assigned to, else the AI.
                      <span
                        data-testid="inbox-row-responder"
                        data-responder={responder.kind}
                        title={responder.kind === "ai" ? t("responderAi") : t("responderAgent", { name: responder.name })}
                        aria-label={responder.kind === "ai" ? t("responderAi") : t("responderAgent", { name: responder.name })}
                        className={cn(
                          "ml-auto inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white",
                          responder.kind === "ai" ? "bg-gradient-to-br from-orange-400 to-orange-600" : avatarTint(responder.name),
                        )}
                      >
                        {responder.kind === "ai" ? <Sparkles className="h-3 w-3" aria-hidden="true" /> : initials(responder.name)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
              )
            })}
            {listWindow.more && <div key={listWindow.shown} ref={listWindow.endRef} aria-hidden="true" className="h-px" />}
            </>
          )}
        </div>
      </section>

      {/* ─────────── ZONE 3 · Message thread ───────────
          On a phone the list takes the whole inbox: no empty column beside it. */}
      <section className={cn("relative flex-1 min-w-0 bg-card flex flex-col", railFolded && !selectedConvo && !importChannelId && "hidden")}>
        {importChannelId && (
          <div className="absolute inset-0 z-20 bg-background">
            <WhatsAppImportPanel channelId={importChannelId} locale={locale} onClose={() => setImportChannelId(null)} />
          </div>
        )}
        {selectedConvo ? (
          <>
            <header
              ref={setThreadHeaderEl}
              data-testid="inbox-thread-header"
              data-layout={threadHeaderLayout}
              className="min-h-14 border-b border-border/60 flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-1 shrink-0"
            >
              {/* Never narrower than the avatar: it opens the customer card, and the
                  actions on the right used to slide over it in a narrow thread. It
                  takes the room the actions leave; should the avatar and the actions
                  ever not fit side by side, the actions go to a second line instead
                  of past the column's edge, where the inbox clips them. */}
              <div className={cn("flex flex-1 items-center gap-3", listBesideThread ? "min-w-11" : "min-w-[11rem]")}>
                {/* The list has stepped aside for the conversation: this brings it
                    back, in words (the owner does not read icons). */}
                {!listBesideThread && (
                  <Hint text={t("backToConversationsHint")} side="bottom" align="start">
                    <button
                      ref={threadBackRef}
                      type="button"
                      onClick={() => setSelected(null)}
                      data-testid="inbox-thread-back"
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border/70 px-2 py-1 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("backToConversations")}</span>
                    </button>
                  </Hint>
                )}
                {/* The avatar opens the customer card; the line under the name says so in words. */}
                <Hint
                  text={contactPanelBeside
                    ? (contactPanelVisible ? t("contactPanelHintColumn") : t("contactPanelHintColumnHidden"))
                    : (contactPanelVisible ? t("contactPanelHintOpen") : t("contactPanelHint"))}
                  side="bottom"
                  align="start"
                >
                <button
                  ref={contactPanelToggleRef}
                  type="button"
                  onClick={() => (contactPanelBeside ? setContactPanelHidden((hidden) => !hidden) : setContactPanelOpen((open) => !open))}
                  aria-expanded={contactPanelVisible}
                  aria-controls="inbox-contact-panel"
                  data-testid="inbox-contact-panel-toggle"
                  className="group -ml-1 flex min-w-0 cursor-pointer items-center gap-3 rounded-lg py-1 pl-1 pr-2 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  <span
                    className={cn(
                      "h-8 w-8 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0 ring-2 ring-offset-2 ring-offset-card transition-shadow motion-reduce:transition-none",
                      contactPanelVisible ? "ring-primary" : "ring-transparent group-hover:ring-primary/40",
                      avatarTint(selectedConvo.contactName),
                    )}
                  >
                    {initials(selectedConvo.contactName)}
                  </span>
                  <span className="min-w-0">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="font-semibold truncate">{selectedConvo.contactName}</span>
                      {/* The customer's stage beside the name («Lid»), as the mock-up shows it. */}
                      {(selectedConvo.customerStage || selectedConvo.contactLifecycleStage) && (
                        <span data-testid="inbox-thread-stage" className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", CHIP_TONE_CLASS.orange)}>
                          {selectedConvo.customerStage
                            ? formatCustomerStage(selectedConvo.customerStage, locale)
                            : formatLifecycleStage(selectedConvo.contactLifecycleStage, locale)}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1 text-[11px] font-medium text-primary">
                      <PanelRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">{contactPanelVisible ? t("contactPanelClose") : t("contactPanelOpen")}</span>
                    </span>
                  </span>
                </button>
                </Hint>
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1" data-testid="inbox-thread-actions">
                {(() => {
                  const phone = conversationPhone(selectedConvo)
                  const whatsappThread = isWhatsAppConversation(selectedConvo)
                  if (whatsappThread && phone && selectedConvo.socialConversationId) {
                    return (
                      <WhatsAppOutboundCallControl
                        conversationId={selectedConvo.socialConversationId}
                        headers={headers}
                        locale={locale}
                        className="shrink-0"
                        onChanged={async () => {
                          await loadConversationCalls(selectedConvo.socialConversationId)
                          await fetchInbox()
                          setThreadTab("calls")
                        }}
                        onStatus={(message, tone) => {
                          setCallError(message)
                          setCallNoticeTone(tone)
                        }}
                      />
                    )
                  }
                  if (!phone) {
                    return (
                      <button
                        type="button"
                        disabled
                        title={callText.noPhone}
                        className="rounded-md p-1.5 text-muted-foreground opacity-50"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                    )
                  }
                  return (
                    <ClickToCallButton
                      phone={phone}
                      contactId={selectedConvo.contactId ?? undefined}
                      contactName={selectedConvo.contactName}
                      conversationId={selectedConvo.socialConversationId ?? undefined}
                      className="h-7 w-7 rounded-md p-1.5 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                      onStarted={() => {
                        setCallNoticeTone("success")
                        setCallError(callText.callStarted)
                        void loadConversationCalls(selectedConvo.socialConversationId)
                      }}
                      onError={(error) => {
                        setCallNoticeTone("error")
                        setCallError(formatCallCopy(callText.callFailed, { error }))
                      }}
                    />
                  )
                })()}
                {(() => {
                  // Everything after the call: which of these stand in the header and
                  // which are items of «Daha çox» depends on the column's width
                  // (thread-header-layout.ts). Each list is written once and shown
                  // either under its header button or inside «Daha çox».
                  const scid = selectedConvo.socialConversationId
                  const inline = (action: ThreadHeaderAction) => threadHeaderActionInline(threadHeaderLayout, action)
                  const assignee = agents.find((a) => a.id === selectedConvo.assignedTo)
                  const parts = selectedConvo.participants ?? []
                  // [P3-followup] Enabled for ALL channels including web-chat: the inbox GET now
                  // ensure-creates a SocialConversation per web-chat session (keyed w:<sessionId>), so
                  // `scid` is populated and the first operand makes this true. Email/sms get their scid
                  // eagerly on send (or via this add-participant POST). The old webChatSessionId gate is gone.
                  const canParticipate = !!(scid || selectedConvo.contactId || selectedConvo.contactEmail || selectedConvo.contactPhone)
                  const isClosed = selectedConvo.status === "resolved" || selectedConvo.status === "archived"
                  const isSnoozed = selectedConvo.snoozedUntil ? new Date(selectedConvo.snoozedUntil).getTime() > Date.now() : false
                  const folder = folders.find((f) => f.id === selectedConvo.folderId)
                  const canFolder = !!scid && folders.length > 0
                  const closeOrReopen = () => {
                    if (!scid) return
                    if (isClosed) { setConvStatus("open"); return }
                    // Close goes through the outcome dialog (Whelp UX) — reuse the bulk
                    // pipeline with a single-conversation selection.
                    setBulkSelected(new Set([convoKey(selectedConvo)]))
                    openBulkClose()
                  }
                  const listItemClass = "w-full text-left rounded-md px-2.5 py-1.5 text-xs hover:bg-muted truncate"

                  const assignOptions = (
                    <>
                      <button type="button" onClick={() => { setShowMore(false); setConvAssign(null) }} className={cn(listItemClass, "text-muted-foreground")}>
                        {t("unassign")}
                      </button>
                      {agents.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => { setShowMore(false); setConvAssign(a.id) }}
                          className={cn(listItemClass, a.id === selectedConvo.assignedTo && "font-medium text-primary")}
                        >
                          {a.name || a.id}
                        </button>
                      ))}
                    </>
                  )
                  const participantOptions = (
                    <>
                      <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-muted-foreground/70">{t("participantsHint")}</div>
                      {agents.map((a) => {
                        const on = parts.includes(a.id)
                        return (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => {
                              if (on) { removeParticipant(a.id); return }
                              setShowMore(false)
                              addParticipant(a.id)
                            }}
                            className={cn(listItemClass, "flex items-center justify-between gap-2", on && "font-medium text-primary")}
                          >
                            <span className="truncate">{a.name || a.id}</span>
                            {on ? <Check className="h-3.5 w-3.5 shrink-0" /> : <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                          </button>
                        )
                      })}
                    </>
                  )
                  const snoozeOptions = (
                    <>
                      {[
                        { key: "snooze_1h", ms: 3_600_000 },
                        { key: "snooze_3h", ms: 3 * 3_600_000 },
                        { key: "snooze_tomorrow", ms: 24 * 3_600_000 },
                      ].map((o) => (
                        <button key={o.key} type="button" onClick={() => { setShowMore(false); setConvSnooze(Date.now() + o.ms) }} className={listItemClass}>
                          {t(o.key)}
                        </button>
                      ))}
                    </>
                  )
                  const folderOptions = (
                    <>
                      <button type="button" onClick={() => { setShowMore(false); setConvFolder(null) }} className={cn(listItemClass, "text-muted-foreground")}>
                        {t("noFolder")}
                      </button>
                      {folders.map((f) => (
                        <button key={f.id} type="button" onClick={() => { setShowMore(false); setConvFolder(f.id) }} className={cn(listItemClass, f.id === selectedConvo.folderId && "font-medium text-primary")}>
                          {f.name}
                        </button>
                      ))}
                    </>
                  )

                  // One written-out line of «Daha çox». An action that cannot run here
                  // says why under its name instead of greying out without a word.
                  const moreItem = (item: {
                    id: string
                    icon: ReactNode
                    label: string
                    value?: string | null
                    why?: string | null
                    disabled?: boolean
                    tone?: "danger" | "success" | "primary"
                    opensList?: boolean
                    onSelect: () => void
                  }) => (
                    <button
                      key={item.id}
                      type="button"
                      data-more-item={item.id}
                      disabled={!!item.why || item.disabled}
                      onClick={item.onSelect}
                      className={cn(
                        "flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent",
                        item.tone === "danger" && "hover:bg-destructive/10 hover:text-destructive",
                        item.tone === "success" && "text-emerald-700 dark:text-emerald-400",
                        item.tone === "primary" && "font-medium text-primary",
                      )}
                    >
                      <span className="mt-px shrink-0 opacity-80">{item.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block">{item.label}</span>
                        {item.why && <span className="block text-[11px] leading-snug text-muted-foreground">{item.why}</span>}
                      </span>
                      {item.value && <span className="max-w-24 shrink-0 truncate text-muted-foreground">{item.value}</span>}
                      {item.opensList && <ChevronRight className="mt-px h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                    </button>
                  )
                  const moreList = (title: string, options: ReactNode) => (
                    <>
                      <button type="button" onClick={() => setMoreView("root")} className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                        <ArrowLeft className="h-3.5 w-3.5 shrink-0" /> {tc("back")}
                      </button>
                      <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold text-foreground">{title}</div>
                      <div className="max-h-64 overflow-y-auto">{options}</div>
                    </>
                  )

                  return (
                    <>
                      {inline("assign") && (
                        <div ref={assignRef} className="relative">
                          <button
                            type="button"
                            disabled={!scid || statusSaving}
                            onClick={() => { setShowMore(false); setShowParticipants(false); setShowAssign((v) => !v) }}
                            title={!scid ? t("assignTooltip") : t("assign")}
                            className={cn(
                              "flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors",
                              scid && !statusSaving ? "text-muted-foreground hover:bg-muted hover:text-foreground" : "text-muted-foreground opacity-50 cursor-not-allowed",
                              showAssign && "bg-muted text-foreground",
                            )}
                          >
                            <User className="h-3.5 w-3.5" />
                            <span className="max-w-24 truncate">{assignee?.name || (selectedConvo.assignedTo ? t("assigned") : t("assign"))}</span>
                            <ChevronDown className="h-3 w-3" />
                          </button>
                          {showAssign && (
                            <div className="absolute right-0 top-full mt-1 z-10 w-48 max-h-64 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
                              {assignOptions}
                            </div>
                          )}
                        </div>
                      )}
                      {inline("participants") && (
                        <div ref={participantsRef} className="relative">
                          <button
                            type="button"
                            disabled={!canParticipate || statusSaving}
                            onClick={() => { setShowMore(false); setShowAssign(false); setShowParticipants((v) => !v) }}
                            title={!canParticipate ? t("assignTooltip") : t("participants")}
                            className={cn(
                              "flex items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors",
                              canParticipate && !statusSaving ? "text-muted-foreground hover:bg-muted hover:text-foreground" : "text-muted-foreground opacity-50 cursor-not-allowed",
                              showParticipants && "bg-muted text-foreground",
                              !!myUserId && parts.includes(myUserId) && "ring-1 ring-primary/40", // I'm a participant — highlight
                            )}
                          >
                            <UserPlus className="h-3.5 w-3.5" />
                            {parts.length > 0 ? (
                              <span className="flex -space-x-1.5">
                                {parts.slice(0, 3).map((uid) => {
                                  const nm = agents.find((x) => x.id === uid)?.name || uid
                                  return (
                                    <span key={uid} title={nm} className={cn("h-5 w-5 rounded-full ring-1 ring-background flex items-center justify-center text-[9px] font-semibold text-white", avatarTint(nm))}>
                                      {initials(nm)}
                                    </span>
                                  )
                                })}
                                {parts.length > 3 && <span className="h-5 w-5 rounded-full ring-1 ring-background bg-muted text-muted-foreground flex items-center justify-center text-[9px] font-semibold">+{parts.length - 3}</span>}
                              </span>
                            ) : (
                              <span>{t("participants")}</span>
                            )}
                            <ChevronDown className="h-3 w-3" />
                          </button>
                          {showParticipants && (
                            <div className="absolute right-0 top-full mt-1 z-10 w-52 max-h-64 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
                              {participantOptions}
                            </div>
                          )}
                        </div>
                      )}
                      {inline("lead") && (
                        selectedConvo.linkedLead ? (
                          <button
                            type="button"
                            onClick={() => router.push(`/leads/${selectedConvo.linkedLead!.id}`)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/30"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> {t("linkedLeadOpen")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!scid || statusSaving}
                            onClick={openLeadConversion}
                            title={t("leadHandoffAction")}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
                          >
                            <UserPlus className="h-3.5 w-3.5" /> {t("convertToLead")}
                          </button>
                        )
                      )}
                      {inline("close") && (
                        <button
                          type="button"
                          disabled={!scid || statusSaving}
                          onClick={closeOrReopen}
                          title={!scid ? t("statusTooltip") : isClosed ? t("reopenConv") : t("closeConv")}
                          aria-label={isClosed ? t("reopenConv") : t("closeConv")}
                          className={cn(
                            "p-1.5 rounded-md text-muted-foreground",
                            scid && !statusSaving ? "hover:bg-muted" : "opacity-50 cursor-not-allowed",
                          )}
                        >
                          {statusSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : isClosed ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                        </button>
                      )}
                      <div ref={moreRef} className="relative">
                        <button
                          type="button"
                          onClick={toggleMore}
                          aria-expanded={showMore}
                          aria-controls="inbox-thread-more-menu"
                          data-testid="inbox-thread-more"
                          className={cn(
                            "flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                            showMore && "bg-muted text-foreground",
                          )}
                        >
                          {/* A snoozed thread used to show it with an amber clock in the header; the clock now marks «Daha çox», where «Oyat» is. */}
                          {isSnoozed && <Clock className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />}
                          <span className="whitespace-nowrap">{t("moreActionsMenu")}</span>
                          <ChevronDown className="h-3 w-3" />
                        </button>
                        {showMore && (
                          <div
                            id="inbox-thread-more-menu"
                            data-testid="inbox-thread-more-menu"
                            className="absolute right-0 top-full mt-1 z-10 w-64 rounded-lg border bg-popover p-1 shadow-lg"
                          >
                            {moreView === "assign" ? moreList(t("assign"), assignOptions)
                              : moreView === "participants" ? moreList(t("participants"), participantOptions)
                              : moreView === "snooze" ? moreList(t("snooze"), snoozeOptions)
                              : moreView === "folder" ? moreList(t("moveToFolder"), folderOptions)
                              : (
                                <>
                                  {!inline("assign") && moreItem({
                                    id: "assign",
                                    icon: <User className="h-3.5 w-3.5" />,
                                    label: t("assign"),
                                    value: assignee?.name || (selectedConvo.assignedTo ? t("assigned") : null),
                                    why: !scid ? t("assignTooltip") : null,
                                    disabled: statusSaving,
                                    opensList: true,
                                    onSelect: () => setMoreView("assign"),
                                  })}
                                  {!inline("participants") && moreItem({
                                    id: "participants",
                                    icon: <UserPlus className="h-3.5 w-3.5" />,
                                    label: t("participants"),
                                    value: parts.length > 0 ? String(parts.length) : null,
                                    why: !canParticipate ? t("assignTooltip") : null,
                                    disabled: statusSaving,
                                    opensList: true,
                                    onSelect: () => setMoreView("participants"),
                                  })}
                                  {!inline("lead") && (selectedConvo.linkedLead
                                    ? moreItem({
                                        id: "lead",
                                        icon: <CheckCircle2 className="h-3.5 w-3.5" />,
                                        label: t("linkedLeadOpen"),
                                        tone: "success",
                                        onSelect: () => { setShowMore(false); router.push(`/leads/${selectedConvo.linkedLead!.id}`) },
                                      })
                                    : moreItem({
                                        id: "lead",
                                        icon: <UserPlus className="h-3.5 w-3.5" />,
                                        label: t("convertToLead"),
                                        tone: "primary",
                                        disabled: !scid || statusSaving,
                                        onSelect: () => { setShowMore(false); openLeadConversion() },
                                      }))}
                                  {!inline("close") && moreItem({
                                    id: "close",
                                    icon: isClosed ? <RotateCcw className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />,
                                    label: isClosed ? t("reopenConv") : t("closeConv"),
                                    why: !scid ? t("statusTooltip") : null,
                                    disabled: statusSaving,
                                    onSelect: () => { setShowMore(false); closeOrReopen() },
                                  })}
                                  {isSnoozed
                                    ? moreItem({
                                        id: "snooze",
                                        icon: <Clock className="h-3.5 w-3.5 text-amber-500" />,
                                        label: t("wake"),
                                        disabled: statusSaving,
                                        onSelect: () => { setShowMore(false); setConvSnooze(null) },
                                      })
                                    : moreItem({
                                        id: "snooze",
                                        icon: <Clock className="h-3.5 w-3.5" />,
                                        label: t("snooze"),
                                        why: !scid ? t("snoozeTooltip") : null,
                                        disabled: statusSaving,
                                        opensList: true,
                                        onSelect: () => setMoreView("snooze"),
                                      })}
                                  {moreItem({
                                    id: "folder",
                                    icon: <Folder className="h-3.5 w-3.5" style={folder?.color ? { color: folder.color } : undefined} />,
                                    label: t("moveToFolder"),
                                    value: folder?.name,
                                    why: !scid ? t("foldersTooltip") : !canFolder ? t("createFolderFirst") : null,
                                    disabled: statusSaving,
                                    opensList: true,
                                    onSelect: () => setMoreView("folder"),
                                  })}
                                  {/* Trash, not destruction — see the DELETE handler. Shown to
                                      managers only: an agent clearing a thread another agent
                                      is working cannot undo it themselves. */}
                                  {scid && canManageConversations && (view === "trash"
                                    ? moreItem({
                                        id: "trash",
                                        icon: <RotateCcw className="h-3.5 w-3.5" />,
                                        label: t("restoreConversation"),
                                        tone: "success",
                                        disabled: trashSaving,
                                        onSelect: () => { setShowMore(false); void restoreConversation(scid) },
                                      })
                                    : moreItem({
                                        id: "trash",
                                        icon: <Trash2 className="h-3.5 w-3.5" />,
                                        label: t("deleteConversation"),
                                        tone: "danger",
                                        disabled: trashSaving,
                                        onSelect: () => { setShowMore(false); void deleteConversation(scid) },
                                      }))}
                                </>
                              )}
                          </div>
                        )}
                      </div>
                    </>
                  )
                })()}
              </div>
            </header>

            <ConversationLearningBanner data={learning} />

            {/* The customer's channels in this thread, each with how many messages it holds
                (dense inbox, 2026-11-15): a chip shows only that channel, «Zənglər» only the calls,
                «Bütün kanallar bir lentdə» everything woven together by time. */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border/40 px-4 py-2" data-testid="inbox-thread-channels">
              {threadChannelCounts(customerThread.messages, selectedCallLogs.length).map(({ channel, count }) => {
                const isCalls = channel === "voip"
                const active = isCalls ? threadTab === "calls" : threadTab === "chats" && threadChannelFilter === channel
                return (
                  <button
                    key={channel}
                    type="button"
                    data-thread-channel={channel}
                    aria-pressed={active}
                    onClick={() => {
                      if (isCalls) { setThreadTab(active ? "chats" : "calls"); setThreadChannelFilter(null); return }
                      setThreadTab("chats")
                      setThreadChannelFilter(active ? null : channel)
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                      active ? "border-primary/50 bg-primary/10 text-foreground" : "border-border/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <ChannelLogo channel={channel} className="h-4 w-4" />
                    {channelName(channel)}
                    <span className="tabular-nums text-[10px] opacity-60">{count}</span>
                  </button>
                )
              })}
              <button
                type="button"
                data-thread-channel="all"
                aria-pressed={threadTab === "chats" && threadChannelFilter === null}
                onClick={() => { setThreadTab("chats"); setThreadChannelFilter(null) }}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                  threadTab === "chats" && threadChannelFilter === null
                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {t("threadAllChannels")}
              </button>
            </div>
            {/* «Bu eyni müştəridir» / «Ayır» for an Instagram or Messenger conversation of this thread. */}
            <ContactLinkBar
              conversations={customerThread.conversations}
              filter={threadTab === "calls" ? "calls" : (threadChannelFilter ?? "all")}
              locale={locale}
              onChanged={({ conversationId }) => {
                setPendingThreadConversation(conversationId)
                void fetchInbox()
              }}
            />

            <div ref={threadListRef} data-testid="inbox-thread-messages" className="flex-1 overflow-y-auto p-4 space-y-3 bg-muted/20">
              {callError && (
                <div className={cn(
                  "mx-auto max-w-[82%] rounded-lg border px-3 py-2 text-xs",
                  callNoticeTone === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300"
                    : callNoticeTone === "info"
                      ? "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/30 dark:text-sky-300"
                      : "border-red-200 bg-red-50 text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400",
                )}>
                  {callError}
                </div>
              )}
              {(() => {
                // Weave internal notes INTO the thread, interleaved by time, so «Команда» reads like a
                // team chat woven into the conversation. Notes stay internal (same conversation_notes,
                // also still listed in the right panel) — the customer never sees them.
                // A channel chip narrows the thread to that channel's messages alone.
                const onlyChannel = threadTab === "chats" ? threadChannelFilter : null
                const timeline = [
                  // The customer's whole feed — his history on every channel, not only the list's window.
                  ...(threadTab === "calls" ? [] : customerThread.messages
                    .filter((m) => !onlyChannel || m.channelType === onlyChannel)
                    .map((m) => ({ kind: "msg" as const, at: new Date(m.createdAt).getTime(), m }))),
                  ...(threadTab === "calls" || onlyChannel ? [] : notes.map((n) => ({ kind: "note" as const, at: new Date(n.createdAt).getTime(), n }))),
                  ...(onlyChannel ? [] : selectedCallLogs.map((call) => ({ kind: "call" as const, at: new Date(call.createdAt).getTime(), call }))),
                ].sort((a, b) => a.at - b.at)
                // «12 noyabr · Instagram» before the first item and wherever the day or the channel changes.
                const separators = threadSeparators(timeline.map((item) => ({
                  at: item.at,
                  channel: item.kind === "msg" ? (item.m.channelType || null) : item.kind === "call" ? "voip" : null,
                })))
                const nowMs = Date.now()
                const separatorLine = (index: number) => {
                  const sep = separators[index]
                  if (!sep) return null
                  const day = separatorDayLabel(
                    sep.day,
                    nowMs,
                    { today: t("dayToday"), yesterday: t("dayYesterday") },
                    (date, withYear) => formatDate(date, locale, withYear ? { day: "numeric", month: "long", year: "numeric" } : { day: "numeric", month: "long" }),
                  )
                  return (
                    <div key={`sep-${index}`} className="flex justify-center py-1" data-testid="inbox-thread-separator">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-card px-2.5 py-1 text-[11px] font-semibold text-foreground shadow-sm">
                        {sep.channel && <ChannelLogo channel={sep.channel} className="h-3.5 w-3.5" />}
                        {day}
                        {sep.channel && <span className="font-normal text-muted-foreground">· {channelName(sep.channel)}</span>}
                      </span>
                    </div>
                  )
                }
                if (timeline.length === 0 && threadTab === "calls") {
                  return (
                    <div className="flex h-full items-center justify-center text-center text-sm text-muted-foreground">
                      <div>
                        <Phone className="mx-auto mb-2 h-5 w-5 opacity-50" />
                        <div>{callText.noCalls}</div>
                        <div className="mt-1 text-xs">{callText.callEventsHint}</div>
                      </div>
                    </div>
                  )
                }
                const renderItem = (item: (typeof timeline)[number]) => {
                  if (item.kind === "note") {
                    const n = item.n
                    return (
                      <div key={`note-${n.id}`} className="flex justify-center">
                        <div className="max-w-[82%] w-full rounded-xl border border-amber-200/60 bg-amber-50/80 dark:border-amber-900/40 dark:bg-amber-900/15 px-3.5 py-2">
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-700 dark:text-amber-400 mb-0.5">
                            🔒 {n.authorName || t("agent")} · {t("composer_note")}
                          </div>
                          <p className="text-sm whitespace-pre-wrap break-words text-amber-900 dark:text-amber-100">{n.body}</p>
                          <div className="mt-0.5 text-[10px] text-amber-600/70 dark:text-amber-400/60">
                            {new Date(n.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                          </div>
                        </div>
                      </div>
                    )
                  }
                  if (item.kind === "call") {
                    const call = item.call
                    const out = call.direction !== "inbound"
                    // The title already says which way; the line goes on from there.
                    const summary = callSummaryLine(call, locale, callTime, { withDirection: false })
                    const diagnostics = callDiagnosticLines(call, 3)
                    const diagnosticsTitle = call.provider === "whatsapp"
                      ? callText.diagnostics
                      : tVoip("dialDiagnostics.title")
                    return (
                      <div key={`call-${call.id}`} className="flex justify-center">
                        <div className="max-w-[82%] rounded-xl border bg-card px-3.5 py-2 shadow-sm">
                          <div className="flex items-center gap-2 text-sm font-medium">
                            <span className={cn(
                              "flex h-8 w-8 items-center justify-center rounded-full",
                              out ? "bg-primary/10 text-primary" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300",
                            )}>
                              <Phone className="h-4 w-4" />
                            </span>
                            <div>
                              <div>{out ? callText.outgoingCall : callText.incomingCall}</div>
                              <div className="text-xs font-normal text-muted-foreground">
                                {out ? call.toNumber : call.fromNumber}
                              </div>
                              <div className="text-xs font-normal text-muted-foreground" data-testid="call-summary">{summary}</div>
                            </div>
                          </div>
                          <div className="mt-1 text-[10px] text-muted-foreground">
                            {callTime(new Date(call.createdAt))}
                            {call.provider ? ` · ${call.provider === "whatsapp" ? "WhatsApp" : call.provider}` : ""}
                          </div>
                          {diagnostics.length > 0 && (call.provider === "whatsapp" ? (
                            // Meta's raw journal is for whoever debugs a call, not the manager reading it: folded.
                            <details className="mt-2 text-[10px] leading-4 text-muted-foreground">
                              <summary className="cursor-pointer select-none hover:text-foreground">{callText.technicalDetails}</summary>
                              <div className="mt-1 rounded-md bg-muted/45 px-2 py-1.5">
                                {diagnostics.map((line, index) => (
                                  <div key={`${call.id}-diag-${index}`} className="break-words">{line}</div>
                                ))}
                              </div>
                            </details>
                          ) : (
                            <div className="mt-2 rounded-md bg-muted/45 px-2 py-1.5 text-[10px] leading-4 text-muted-foreground">
                              <div className="mb-1 font-medium text-foreground/70">{diagnosticsTitle}</div>
                              {diagnostics.map((line, index) => (
                                <div key={`${call.id}-diag-${index}`} className="break-words">{line}</div>
                              ))}
                            </div>
                          ))}
                          {(call.hasRecording || call.transcription || call.hasTranscription || call.insightsAt) && (
                            <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
                              {call.recordingPlaybackUrl && (
                                <a href={call.recordingPlaybackUrl} target="_blank" rel="noopener noreferrer" className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground hover:text-foreground">
                                  {callText.recording}
                                </a>
                              )}
                              {(call.transcription || call.hasTranscription) && (
                                <a href={`/inbox/voip?call=${call.id}`} className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground hover:text-foreground">
                                  {callText.transcript}
                                </a>
                              )}
                              {call.insightsAt && (
                                <a href="/voip/insights" className="rounded-full bg-muted px-2 py-0.5 text-muted-foreground hover:text-foreground">
                                  {callText.insights}
                                </a>
                              )}
                            </div>
                          )}
                          <WhatsAppCallControls
                            call={call}
                            headers={headers}
                            locale={locale}
                            onChanged={async () => {
                              await loadConversationCalls(selectedConvo.socialConversationId)
                              await fetchInbox()
                            }}
                          />
                        </div>
                      </div>
                    )
                  }
                  const m = item.m
                  const out = m.direction === "outbound"
                  const deliveryUnknown = m.metadata?.deliveryUnknown === true
                  // A message with no words is stored as «[media]», «[Видео]», «[Документ: x]» — words for
                  // the database and the AI, not for a person (lib/inbox/media-placeholder).
                  const view = placeholderView(m)
                  // An Instagram comment under one of the workspace's posts (lib/inbox/instagram-comment-ingest):
                  // a card with the post, its link and the comment — not a Direct bubble.
                  const igComment = out ? null : storedInstagramComment(m.metadata)
                  if (igComment) {
                    return (
                      <div key={m.id} className="flex justify-start" data-testid="inbox-instagram-comment">
                        <div className="w-[26rem] max-w-[72%]">
                          <div className="overflow-hidden rounded-2xl rounded-bl-md border border-pink-200 bg-card dark:border-pink-900/50">
                            <div className="flex items-center gap-2.5 border-b border-pink-100 bg-pink-50/70 px-3 py-2 dark:border-pink-900/40 dark:bg-pink-950/20">
                              {igComment.imageUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img loading="lazy" decoding="async" src={igComment.imageUrl} alt="" className="h-11 w-11 shrink-0 rounded-md object-cover" />
                              ) : (
                                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-pink-100 text-pink-600 dark:bg-pink-900/40"><MessageCircle className="h-5 w-5" aria-hidden="true" /></span>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-semibold text-pink-700 dark:text-pink-300">{t("commentUnderPost")}</div>
                                {igComment.caption && <div className="truncate text-xs text-foreground/80">{igComment.caption}</div>}
                              </div>
                              {igComment.permalink && (
                                <a
                                  href={igComment.permalink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  data-testid="inbox-comment-open-post"
                                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-pink-200 bg-card px-2 py-1 text-[11px] font-semibold text-pink-700 hover:bg-pink-50 dark:border-pink-900/50 dark:text-pink-300 dark:hover:bg-pink-950/30"
                                >
                                  {t("commentOpenPost")} <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                            <p className="px-3.5 py-2 text-sm whitespace-pre-wrap break-words">{m.body}</p>
                          </div>
                          <div className="mt-1 flex items-center gap-x-1 text-[10px] text-muted-foreground">
                            <ChannelIcon channel="instagram" className="h-2.5 w-2.5" />
                            <span>{t("commentMetaLine")}</span>
                            <span>·</span>
                            <span>{new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                          </div>
                        </div>
                      </div>
                    )
                  }
                  const commentReplyMode = (m.metadata as { igCommentReply?: { mode?: string } } | undefined)?.igCommentReply?.mode
                  // The customer tapped an ad: Meta sent «qiyməti neçəyədir?» for them, about the ad's
                  // product — shown with its title and picture (lib/inbox/ad-referral-view).
                  const fromAd = out ? null : storedMessageAdReferral(m.metadata)
                  // Answering ONE message, and correcting one of ours (lib/inbox/message-quote). Offered
                  // only where the provider carries a quote and only for the channel the reply goes on:
                  // a quote from another channel's thread is a message its API has never heard of.
                  const quotable = QUOTE_CHANNELS.has(m.channelType || "") && m.channelType === replyChannel && view.kind !== "unsent"
                  const correctable = quotable && out && m.status !== "failed" && !!m.externalId
                  const quote = storedQuote(m.metadata)
                  const quotedExternalId = quote ? null : storedQuotedExternalId(m.metadata)
                  // Across the whole customer thread, not just this conversation: the quoted message
                  // may sit in the same customer's other stored conversation on the same channel.
                  const quotedHere = quotedExternalId
                    ? customerThread.messages.find((other) => other.externalId === quotedExternalId)
                    : null
                  const corrected = storedCorrection(m.metadata)
                  const edited = storedEdit(m.metadata)
                  const startQuote = (correction: boolean) => {
                    setQuoting({ id: m.id, preview: quotePreview(view.kind === "body" ? m.body : ""), correction })
                    if (correction) setReplyText(view.kind === "body" ? m.body : "")
                    setComposerTab("reply")
                    setTimeout(() => replyInputRef.current?.focus(), 0)
                  }
                  const bubbleActions = quotable ? (
                    <div className="flex shrink-0 items-center gap-0.5 self-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      <button
                        type="button"
                        data-testid="inbox-message-reply"
                        title={t("replyToMessage")}
                        aria-label={t("replyToMessage")}
                        onClick={() => startQuote(false)}
                        className="rounded-full p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                      >
                        <Reply className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      {correctable && (
                        <button
                          type="button"
                          data-testid="inbox-message-correct"
                          title={t("correctMessage")}
                          aria-label={t("correctMessage")}
                          onClick={() => startQuote(true)}
                          className="rounded-full p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  ) : null
                  return (
                  <div key={m.id} data-testid="inbox-message-row" data-message-id={m.id} className={cn("group flex items-end gap-1", out ? "justify-end" : "justify-start")}>
                    {out && bubbleActions}
                    <div className="max-w-[72%]">
                      <div className={cn(
                        "rounded-2xl px-3.5 py-2",
                        out ? "bg-primary/10 rounded-br-md" : "bg-card border border-border/60 rounded-bl-md",
                        // A public answer under the post: everyone sees it — drawn apart from Direct.
                        out && commentReplyMode === "public" && "border border-dashed border-orange-300 bg-card dark:border-orange-800",
                        // Replaced by a later message: it stays in the thread, as it does on the
                        // customer's phone, struck through so nobody answers the old words again.
                        corrected && "line-through decoration-muted-foreground/70 opacity-70",
                      )}>
                        {(quote || quotedHere) && (
                          <QuotedMessage
                            preview={quote ? quote.preview : quotePreview(quotedHere?.body ?? "")}
                            label={quote?.correction ? t("correctionOf") : undefined}
                          />
                        )}
                        {m.subject && <div className="text-xs font-semibold mb-0.5">{m.subject}</div>}
                        {fromAd && (
                          <div data-testid="inbox-message-ad" className="mb-1.5 rounded-lg border border-primary/20 bg-primary/5 px-2 py-1.5">
                            <div className="flex items-center gap-1 text-[11px] font-semibold text-primary">
                              <Megaphone className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>{t("messageFromAd")}</span>
                            </div>
                            {fromAd.headline && <div className="mt-0.5 text-xs text-foreground/80 break-words">{fromAd.headline}</div>}
                            {fromAd.imageUrl && <div className="mt-1"><MessagePhoto src={fromAd.imageUrl} title={fromAd.headline || t("messageFromAd")} /></div>}
                          </div>
                        )}
                        {typeof m.mediaUrl === "string" && m.mediaUrl && view.kind !== "unsent" && (
                          isImagePreview(m.messageType, m.mediaUrl) ? (
                            // A click opens the whole photo; the bubble only holds a cropped thumbnail.
                            <MessagePhoto src={m.mediaUrl} />
                          ) : isAudioPreview(m.messageType, m.mediaUrl) ? (
                            // A voice note plays here; its words are the body under it.
                            <audio controls preload="none" src={m.mediaUrl} className="mb-1 h-9 w-64 max-w-full" data-testid="inbox-voice-player" />
                          ) : isVideoPreview(m.messageType, m.mediaUrl) && !isTikTokPlayerUrl(m.mediaUrl) ? (
                            <video controls preload="metadata" src={m.mediaUrl} className="mb-1 max-h-60 max-w-full rounded-lg" data-testid="inbox-video-player" />
                          ) : (
                            <a href={m.mediaUrl} target="_blank" rel="noopener noreferrer" className="mb-1 flex items-center gap-1.5 text-xs underline">
                              <Paperclip className="h-3.5 w-3.5" /> {sharedPostLabel(m.mediaUrl) ?? (view.kind === "hide" && view.fileName ? view.fileName : t("mediaPreview"))}
                            </a>
                          )
                        )}
                        {(() => {
                          if (view.kind === "hide") return null
                          if (view.kind === "unsent") {
                            return (
                              <p className="text-sm italic text-muted-foreground" data-testid="inbox-message-unsent">
                                {t("messageUnsent")}
                              </p>
                            )
                          }
                          if (view.kind === "body") {
                            // «[Səsli mesaj] …» — a voice note's transcript; the prefix is named in the screen's language.
                            const spoken = voiceTranscript(m.body)
                            return (
                              <p className="text-sm whitespace-pre-wrap break-words">
                                {spoken ? <><span className="text-xs text-muted-foreground">{t("placeholderVoice")}: </span>{spoken}</> : m.body}
                              </p>
                            )
                          }
                          if (view.kind === "label") {
                            return (
                              <p className="text-sm italic text-muted-foreground" data-testid="inbox-message-placeholder">
                                {t(view.label.key, view.label.values)}{view.noFile ? ` — ${t("placeholderNoFile")}` : ""}
                              </p>
                            )
                          }
                          return (
                            <p className="flex items-start gap-1.5 text-xs italic text-muted-foreground" data-testid="inbox-media-withheld">
                              <Paperclip className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{view.kind === "withheld" ? t(view.buttons ? "mediaWithheldButtons" : "mediaWithheld", { app: view.app }) : t("mediaUnavailable")}</span>
                            </p>
                          )
                        })()}
                      </div>
                      <div className={cn("flex flex-wrap items-center gap-x-1 gap-y-0.5 mt-1 text-[10px] text-muted-foreground", out ? "justify-end" : "justify-start")}>
                        <ChannelIcon channel={m.channelType || "email"} className="h-2.5 w-2.5" />
                        <span>{channelLabel(m.channelType || "email")}</span>
                        {corrected && (
                          <span className="font-semibold text-foreground/70" data-testid="inbox-message-corrected">· {t("messageCorrected")}</span>
                        )}
                        {/* The customer rewrote their own message (WhatsApp Coexistence): the row holds the
                            new words, and this says so, with what they were. */}
                        {edited && (
                          <span
                            className="font-semibold text-foreground/70"
                            title={edited.was ? t("messageEditedWas", { text: quotePreview(edited.was) }) : undefined}
                            data-testid="inbox-message-edited"
                          >
                            · {t("messageEdited")}
                          </span>
                        )}
                        {/* A4 — "AI-generated" badge: set by every AI reply path (aiAutoReply on channel
                            messages, aiGenerated on web-chat); an operator EDIT drops the flag upstream.
                            A5 — for admins/managers with a linked log it opens the debug drawer. */}
                        {(() => {
                          const meta = (m as {
                            metadata?: {
                              aiAutoReply?: boolean
                              aiGenerated?: boolean
                              aiLogId?: string
                              aiQuality?: Record<string, unknown>
                              aiDraftReason?: string
                              authorType?: string
                              authorName?: string
                              sentVia?: string
                              sentOnBehalfOfCompany?: boolean
                              source?: string
                              sentFromBusinessApp?: boolean
                              followUp?: boolean
                              invoiceReminder?: string
                            }
                          }).metadata
                          if (!out) return null
                          // Who wrote it: the AI, a person in the CRM, or the platform's app on a
                          // phone, where Meta names no person (lib/inbox/message-author).
                          const who = messageAuthor(meta, m.channelType)
                          const isAi = who.kind === "ai"
                          const fromApp = who.kind === "app"
                          // A reminder to a silent customer (lib/inbox/follow-ups): nobody typed it, and it is not the AI's.
                          // So is a reminder of an unpaid invoice (lib/invoices/whatsapp).
                          const payment = !!meta?.invoiceReminder
                          const reminder = (meta?.followUp === true || payment) && !isAi
                          const author = reminder
                            ? t("messageAuthorReminder")
                            : who.kind === "ai"
                            ? t("messageAuthorAi")
                            : who.kind === "app"
                              ? t("messageAuthorApp", { app: who.app })
                              : who.kind === "person"
                                ? who.name
                                : who.kind === "operator" ? t("messageAuthorOperator") : who.kind === "rule" ? t("messageAuthorRule") : t("messageAuthorUnknown")
                          const badge = (
                            <>
                              {isAi ? <Sparkles className="h-2.5 w-2.5" /> : reminder ? <Clock className="h-2.5 w-2.5" /> : who.kind === "rule" ? <Zap className="h-2.5 w-2.5" /> : fromApp ? <Smartphone className="h-2.5 w-2.5" /> : <User className="h-2.5 w-2.5" />}
                              {author}
                            </>
                          )
                          const cls = cn(
                            "inline-flex items-center gap-0.5 rounded-full px-1.5 py-px font-medium",
                            isAi
                              ? "bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300"
                              : fromApp || reminder || who.kind === "rule"
                                ? "bg-muted text-muted-foreground"
                                : "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300",
                          )
                          const authorBadge = canDebugAi && isAi && meta?.aiLogId ? (
                            <button
                              type="button"
                              title={t("aiDebugHint")}
                              className={cn(cls, "cursor-pointer hover:bg-violet-200 dark:hover:bg-violet-900/70")}
                              onClick={() => setAiDebug({ logId: meta.aiLogId!, quality: meta.aiQuality ?? null, draftReason: meta.aiDraftReason ?? null })}
                            >
                              {badge}
                            </button>
                          ) : (
                            <span title={isAi ? t("aiGeneratedHint") : reminder ? t(payment ? "messageAuthorPaymentHint" : "messageAuthorReminderHint") : who.kind === "rule" ? t("messageAuthorRuleHint") : who.kind === "app" ? t("messageAuthorAppHint", { app: who.app }) : author} className={cls} data-testid="inbox-message-author" data-reminder={reminder ? "true" : undefined}>{badge}</span>
                          )
                          const route = meta?.sentVia === "leaddrive_inbox"
                            ? t("messageSentViaInbox", { channel: channelLabel(m.channelType || "email") })
                            : t("messageSentViaChannel", { channel: channelLabel(m.channelType || "email") })
                          return (
                            <>
                              {authorBadge}
                              <span>·</span>
                              <span>{route}</span>
                              {meta?.sentOnBehalfOfCompany === true && (
                                <>
                                  <span>·</span>
                                  <span>{t("messageOnBehalfOfCompany")}</span>
                                </>
                              )}
                            </>
                          )
                        })()}
                        {commentReplyMode && (
                          <span
                            data-testid="inbox-comment-reply-badge"
                            className={cn(
                              "rounded px-1 py-px font-semibold",
                              commentReplyMode === "public"
                                ? "bg-orange-50 text-orange-700 dark:bg-orange-950/30 dark:text-orange-300"
                                : "bg-muted text-muted-foreground",
                            )}
                          >
                            {commentReplyMode === "public" ? t("commentReplyPublicBadge") : t("commentReplyDirectBadge")}
                          </span>
                        )}
                        <span>·</span>
                        <span>{new Date(m.createdAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</span>
                        {out && (
                          <MessageDeliveryStatus
                            status={m.status}
                            deliveryUnknown={deliveryUnknown}
                            labels={{
                              unknown: t("statusDeliveryUnknown"),
                              read: t("statusRead"),
                              delivered: t("statusDelivered"),
                              failed: t("statusFailed"),
                              sent: locale === "ru" ? "Отправлено" : locale === "az" ? "Göndərilib" : "Sent",
                              sending: t("statusSending"),
                            }}
                          />
                        )}
                      </div>
                      {out && <LearningAnswerMark data={learning} messageId={m.id} />}
                    </div>
                    {!out && bubbleActions}
                  </div>
                )
                }
                return timeline.map((item, index) => (
                  <Fragment key={item.kind === "msg" ? `msg-${item.m.id}` : item.kind === "note" ? `note-${item.n.id}` : `call-${item.call.id}`}>
                    {separatorLine(index)}
                    {renderItem(item)}
                  </Fragment>
                ))
              })()}
              <div ref={messagesEndRef} />
            </div>

            {/* A2 — pending AI draft review (renders only when the conversation has one). */}
            <AiDraftPanel
              scid={replyConversationId ?? selectedConvo?.socialConversationId ?? null}
              headers={headers}
              refreshKey={selectedConvo?.messages.length}
              onResolved={() => fetchInboxRef.current()}
            />

            {/* A5 — "how was this reply formed" drawer (opened from the AI badge; admin/manager). */}
            {aiDebug && (
              <AiDebugDrawer
                logId={aiDebug.logId}
                quality={aiDebug.quality as never}
                draftReason={aiDebug.draftReason}
                headers={headers}
                onClose={() => setAiDebug(null)}
              />
            )}

            {/* An approved WhatsApp template — the only answer Meta takes after 24 hours of silence. */}
            {replyConversationId && (
              <WhatsAppTemplateDialog
                open={templateDialog}
                onOpenChange={setTemplateDialog}
                conversationId={replyConversationId}
                to={whatsAppReplyTo(selectedConvo)}
                headers={headers}
                onSent={() => { void fetchInbox() }}
              />
            )}

            {/* A file or a link of «Materiallar» joins the reply like an attached one. */}
            <MaterialPickDialog
              open={materialDialog}
              onOpenChange={setMaterialDialog}
              channel={replyChannel}
              taken={attachments.flatMap((a) => a.materialId ?? [])}
              onPick={(material) => setAttachments((prev) => prev.length >= MAX_ATTACHMENTS ? prev : [...prev, {
                url: `material:${material.id}`, name: material.name, type: material.mimeType ?? "text/uri-list", materialId: material.id,
                preview: material.kind === "image" ? material.thumbUrl : null,
              }])}
            />

            {/* Composer */}
            <div ref={composerBoxRef} data-testid="inbox-composer" className="border-t border-border/60 shrink-0">
              <div className="flex items-center gap-1 px-3 pt-2">
                {(["reply", "note"] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setComposerTab(tab)}
                    className={cn(
                      "px-3 py-1 rounded-t-md text-xs font-medium transition-colors",
                      composerTab === tab ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50",
                    )}
                  >
                    {t(`composer_${tab}`)}
                  </button>
                ))}
              </div>
              <div className="p-3 pt-2">
                {composerTab === "reply" && replyChannel === "whatsapp" && selectedConvo.whatsappReplyBlocked && (
                  <div role="alert" className="mb-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
                    {t("whatsappChannelMismatch")}
                  </div>
                )}
                {sendError && (
                  <div className={cn(
                    "mb-2 flex items-start gap-2 rounded-md border px-3 py-2 text-xs",
                    sendDeliveryUnknown
                      ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                      : "border-red-200 bg-red-50 text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-400",
                  )}>
                    <span className="flex-1">{sendError}</span>
                    {/* Refused because Meta's 24 hours are over: the one legal answer is an approved
                        template, and it is one press away instead of a dead end. */}
                    {sendWindowRefused && replyChannel === "whatsapp" && replyConversationId && (
                      <button
                        type="button"
                        data-testid="inbox-send-error-template"
                        onClick={() => { setSendError(null); setTemplateDialog(true) }}
                        className="shrink-0 rounded-md bg-foreground/10 px-2 py-0.5 font-semibold hover:bg-foreground/20"
                      >
                        {t("templateButton")}
                      </button>
                    )}
                    {!sendDeliveryUnknown && (
                      <button type="button" onClick={() => setSendError(null)} className="shrink-0 font-semibold leading-none hover:opacity-70" aria-label="dismiss">✕</button>
                    )}
                  </div>
                )}
                {sendDeliveryUnknown && sendUnknownAttemptId && (
                  <div className="mb-2 flex flex-wrap gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => reconcileChatwootDelivery("delivered")} disabled={sending}>
                      {locale === "ru" ? "Проверено: отправлено" : locale === "az" ? "Yoxlanılıb: göndərilib" : "Verified: delivered"}
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => reconcileChatwootDelivery("not_delivered")} disabled={sending}>
                      {locale === "ru" ? "Проверено: не отправлено" : locale === "az" ? "Yoxlanılıb: göndərilməyib" : "Verified: not delivered"}
                    </Button>
                  </div>
                )}
                {/* The files going with this reply, each as itself: a photo as its thumbnail, another file by
                    its name. Every one leaves as a message of its own (handleSend). */}
                {(attachments.length > 0 || uploading) && (
                  <div className="mb-2" data-testid="inbox-reply-attachments">
                    <div className="flex flex-wrap items-start gap-2">
                      {attachments.map((a) => a.preview ? (
                        <div key={a.url} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-border bg-muted" data-testid="inbox-reply-attachment">
                          {/* eslint-disable-next-line @next/next/no-img-element -- the browser's own copy of the file (blob:), nothing to optimise */}
                          <img src={a.preview} alt={a.name} className="h-full w-full object-cover" />
                          <button
                            type="button"
                            onClick={() => dropAttachment(a.url)}
                            aria-label={t("attachRemove", { name: a.name })}
                            title={t("attachRemove", { name: a.name })}
                            className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <div key={a.url} className="flex h-9 max-w-[16rem] items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 text-xs" data-testid="inbox-reply-attachment">
                          <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate">{a.name}</span>
                          <button
                            type="button"
                            onClick={() => dropAttachment(a.url)}
                            aria-label={t("attachRemove", { name: a.name })}
                            title={t("attachRemove", { name: a.name })}
                            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                      {uploading && (
                        <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-dashed border-border" data-testid="inbox-reply-attachment-uploading">
                          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label={t("attachUploading")} />
                        </div>
                      )}
                    </div>
                    {attachments.length > 1 && (
                      <p className="mt-1 text-[11px] text-muted-foreground" data-testid="inbox-reply-attachments-note">
                        {t("attachEachSeparate", { count: attachments.length })}
                      </p>
                    )}
                  </div>
                )}
                {/* An answer to an Instagram comment: where it goes, in words (owner, 2026-11-16 — Direct by
                    default, publicly under the post on request). Direct Meta would refuse is locked, and the
                    line under it says why instead of a silently dead button. */}
                {replyComment && (
                  <div className="mb-2" data-testid="inbox-comment-reply">
                    <div className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-0.5">
                      {replyComment.directLocked ? (
                        <span data-testid="inbox-comment-mode-direct-locked" className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold text-muted-foreground/60">
                          <Lock className="h-3 w-3" aria-hidden="true" /> {t("commentModeDirect")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          data-testid="inbox-comment-mode-direct"
                          aria-pressed={commentReplyMode === "direct"}
                          onClick={() => setCommentMode("direct")}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors",
                            commentReplyMode === "direct" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <Mail className="h-3 w-3" aria-hidden="true" /> {t("commentModeDirect")}
                          <span className="font-normal text-muted-foreground">· {t("commentModeDirectHint")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid="inbox-comment-mode-public"
                        aria-pressed={commentReplyMode === "public"}
                        onClick={() => { setCommentMode("public"); setAskPublicReply(false) }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors",
                          commentReplyMode === "public" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Globe className="h-3 w-3" aria-hidden="true" /> {t("commentModePublic")}
                        <span className="font-normal text-muted-foreground">· {t("commentModePublicHint")}</span>
                      </button>
                    </div>
                    {replyComment.directLocked ? (
                      <p className="mt-1 text-[11px] text-muted-foreground" data-testid="inbox-comment-reply-target">
                        {replyComment.lockReason === "spent" ? t("commentDirectSpent") : t("commentDirectLocked")}
                        {!commentReplyMode && <span className="font-semibold text-foreground"> {t("commentPickPublic")}</span>}
                      </p>
                    ) : (
                      <p className="mt-1 truncate text-[11px] text-muted-foreground" data-testid="inbox-comment-reply-target">
                        {t("commentReplyingTo", { text: replyComment.text })}
                      </p>
                    )}
                    {askPublicReply && !commentReplyMode && (
                      <div className="mt-2 rounded-md border border-orange-300 bg-orange-50 px-3 py-2 dark:border-orange-800 dark:bg-orange-900/20" data-testid="inbox-comment-ask-public">
                        <p className="text-xs font-medium text-foreground">{t("commentAskPublic")}</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            className="h-7 px-3 text-xs"
                            data-testid="inbox-comment-ask-public-send"
                            disabled={sending}
                            onClick={() => { setCommentMode("public"); void handleSend(true) }}
                          >
                            {t("commentAskPublicSend")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-3 text-xs"
                            data-testid="inbox-comment-ask-public-cancel"
                            onClick={() => setAskPublicReply(false)}
                          >
                            {t("commentAskPublicCancel")}
                          </Button>
                        </div>
                      </div>
                    )}
                    {showNoPhoto && (
                      <p role="alert" className="mt-1 rounded-md bg-amber-100 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" data-testid="inbox-comment-no-photo">
                        {filesBarred === "private" ? t("commentPhotoPrivate") : t("commentPhotoPublic")}
                        {attachments.length > 0 && <> {t("commentPhotoRemove")}</>}
                      </p>
                    )}
                    {/* The no-photo line already says «once, text only»: one amber line, not two. */}
                    {replyComment.onlyOneDirect && commentReplyMode === "direct" && !showNoPhoto && (
                      <p className="mt-1 rounded-md bg-amber-100 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300" data-testid="inbox-comment-direct-only-one">
                        {t("commentDirectOnlyOne")}
                      </p>
                    )}
                  </div>
                )}
                {/* What this reply answers, and whether it corrects one of ours (lib/inbox/message-quote).
                    A correction sends new words QUOTING the wrong ones — no Meta API rewrites a message
                    already on the customer's phone, and the line says so rather than implying otherwise. */}
                {quoting && composerTab === "reply" && (
                  <div className="mb-2 flex items-start gap-2 rounded-md border-l-2 border-primary/60 bg-muted px-2.5 py-1.5" data-testid="inbox-quote-strip">
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-foreground">
                        {quoting.correction ? t("correctionComposing") : t("replyingToMessage")}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">{quoting.preview || "…"}</div>
                      {quoting.correction && (
                        <div className="text-[10px] text-muted-foreground">{t("correctionHint")}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid="inbox-quote-cancel"
                      aria-label={tc("cancel")}
                      onClick={() => setQuoting(null)}
                      className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
                {/* Mode banner — make reply-vs-internal UNMISTAKABLE so an internal message can never be
                    sent to the customer by accident. The amber fill stays for internal notes (safety cue);
                    the reply hint is a quiet text line so the default mode adds no visual weight. */}
                <div className={cn(
                  "mb-2 flex items-center gap-1.5 text-[11px]",
                  composerTab === "note"
                    ? "rounded-md bg-amber-100 px-2.5 py-1 font-semibold text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                    : "px-0.5 text-muted-foreground/80",
                )}>
                  {composerTab === "note" ? t("teamBannerInternal") : t("replyGoesToContact")}
                </div>
                <div ref={composerRef} className="relative">
                  {/* Input on its OWN full-width row — keeps it usable in the narrow 4-zone
                      thread column (previously it shared a row with the channel select + 4
                      icons and collapsed to ~5 chars). Controls live in the toolbar below.
                      Several lines, growing with the text (fitReplyBox): Enter sends,
                      Shift+Enter starts a new line. */}
                  <textarea
                    ref={replyInputRef}
                    rows={1}
                    data-testid="inbox-reply-box"
                    placeholder={composerTab === "note" ? t("addNote") : t("typeMessage")}
                    value={replyText}
                    onChange={(e) => {
                      const v = e.target.value
                      setReplyText(v)
                      // @-mention autocomplete — only in the internal/team tab; track the trailing "@<query>".
                      setMentionQuery(composerTab === "note" ? (v.match(/@([^\s@]*)$/)?.[1] ?? null) : null)
                      // E3.1b — "/" snippet typeahead — only in the contact-reply tab; track trailing "/<query>".
                      setSnippetQuery(composerTab !== "note" ? (v.match(/(?:^|\s)\/([^\s/]*)$/)?.[1] ?? null) : null)
                    }}
                    onPaste={(e) => {
                      // A picture on the clipboard (a screenshot, «Copy image») joins the files, as if
                      // picked with the paperclip; a paste with text in it stays text (pastedImage).
                      if (composerTab === "note") return
                      const image = pastedImage(e.clipboardData)
                      if (!image) return
                      e.preventDefault()
                      if (!ATTACH_CHANNELS.has(replyChannel)) {
                        setSendError(t("attachWaTgOnly"))
                        return
                      }
                      if (filesBarred) { setPhotoRefused(true); return }
                      void handleAttach([image])
                    }}
                    onKeyDown={(e) => {
                      // Shift+Enter is a new line; so is Enter while an input method is composing a word.
                      if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return
                      // Plain Enter never adds a line: it sends, or does nothing while a picker is open.
                      e.preventDefault()
                      if (mentionQuery !== null) return // let the @-dropdown handle selection; don't send mid-mention
                      if (snippetQuery !== null) return // snippet picker open — don't send the raw "/query"
                      if (composerTab === "note") addNote(replyText)
                      else handleSend()
                    }}
                    className={cn(
                      "block min-h-9 max-h-[min(40vh,20rem)] w-full resize-none overflow-y-auto rounded-lg border border-input bg-card px-3 py-2 text-base leading-5 transition-[border-color,box-shadow] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/20 focus-visible:border-primary/40 md:text-sm md:leading-5",
                      composerTab === "note" && "bg-amber-50 dark:bg-amber-900/15",
                    )}
                  />
                  {/* @-mention dropdown — pick a colleague to ping inside the internal/team note. */}
                  {composerTab === "note" && mentionQuery !== null && (() => {
                    const q = mentionQuery.toLowerCase()
                    const matches = agents.filter((a) => (a.name || a.id).toLowerCase().includes(q)).slice(0, 6)
                    if (!matches.length) return null
                    return (
                      <div className="absolute bottom-full left-0 mb-1 z-20 w-56 max-h-48 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
                        <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-muted-foreground/70">{t("participants")}</div>
                        {matches.map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => {
                              const nm = a.name || a.id
                              setReplyText((prev) => prev.replace(/@[^\s@]*$/, `@${nm} `))
                              setMentionedUserIds((prev) => (prev.includes(a.id) ? prev : [...prev, a.id]))
                              setMentionQuery(null)
                              replyInputRef.current?.focus()
                            }}
                            className="w-full text-left rounded-md px-2.5 py-1.5 text-xs hover:bg-muted truncate flex items-center gap-1.5"
                          >
                            <span className={cn("h-5 w-5 rounded-full flex items-center justify-center text-[9px] font-semibold text-white shrink-0", avatarTint(a.name || a.id))}>{initials(a.name || a.id)}</span>
                            <span className="truncate">@{a.name || a.id}</span>
                          </button>
                        ))}
                      </div>
                    )
                  })()}
                  {/* E3.1b — "/" snippet picker: filtered by the trailing /<query>; {{vars}} filled on pick. */}
                  {composerTab !== "note" && snippetQuery !== null && (() => {
                    const q = snippetQuery.toLowerCase()
                    const matches = snippets
                      .filter((s) => s.shortcut.toLowerCase().includes(q) || s.title.toLowerCase().includes(q))
                      .slice(0, 6)
                    if (!matches.length) return null
                    return (
                      <div className="absolute bottom-full left-0 mb-1 z-20 w-72 max-h-56 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
                        <div className="px-2.5 py-1 text-[10px] uppercase tracking-wide text-muted-foreground/70">{t("quickReplies")}</div>
                        {matches.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => applySnippet(s)}
                            className="w-full text-left rounded-md px-2.5 py-1.5 hover:bg-muted"
                          >
                            <div className="text-xs font-medium truncate flex items-center gap-1.5">
                              <span className="text-primary">/{s.shortcut}</span>
                              <span className="truncate text-foreground">{s.title}</span>
                            </div>
                            <div className="text-[11px] text-muted-foreground truncate">{s.body}</div>
                          </button>
                        ))}
                      </div>
                    )
                  })()}
                  {/* On a phone the row takes a second line: with the buttons said in words there is no width at
                      which the channel, the buttons and «send» all fit in one. */}
                  <div className="mt-2 flex flex-wrap items-center gap-1">
                    {composerTab !== "note" && (
                      // Only this customer's own channels; a reply goes through that channel's conversation.
                      <select
                        data-testid="inbox-reply-target"
                        value={customerThread.replyTarget?.key ?? ""}
                        onChange={(e) => {
                          const target = customerThread.replyTargets.find((x) => x.key === e.target.value)
                          if (!target) return
                          customerThread.setReplyTargetKey(target.key)
                          setReplyChannel(target.channel)
                        }}
                        className="h-9 min-w-0 max-w-full rounded-md border bg-background px-2 text-xs"
                      >
                        {customerThread.replyTargets.map((target) => {
                          // Two accounts of one platform (two Instagram pages): say which one.
                          const twin = customerThread.replyTargets.filter((x) => x.channel === target.channel).length > 1
                          const account = twin ? channelAccounts.find((a) => a.id === target.channelConfigId) : undefined
                          const detail = twin ? (account?.name || account?.number || target.customerHandle) : null
                          return (
                            <option key={target.key} value={target.key}>
                              {detail ? `${channelLabel(target.channel)} · ${detail}` : channelLabel(target.channel)}
                            </option>
                          )
                        })}
                      </select>
                    )}
                    {/* Media SEND (Slice 3c) — attach a file (WhatsApp, Telegram, Instagram, Facebook) → upload → chip → send. */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      accept="image/*,video/mp4,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.txt,.csv"
                      multiple
                      onChange={(e) => void handleAttach(Array.from(e.target.files ?? []))}
                    />
                    <button
                      type="button"
                      disabled={uploading || !ATTACH_CHANNELS.has(replyChannel)}
                      title={ATTACH_CHANNELS.has(replyChannel) ? t("attach") : t("attachWaTgOnly")}
                      onClick={() => { if (filesBarred) { setPhotoRefused(true); return } fileInputRef.current?.click() }}
                      className={cn(
                        "p-1.5 rounded-md text-muted-foreground",
                        ATTACH_CHANNELS.has(replyChannel) && !uploading
                          ? "hover:bg-muted"
                          : "opacity-40 cursor-not-allowed",
                      )}
                    >
                      {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      title={t("emoji")}
                      onClick={() => { setShowEmoji((s) => !s); setShowQuickReplies(false) }}
                      className={cn("p-1.5 rounded-md hover:bg-muted text-muted-foreground", showEmoji && "bg-muted text-foreground")}
                    >
                      <Smile className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      title={quickReplies.length ? t("quickReplies") : t("noQuickReplies")}
                      disabled={!quickReplies.length}
                      onClick={() => { setShowQuickReplies((s) => !s); setShowEmoji(false) }}
                      className={cn(
                        "p-1.5 rounded-md text-muted-foreground",
                        quickReplies.length ? "hover:bg-muted" : "opacity-40 cursor-not-allowed",
                        showQuickReplies && "bg-muted text-foreground",
                      )}
                    >
                      <Zap className="h-4 w-4" />
                    </button>
                    {/* Outside Meta's 24 hours only an approved template goes. With words, not an icon:
                        this is the one way to answer a customer the CRM would otherwise refuse. */}
                    {composerTab !== "note" && replyChannel === "whatsapp" && replyConversationId && (
                      <button
                        type="button"
                        data-testid="inbox-template-open"
                        title={t("templateDialogTitle")}
                        onClick={() => { setShowEmoji(false); setShowQuickReplies(false); setTemplateDialog(true) }}
                        className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {t("templateButton")}
                      </button>
                    )}
                    {/* With words, not an icon: the company's ready files are what an operator looks for by name. */}
                    {composerTab !== "note" && MATERIAL_REPLY_CHANNELS.has(replyChannel) && !filesBarred && (
                      <button
                        type="button"
                        data-testid="inbox-materials-open"
                        title={tm("pickTitle")}
                        onClick={() => { setShowEmoji(false); setShowQuickReplies(false); setMaterialDialog(true) }}
                        className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {tm("pickButton")}
                      </button>
                    )}
                    {/* E3.2 — AI Assist (reply tab only): rewrite/shorten/polite/translate/suggest. */}
                    {composerTab !== "note" && (
                      <div className="relative">
                        <button
                          type="button"
                          title={t("aiSuggest")}
                          disabled={aiAssisting}
                          data-testid="inbox-ai-assist"
                          // Nothing typed: the only thing to do is suggest a reply, so the button does it
                          // at once. The menu (rewrite/shorten/polite/translate) is for typed text
                          // (owner 2026-11-29: «для чего другие оставил, которые не активные»).
                          onClick={() => {
                            setShowEmoji(false); setShowQuickReplies(false)
                            if (!replyText.trim()) { setShowAiAssist(false); void assistCompose("suggest"); return }
                            setShowAiAssist((s) => !s)
                          }}
                          className={cn(
                            "p-1.5 rounded-md text-muted-foreground hover:bg-muted",
                            showAiAssist && "bg-muted text-foreground",
                            aiAssisting && "opacity-60 cursor-wait",
                          )}
                        >
                          {aiAssisting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                        </button>
                        {showAiAssist && (
                          <div className="absolute bottom-full left-0 mb-2 z-10 w-44 rounded-lg border bg-popover p-1 shadow-lg">
                            {AI_ASSIST_ORDER.map((a) => (
                              <button
                                key={a}
                                type="button"
                                data-testid={`inbox-ai-assist-${a}`}
                                onClick={() => assistCompose(a)}
                                className="w-full text-left rounded-md px-2.5 py-1.5 text-xs hover:bg-muted flex items-center gap-2"
                              >
                                <Sparkles className="h-3 w-3 text-muted-foreground shrink-0" />
                                {AI_ASSIST_LABELS[a][(locale as "en" | "ru" | "az")] ?? AI_ASSIST_LABELS[a].en}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                    <div className="flex-1" />
                    <Button
                      size="icon"
                      className="ml-auto h-9 w-9 shrink-0"
                      data-testid="inbox-send"
                      onClick={() => (composerTab === "note" ? addNote(replyText) : handleSend())}
                      disabled={composerTab === "note" ? (noteSaving || !replyText.trim()) : (sending || sendDeliveryUnknown || (replyChannel === "whatsapp" && selectedConvo.whatsappReplyBlocked) || (!replyText.trim() && attachments.length === 0))}
                    >
                      {(composerTab === "note" ? noteSaving : sending) ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    </Button>
                  </div>

                  {/* Emoji popover */}
                  {showEmoji && (
                    <div className="absolute bottom-full right-0 mb-2 z-10 w-64 rounded-lg border bg-popover p-2 shadow-lg">
                      <div className="grid grid-cols-8 gap-0.5">
                        {EMOJI.map((e) => (
                          <button key={e} type="button" aria-label={`Insert ${e}`} title={`Insert ${e}`} onClick={() => insertIntoReply(e)} className="h-7 w-7 rounded hover:bg-muted text-lg leading-none">
                            {e}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quick-replies popover */}
                  {showQuickReplies && quickReplies.length > 0 && (
                    <div className="absolute bottom-full right-0 mb-2 z-10 w-72 max-h-64 overflow-y-auto rounded-lg border bg-popover p-1 shadow-lg">
                      {quickReplies.map((q) => (
                        <button key={q.id} type="button" onClick={() => insertIntoReply(q.text)} className="w-full text-left rounded-md px-2.5 py-2 hover:bg-muted">
                          <div className="text-xs font-medium truncate">{q.name}</div>
                          <div className="text-[11px] text-muted-foreground truncate">{q.text}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center text-muted-foreground">
              <InboxIcon className="h-12 w-12 mx-auto mb-3 opacity-20" />
              <p className="font-medium">{t("selectConversation")}</p>
              <p className="text-xs mt-1">{t("pickFromList")}</p>
            </div>
          </div>
        )}
      </section>

      {/* ─────────── ZONE 4 · Customer context panel ───────────
          A column beside the conversation where the inbox has room for it
          (inbox-columns.ts); narrower, closed by default, and the avatar in the
          thread header opens it over the right edge of the conversation. */}
      {contactPanelVisible && selectedConvo && (
      <aside
        ref={contactPanelRef}
        id="inbox-contact-panel"
        aria-label={t("contactPanelLabel")}
        data-testid="inbox-contact-panel"
        data-panel-mode={contactPanelBeside ? "column" : "overlay"}
        className={cn(
          "flex w-72 flex-col bg-card",
          contactPanelBeside
            ? "shrink-0"
            : "absolute inset-y-0 right-0 z-30 max-w-[calc(100%-2.5rem)] border-l border-border/60 shadow-2xl",
        )}
      >
          <div className="flex-1 space-y-2.5 overflow-y-auto bg-muted/30 p-3" data-testid="inbox-customer-panel-cards">
            {(() => {
              const phone = conversationPhone(selectedConvo)
              const whatsappThread = isWhatsAppConversation(selectedConvo)
              const scid = selectedConvo.socialConversationId ?? null
              const panelData = conversationPanel.data
              // The customer a meeting or a reminder is about: the CRM contact, else the lead this
              // conversation already became.
              const panelClient = selectedConvo.contactId
                ? { type: "contact" as const, id: selectedConvo.contactId }
                : selectedConvo.linkedLead
                  ? { type: "lead" as const, id: selectedConvo.linkedLead.id }
                  : null
              const phoneControl = phone && whatsappThread && scid ? (
                <WhatsAppOutboundCallControl
                  conversationId={scid}
                  headers={headers}
                  locale={locale}
                  className="h-6 w-6 shrink-0 rounded-md border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 hover:text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/25 dark:text-amber-300 dark:hover:bg-amber-950/40"
                  onChanged={async () => {
                    await loadConversationCalls(scid)
                    await fetchInbox()
                    setThreadTab("calls")
                  }}
                  onStatus={(message, tone) => {
                    setCallError(message)
                    setCallNoticeTone(tone)
                  }}
                />
              ) : phone ? (
                <ClickToCallButton
                  phone={phone}
                  contactId={selectedConvo.contactId ?? undefined}
                  contactName={selectedConvo.contactName}
                  conversationId={scid ?? undefined}
                  label={callText.call}
                  className="h-6 w-6 shrink-0 rounded-md border border-emerald-200 bg-emerald-50 p-0 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/40 dark:bg-emerald-950/25 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                  onStarted={() => {
                    setCallNoticeTone("success")
                    setCallError(callText.callStarted)
                    void loadConversationCalls(scid)
                  }}
                  onError={(error) => {
                    setCallNoticeTone("error")
                    setCallError(formatCallCopy(callText.callFailed, { error }))
                  }}
                />
              ) : null
              const autoReply = panelData?.autoReply
              const offWhen = autoReply?.offAt
                ? formatDate(new Date(autoReply.offAt), locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
                : ""
              return (
                <>
                  <CustomerCard
                    name={selectedConvo.contactName}
                    initials={initials(selectedConvo.contactName)}
                    tintClass={avatarTint(selectedConvo.contactName)}
                    stageLabel={selectedConvo.contactLifecycleStage ? formatLifecycleStage(selectedConvo.contactLifecycleStage, locale) : null}
                    since={panelData?.since ?? (seen ? seen.first.toISOString() : null)}
                    channels={panelData?.channels ?? selectedConvo.channels}
                    phone={phone}
                    phoneControl={phoneControl ? <span ref={panelCallControlRef} className="inline-flex items-center gap-1 [&_select]:h-6 [&_select]:max-w-[7rem] [&_select]:text-[10px]">{phoneControl}</span> : null}
                    email={selectedConvo.contactEmail}
                    handle={customerChannelAddress}
                    language={panelData?.language ?? null}
                    crmHref={selectedConvo.contactId ? `/contacts/${selectedConvo.contactId}` : null}
                  />

                  <QuickActions
                    call={phoneControl
                      ? { enabled: true, hint: tp("hintCall", { phone: phone ?? "" }), run: () => panelCallControlRef.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.click() }
                      : { enabled: false, hint: tp("hintCallNoPhone") }}
                    assign={scid
                      ? { enabled: true, hint: tp("hintAssign"), agents, assignedTo: selectedConvo.assignedTo ?? null, onAssign: (userId) => { void setConvAssign(userId) } }
                      : { enabled: false, hint: tp("hintNeedsThread"), agents, assignedTo: null, onAssign: () => {} }}
                    tag={scid
                      ? { enabled: true, hint: tp("hintTag"), run: () => { setShowAddConvLabel(true); window.setTimeout(() => panelLabelInputRef.current?.focus(), 0) } }
                      : { enabled: false, hint: tp("hintNeedsThread") }}
                    note={scid
                      ? { enabled: true, hint: tp("hintNote"), run: () => panelNoteInputRef.current?.focus() }
                      : { enabled: false, hint: tp("hintNeedsThread") }}
                    meeting={!panelClient
                      ? { enabled: false, hint: tp("hintNeedsCustomer") }
                      : !canBookMeetings
                        ? { enabled: false, hint: tp("hintMeetingNoAccess") }
                        : { enabled: true, hint: tp("hintMeeting"), run: () => setPanelMeetingOpen(true) }}
                    deal={!selectedConvo.contactId
                      ? { enabled: false, hint: tp("hintDealNoContact") }
                      : !canWriteDeals
                        ? { enabled: false, hint: tp("hintDealNoAccess") }
                        : { enabled: true, hint: tp("hintDeal"), run: () => setPanelDealOpen(true) }}
                    template={{
                      enabled: quickReplies.length > 0,
                      hint: quickReplies.length > 0 ? tp("hintTemplate") : tp("hintTemplateNone"),
                      replies: quickReplies.map((reply) => ({ label: reply.name, text: reply.text })),
                      onInsert: insertIntoReply,
                    }}
                    ai={!scid
                      ? { enabled: false, hint: tp("hintNeedsThread"), off: false, saving: false, onToggle: () => {} }
                      : {
                          enabled: Boolean(autoReply),
                          hint: !autoReply
                            ? tp("aiLoading")
                            : autoReply.off
                              ? tp("hintAiOff", { name: autoReply.offByName || tp("someone"), when: offWhen })
                              : autoReply.channelAi ? tp("hintAiOn") : tp("hintAiOnChannelOff"),
                          off: Boolean(autoReply?.off),
                          saving: conversationPanel.saving,
                          onToggle: () => {
                            if (!autoReply) return
                            const turnOn = autoReply.off
                            void conversationPanel.setAutoReply(turnOn).then((ok) => {
                              if (!ok) toast.error(tp("aiSwitchFailed"))
                              else toast.success(turnOn ? tp("aiSwitchedOn") : tp("aiSwitchedOff"))
                            })
                          },
                        }}
                  />

                  {panelData ? <JourneyCard journey={panelData.journey} contactId={selectedConvo.contactId ?? null} /> : null}

                  {selectedConvo.contactId && canReadDeals ? (
                    <DealCard contactId={selectedConvo.contactId} headers={headers} refreshKey={panelRefresh} />
                  ) : null}

                  {/* «Etiketlər və qeyd» — the customer's tags, the conversation's labels and the team's
                      notes in one card (owner-approved mock-up, 2026-11-15). */}
                  {(scid || selectedConvo.contactId) ? (
                    <PanelCard title={tp("tagsNoteTitle")} testId="inbox-panel-tags-note" className="space-y-2">
                      {selectedConvo.contactId ? (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {tagsLoading && contactTags.length === 0 && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground/50" />}
                            {contactTags.map((tag) => (
                              <span key={`c-${tag}`} className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-medium text-primary">
                                {tag}
                                <button type="button" onClick={() => removeTag(tag)} aria-label={`Remove tag ${tag}`} className="hover:text-primary/60">
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                            {!showAddContactTag ? (
                              <Hint text={t("tagsApply")} side="bottom">
                                <button type="button" onClick={() => setShowAddContactTag(true)} className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground">
                                  <Plus className="h-3 w-3" />
                                  {t("addTagAria")}
                                </button>
                              </Hint>
                            ) : null}
                          </div>
                          {showAddContactTag ? (
                            <div className="flex items-center gap-1.5">
                              <Input
                                autoFocus
                                value={tagInput}
                                onChange={(e) => setTagInput(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && addTag()}
                                placeholder={t("addTag")}
                                aria-label={t("addTagAria")}
                                className="h-7 text-xs"
                              />
                              {tagSaving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {scid ? (
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(selectedConvo.conversationTags ?? []).map((tag) => (
                              <span key={`v-${tag}`} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10.5px] text-foreground/80">
                                {tag}
                                <button type="button" onClick={() => removeConversationTag(tag)} aria-label={`Remove conversation label ${tag}`} className="text-muted-foreground hover:text-foreground">
                                  <X className="h-3 w-3" />
                                </button>
                              </span>
                            ))}
                            {!showAddConvLabel ? (
                              <button type="button" onClick={() => { setShowAddConvLabel(true); window.setTimeout(() => panelLabelInputRef.current?.focus(), 0) }} className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground">
                                <Plus className="h-3 w-3" />
                                {n3Text.addConversationLabel}
                              </button>
                            ) : null}
                          </div>
                          {showAddConvLabel ? (
                            <div className="flex items-center gap-1.5">
                              <Input
                                ref={panelLabelInputRef}
                                autoFocus
                                value={conversationTagInput}
                                onChange={(e) => setConversationTagInput(e.target.value)}
                                onKeyDown={(e) => e.key === "Enter" && addConversationTag()}
                                placeholder={n3Text.addConversationLabel}
                                aria-label={n3Text.addConversationLabel}
                                className="h-7 text-xs"
                              />
                              {conversationTagSaving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {scid ? (
                        <div className="space-y-1.5">
                          {notes.map((n) => (
                            <div key={n.id} className="rounded-[10px] border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-100">
                              <p className="whitespace-pre-wrap break-words text-[11.5px] leading-snug">{n.body}</p>
                              <p className="mt-0.5 text-[10px] font-semibold text-amber-700/90 dark:text-amber-300/80">
                                {n.authorName || t("agent")} · {formatDate(new Date(n.createdAt), locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                              </p>
                            </div>
                          ))}
                          <div className="flex items-center gap-1.5">
                            <Input
                              ref={panelNoteInputRef}
                              value={noteInput}
                              onChange={(e) => setNoteInput(e.target.value)}
                              onKeyDown={(e) => e.key === "Enter" && addNote()}
                              placeholder={t("addNote")}
                              aria-label={t("addNoteAria")}
                              className="h-7 text-xs"
                            />
                            {noteSaving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
                          </div>
                          <p className="text-[10px] text-muted-foreground/60">{t("notePrivate")}</p>
                        </div>
                      ) : null}
                    </PanelCard>
                  ) : null}

                  {panelClient && canWriteTasks ? (
                    <ReminderCard related={panelClient} headers={headers} userId={myUserId} refreshKey={panelRefresh} />
                  ) : null}

                  {/* «AI nəyi xatırlayır» — what the AI reads when it answers this customer, and «Yaddaşı sil».
                      Draws itself only where the company's AI remembers its customers. */}
                  <AiMemoryCard
                    conversationId={selectedConvo.socialConversationId}
                    threadConversationIds={customerThread.conversationIds}
                    headers={headers}
                    refreshKey={panelRefresh}
                  />

                </>
              )
            })()}

            <Section title={customerStageText.title}>
              {selectedConvo.socialConversationId ? (
                <div className="space-y-2">
                  {Array.isArray(selectedConvo.salesCallOutcomes) && selectedConvo.salesCallOutcomes.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5 rounded-md border bg-muted/20 p-2">
                      {selectedConvo.salesCallOutcomes.map((stage: string) => (
                        <span key={stage} className="rounded-full border border-primary/20 bg-primary/10 px-2 py-1 text-[11px] font-medium text-foreground">
                          {formatCustomerStage(stage, locale)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="flex min-h-9 items-center rounded-md border bg-muted/25 px-2 text-xs font-medium">
                      {selectedConvo.customerStage
                        ? formatCustomerStage(selectedConvo.customerStage, locale)
                        : customerStageText.unclassified}
                    </div>
                  )}
                  {selectedConvo.customerStageSource && (
                    <p className="text-[10px] text-muted-foreground">
                      {selectedConvo.customerStageSource === "agent"
                        ? customerStageText.sourceAgent
                        : selectedConvo.customerStageSource === "lead"
                          ? customerStageText.sourceLead
                        : selectedConvo.customerStageSource === "ai"
                          ? customerStageText.sourceAi
                          : selectedConvo.customerStageSource === "backfill"
                            ? customerStageText.sourceBackfill
                            : customerStageText.sourceSystem}
                      {selectedConvo.customerStageConfidence != null
                        ? ` · ${Math.round(selectedConvo.customerStageConfidence * 100)}%`
                        : ""}
                    </p>
                  )}
                  {selectedConvo.aiSuggestedCustomerStage
                    && selectedConvo.aiSuggestedCustomerStage !== selectedConvo.customerStage && (
                    <div className="w-full rounded-md border border-violet-200 bg-violet-50 px-2.5 py-2 text-left text-[11px] text-violet-800 dark:border-violet-900/50 dark:bg-violet-950/25 dark:text-violet-200">
                      <span className="font-medium">{customerStageText.aiSuggestion}: </span>
                      {formatCustomerStage(selectedConvo.aiSuggestedCustomerStage, locale)}
                      {selectedConvo.aiCustomerStageConfidence != null
                        ? ` · ${Math.round(selectedConvo.aiCustomerStageConfidence * 100)}%`
                        : ""}
                      {selectedConvo.aiCustomerStageReason && (
                        <span className="mt-1 block text-violet-700/80 dark:text-violet-300/80">
                          {selectedConvo.aiCustomerStageReason}
                        </span>
                      )}
                    </div>
                  )}
                  {selectedConvo.customerStageReason && (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">{selectedConvo.customerStageReason}</p>
                  )}
                  {selectedConvo.linkedLead ? (
                    <div className="mt-1 rounded-lg border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/25">
                      <p className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        {t("linkedLeadCreated")}
                      </p>
                      <p className="mt-1 text-xs text-emerald-800/80 dark:text-emerald-300/80">
                        {tc("assignee")}: {selectedConvo.linkedLead.assignedToName || tc("unassigned")}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-2 w-full justify-center"
                        onClick={() => router.push(`/leads/${selectedConvo.linkedLead!.id}`)}
                      >
                        {t("linkedLeadOpen")}
                      </Button>
                    </div>
                  ) : (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        className="mt-1 w-full justify-center gap-2"
                        disabled={statusSaving}
                        onClick={openLeadConversion}
                      >
                        <UserPlus className="h-4 w-4" />
                        {t("leadHandoffAction")}
                      </Button>
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {t("leadHandoffHint")}
                      </p>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{customerStageText.unclassified}</p>
              )}
            </Section>

            <Section title={t("details")}>
              <Detail icon={User} label={n3Text.lifecycle} value={formatLifecycleStage(selectedConvo.contactLifecycleStage, locale)} />
              {(selectedConvo.closeOutcome === "won" || selectedConvo.closeOutcome === "lost") && (
                <Detail icon={Check} label={t("closeOutcomeLabel")} value={t(`closeOutcome.${selectedConvo.closeOutcome}`)} />
              )}
              <Detail icon={Hash} label={t("messagesCount")} value={String(selectedConvo.messageCount)} />
              {seen && <Detail icon={Eye} label={t("lastSeen")} value={formatDate(seen.last, locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} />}
              {seen && <Detail icon={CalendarClock} label={t("firstSeen")} value={formatDate(seen.first, locale, { day: "numeric", month: "short", year: "numeric" })} />}
            </Section>

            {/* Which of our accounts this thread reached, and which address the customer writes
                from. A workspace can hold three WhatsApp numbers and several Meta pages at once, and
                one of them may be a coexistence number the automation deliberately stays off — so
                «WhatsApp» alone did not say what the operator is looking at (owner, 2026-11-10). */}
            <Section title={t("channels")}>
              <div className="flex flex-wrap gap-1.5">
                {selectedConvo.channels.map((ch) => (
                  <span key={ch} className={cn("inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs", channelColor(ch))}>
                    <ChannelIcon channel={ch} className="h-3 w-3" /> {channelLabel(ch)}
                  </span>
                ))}
              </div>
              {accountLine && <Detail icon={InboxIcon} label={t("arrivedAt")} value={accountLine} wrap />}
              {customerChannelAddress && <Detail icon={AtSign} label={t("writesFrom")} value={customerChannelAddress} wrap />}
            </Section>

            {/* Which ad brought this chat. Shown only when Meta told us, so a
                conversation that came on its own carries no empty row. */}
            {selectedConvo.adReferralAt ? (
              <Section title={t("fromAd")}>
                <div className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary">
                  <Megaphone className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{selectedConvo.adHeadline || (selectedConvo.adSourceId ? `#${selectedConvo.adSourceId}` : t("fromAdUnnamed"))}</span>
                </div>
                {/* The ad's picture — the product the chat is about (Messenger / Direct ads). */}
                {typeof selectedConvo.adImageUrl === "string" && selectedConvo.adImageUrl ? (
                  <div className="mt-2"><MessagePhoto src={selectedConvo.adImageUrl} title={selectedConvo.adHeadline || t("fromAd")} /></div>
                ) : null}
              </Section>
            ) : null}

            {selectedConvo.socialConversationId && (callsLoading || conversationCalls.length > 0) && (
            <Section title={callText.calls}>
                <div className="space-y-2">
                  {callsLoading && conversationCalls.length === 0 && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground/50" />}
                  {conversationCalls.map((call) => {
                    const diagnostics = callDiagnosticLines(call, 2)
                    return (
                      <div key={call.id} className="rounded-md border bg-muted/25 px-2.5 py-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium truncate">{call.toNumber || call.fromNumber}</span>
                          <span className={cn(
                            "rounded-full px-1.5 py-0.5 text-[10px]",
                            callStatusClass(call.status),
                          )}>
                            {callStatusWord(call.status, locale)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[10px] text-muted-foreground/60">
                          {formatDate(new Date(call.createdAt), locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                        </p>
                        <p className="mt-0.5 text-[11px] text-muted-foreground" data-testid="call-side-summary">{callSummaryLine(call, locale, callTime)}</p>
                        {diagnostics.length > 0 && (call.provider === "whatsapp" ? (
                          <details className="mt-1 text-[10px] leading-4 text-muted-foreground">
                            <summary className="cursor-pointer select-none hover:text-foreground">{callText.technicalDetails}</summary>
                            <div className="mt-1 rounded bg-background/65 px-1.5 py-1">
                              {diagnostics.map((line, index) => (
                                <div key={`${call.id}-side-diag-${index}`} className="break-words">{line}</div>
                              ))}
                            </div>
                          </details>
                        ) : (
                          <div className="mt-1 rounded bg-background/65 px-1.5 py-1 text-[10px] leading-4 text-muted-foreground">
                            {diagnostics.map((line, index) => (
                              <div key={`${call.id}-side-diag-${index}`} className="break-words">{line}</div>
                            ))}
                          </div>
                        ))}
                        {(call.hasRecording || call.transcription || call.hasTranscription || call.insightsAt) && (
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                            {call.recordingPlaybackUrl ? <a href={call.recordingPlaybackUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{callText.recording}</a> : null}
                            {call.transcription || call.hasTranscription ? <a href={`/inbox/voip?call=${call.id}`} className="text-primary hover:underline">{callText.transcript}</a> : null}
                            {call.insightsAt ? <a href="/voip/insights" className="text-primary hover:underline">{callText.insights}</a> : null}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
            </Section>
            )}
            {(() => {
              const atts = extractAttachments(selectedConvo.messages)
              if (atts.length === 0) return null
              return (
                <Section title={t("attachments")}>
                  <div className="space-y-1.5">
                    {atts.map((a) => (
                      <a
                        key={a.id}
                        href={a.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5 hover:bg-muted text-xs"
                      >
                        {a.type === "image" ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img loading="lazy" decoding="async" src={a.url} alt="attachment" className="h-8 w-8 rounded object-cover shrink-0" />
                        ) : (
                          <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                        )}
                        <span className="flex-1 truncate capitalize">{a.type}</span>
                      </a>
                    ))}
                  </div>
                </Section>
              )
            })()}
          </div>
      </aside>
      )}
      {/* The panel's own forms open over the page, not inside the card: the card is its own
          stacking layer and would keep a dialog under the header. */}
      {selectedConvo && panelMeetingOpen && (selectedConvo.contactId || selectedConvo.linkedLead) ? (
        <MeetingDialog
          open={panelMeetingOpen}
          onOpenChange={setPanelMeetingOpen}
          client={{
            type: selectedConvo.contactId ? "contact" : "lead",
            id: selectedConvo.contactId || selectedConvo.linkedLead!.id,
            name: selectedConvo.contactName,
            phone: conversationPhone(selectedConvo) ?? "",
            email: selectedConvo.contactEmail,
          }}
        />
      ) : null}
      {selectedConvo?.contactId && panelDealOpen && orgId ? (
        <DealForm
          open={panelDealOpen}
          onOpenChange={setPanelDealOpen}
          orgId={String(orgId)}
          initialData={{ contactId: selectedConvo.contactId, name: selectedConvo.contactName }}
          onSaved={() => {
            setPanelDealOpen(false)
            setPanelRefresh((n) => n + 1)
            toast.success(tp("dealCreated"))
          }}
        />
      ) : null}
      <Dialog
        open={leadAssignmentOpen}
        onOpenChange={(open) => !statusSaving && setLeadAssignmentOpen(open)}
        widthClassName="max-w-4xl"
        maxHeightClassName="max-h-[92vh]"
      >
        <DialogHeader>
          <DialogTitle>{t("leadAssignmentTitle")}</DialogTitle>
          <DialogDescription>{t("leadAssignmentDescription")}</DialogDescription>
        </DialogHeader>
        <DialogContent className="space-y-5">
          {leadAssignmentLoading ? (
            <div className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t("leadAssignmentLoading")}
            </div>
          ) : !leadDraft ? (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
              {t("leadAssignmentLoadFailed")}
            </div>
          ) : (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-name">{t("leadFieldName")} *</Label>
                  <Input
                    id="inbox-lead-name"
                    value={leadDraft.contactName}
                    onChange={(event) => setLeadDraft({ ...leadDraft, contactName: event.target.value })}
                    aria-invalid={leadBlockers.includes("name") || undefined}
                  />
                  {leadBlockers.includes("name") ? (
                    <p className="text-xs text-destructive" data-lead-field-problem="name">{t("leadFieldNameMissing")}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-company">{t("leadFieldCompany")}</Label>
                  <Input
                    id="inbox-lead-company"
                    value={leadDraft.companyName}
                    onChange={(event) => setLeadDraft({ ...leadDraft, companyName: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-phone">{t("leadFieldPhone")} *</Label>
                  <Input
                    id="inbox-lead-phone"
                    value={leadDraft.phone}
                    onChange={(event) => setLeadDraft({ ...leadDraft, phone: event.target.value })}
                    placeholder="+994 ..."
                    aria-invalid={leadBlockers.includes("phone") || leadBlockers.includes("phoneInvalid") || undefined}
                  />
                  {leadBlockers.includes("phone") ? (
                    <p className="text-xs text-destructive" data-lead-field-problem="phone">{t("leadFieldPhoneMissing")}</p>
                  ) : leadBlockers.includes("phoneInvalid") ? (
                    <p className="text-xs text-destructive" data-lead-field-problem="phone">{t("leadFieldPhoneInvalid")}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-email">{t("leadFieldEmail")}</Label>
                  <Input
                    id="inbox-lead-email"
                    type="email"
                    value={leadDraft.email}
                    onChange={(event) => setLeadDraft({ ...leadDraft, email: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-whatsapp">WhatsApp</Label>
                  <Input
                    id="inbox-lead-whatsapp"
                    value={leadDraft.phoneWhatsApp}
                    onChange={(event) => setLeadDraft({ ...leadDraft, phoneWhatsApp: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-telegram">Telegram</Label>
                  <Input
                    id="inbox-lead-telegram"
                    value={leadDraft.telegramHandle}
                    onChange={(event) => setLeadDraft({ ...leadDraft, telegramHandle: event.target.value })}
                  />
                </div>
              </div>

              <div className="rounded-xl border bg-muted/20 p-4">
                <div className="grid gap-4 md:grid-cols-[180px_minmax(0,1fr)]">
                  <div className="space-y-1.5">
                    <Label>{t("leadFieldSource")}</Label>
                    <div className="flex h-10 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium">
                      <ChannelIcon channel={leadDraft.source} />
                      {channelLabel(leadDraft.source)}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="inbox-lead-source-detail">{t("leadFieldSourceDetail")}</Label>
                    <Input
                      id="inbox-lead-source-detail"
                      value={leadDraft.sourceDetail}
                      onChange={(event) => setLeadDraft({ ...leadDraft, sourceDetail: event.target.value })}
                    />
                  </div>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {t("leadSourceVerifiedHint")}
                </p>
                <div className="mt-4 space-y-1.5">
                  <Label htmlFor="inbox-lead-profile">{t("leadFieldProfile")}</Label>
                  <Input
                    id="inbox-lead-profile"
                    type="url"
                    value={leadDraft.sourceProfileUrl}
                    onChange={(event) => setLeadDraft({ ...leadDraft, sourceProfileUrl: event.target.value })}
                    placeholder="https://www.tiktok.com/@username"
                  />
                  <p className="text-xs text-muted-foreground">
                    {leadDraft.source === "web-chat"
                      ? t("leadProfileUnavailableWebChat")
                      : t("leadFieldProfileHint")}
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="inbox-lead-interest">{t("leadFieldInterest")}</Label>
                <Textarea
                  id="inbox-lead-interest"
                  value={leadDraft.interest}
                  onChange={(event) => setLeadDraft({ ...leadDraft, interest: event.target.value })}
                  rows={3}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-brand">{t("leadFieldBrand")}</Label>
                  <Input
                    id="inbox-lead-brand"
                    value={leadDraft.brand}
                    onChange={(event) => setLeadDraft({ ...leadDraft, brand: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-category">{t("leadFieldCategory")}</Label>
                  <Select
                    id="inbox-lead-category"
                    value={leadDraft.category}
                    onChange={(event) => setLeadDraft({ ...leadDraft, category: event.target.value })}
                  >
                    <option value="">{t("leadFieldNotSelected")}</option>
                    <option value="vip">VIP</option>
                    <option value="regular">Regular</option>
                    <option value="partner">Partner</option>
                    <option value="prospect">Prospect</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-priority">{t("leadFieldPriority")}</Label>
                  <Select
                    id="inbox-lead-priority"
                    value={leadDraft.priority}
                    onChange={(event) => setLeadDraft({
                      ...leadDraft,
                      priority: event.target.value as InboxLeadDraft["priority"],
                    })}
                  >
                    <option value="low">{t("leadPriorityLow")}</option>
                    <option value="medium">{t("leadPriorityMedium")}</option>
                    <option value="high">{t("leadPriorityHigh")}</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="inbox-lead-value">{t("leadFieldValue")}</Label>
                  <Input
                    id="inbox-lead-value"
                    type="number"
                    min="0"
                    value={leadDraft.estimatedValue}
                    onChange={(event) => setLeadDraft({ ...leadDraft, estimatedValue: event.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="inbox-lead-notes">{t("leadFieldNotes")}</Label>
                <Textarea
                  id="inbox-lead-notes"
                  value={leadDraft.notes}
                  onChange={(event) => setLeadDraft({ ...leadDraft, notes: event.target.value })}
                  rows={3}
                />
              </div>

              <LeadAssigneePicker
                candidates={leadAssignmentCandidates}
                standIns={leadStandIns}
                promotable={leadPromotable}
                value={leadAssigneeId}
                onChange={setLeadAssigneeId}
                onPromote={promoteToSeller}
              />
            </>
          )}
        </DialogContent>
        <DialogFooter className="flex-wrap items-center">
          {/* Why the button is off, in words: a grey button with no reason was the complaint. */}
          {leadBlockerText && !leadAssignmentLoading ? (
            <p className="mr-auto min-w-0 max-w-full text-xs text-amber-800 dark:text-amber-300" role="status" data-lead-blockers="">
              {leadBlockerText}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={statusSaving}
            onClick={() => setLeadAssignmentOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Hint text={leadAssignmentLoading ? "" : leadBlockerText} side="top" align="end" wrap>
            <Button
              type="button"
              disabled={leadAssignmentLoading || statusSaving || !leadDraft || leadBlockers.length > 0}
              onClick={convertConversationToLead}
            >
              {statusSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <UserPlus className="mr-2 h-4 w-4" />}
              {t("leadAssignmentConfirm")}
            </Button>
          </Hint>
        </DialogFooter>
      </Dialog>
    </div>
  )
}

/* ── Context-panel building blocks ── */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  // A card like the rest of the panel (customer-panel/panel-card), so the sections the mock-up
  // has no place for still sit in the same column, in the same hand.
  return (
    <PanelCard title={title}>
      <div className="space-y-2">{children}</div>
    </PanelCard>
  )
}

/**
 * `wrap` is for a value whose end is the point of it. A phone or a date is short and clipping it
 * costs nothing, but «LeadDrive WhatsApp Business · +994 10 531 30 65» — one of this workspace's own
 * channels — is the number the operator came here to read, and `truncate` ate exactly that half
 * (seen on the live screen, 2026-11-10). Such a row takes a second line instead.
 */
function Detail({ icon: Icon, label, value, wrap = false }: {
  icon: typeof Mail
  label: string
  value: string
  wrap?: boolean
}) {
  return (
    <div className={cn("flex gap-2 text-xs", wrap ? "items-start" : "items-center")}>
      <Icon className={cn("h-3.5 w-3.5 text-muted-foreground shrink-0", wrap && "mt-[1px]")} />
      <span className="text-muted-foreground w-20 shrink-0">{label}</span>
      <span className={cn("font-medium", wrap ? "min-w-0 break-words" : "truncate")} title={value}>{value}</span>
    </div>
  )
}

function PlaceholderSection({ icon: Icon, title, phase, hint }: { icon: typeof Mail; title: string; phase: string; hint: string }) {
  return (
    <div className="px-4 py-3 border-b">
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
          <Icon className="h-3 w-3" /> {title}
        </div>
        <span className="text-[9px] uppercase rounded bg-muted px-1 py-0.5 text-muted-foreground">{phase}</span>
      </div>
      <p className="text-xs text-muted-foreground/50">{hint}</p>
    </div>
  )
}
