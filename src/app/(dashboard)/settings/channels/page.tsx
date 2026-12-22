"use client"

import { SetupHelperInvite } from "@/components/setup-helper/setup-helper-invite"
import Link from "next/link"
import type { ComponentType, ReactNode } from "react"
import { Suspense, useCallback, useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { useSession } from "next-auth/react"
import {
  AtSign,
  ArrowLeft,
  BadgeCheck,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  CircleDot,
  Clock3,
  ExternalLink,
  Headphones,
  Mail,
  MessageCircle,
  MessagesSquare,
  Network,
  PauseCircle,
  Pencil,
  PhoneCall,
  PlayCircle,
  Radio,
  RotateCcw,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Unplug,
  Webhook,
} from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ChannelConfigForm } from "@/components/channel-config-form"
import { DeleteConfirmDialog } from "@/components/delete-confirm-dialog"
import { useWhatsAppEmbeddedSignup } from "@/components/channels/whatsapp-embedded-signup"
import { WhatsAppHistoryImportStatus } from "@/components/channels/whatsapp-history-import-status"
import { WhatsAppNumberPurposeDialog, WhatsAppNumberPurposeLine } from "@/components/channels/whatsapp-number-purpose"
import { WhatsAppDeliveryCheck } from "@/components/channels/whatsapp-delivery-check"
import { InstagramCommentsLine } from "@/components/channels/instagram-comments-line"
import { NEW_WHATSAPP_NUMBER_PURPOSE, whatsappInboundPurpose } from "@/lib/channels/whatsapp-inbound-purpose"
import { WhatsAppKeepAppDialog } from "@/components/channels/whatsapp-keep-app-dialog"
import { isCoexistenceChannel } from "@/lib/whatsapp-number-onboarding"
import { metaOAuthReturnBanner } from "@/lib/channels/meta-oauth-return-banner"
import { channelNumberLabel } from "@/lib/channels/channel-number-label"
import { HelpButton } from "@/components/help/help-button"
import { TourReplayButton } from "@/components/tour/tour-replay-button"
import { useAutoTour } from "@/components/tour/tour-provider"
import { cn } from "@/lib/utils"
import {
  channelConnectionState,
  channelIsLiveConnection,
  type ChannelConnectionState,
} from "@/lib/channels/live-connection"
import { metaConnectionReason, metaSubscriptionPendingLabels } from "@/lib/channels/connection-reason"
import { isDedicatedChannelType } from "@/lib/channels/dedicated-channel-types"
import { channelRemovalKind, type ChannelRemovalKind } from "@/lib/channels/channel-removal"

interface ChannelConfig {
  id: string
  channelType: string
  configName: string
  botToken?: string
  webhookUrl?: string
  apiKey?: string
  phoneNumber?: string
  /** Present on the /api/v1/channels payload; the API sends JSON null when unset, which the
   *  Boolean() reads below already handle — same shape as botToken/webhookUrl/phoneNumber above. */
  pageId?: string
  isActive: boolean
  settings?: Record<string, unknown> | null
  hasAccessToken?: boolean
  hasPhoneNumberId?: boolean
  hasVerifyToken?: boolean
  hasAppSecret?: boolean
  /** Another workspace's claim on this pageId wins inbound routing (computed by the channels API). */
  claimedElsewhere?: boolean
  /** Facebook/Instagram rows of a workspace with Social Monitoring: whether it collects this page
   *  (lib/channels/meta-monitoring-state). Absent on every other row. */
  monitoring?: { state: "on" | "off" | "awaiting_meta"; lastPolledAt: string | null }
}

/** Where a row's «turn on monitoring» goes: the monitoring Facebook login, landing back on this row. */
function monitoringStartHref(channel: ChannelConfig): string {
  const params = new URLSearchParams({ from: "channels-monitoring" })
  if (channel.channelType === "facebook") params.set("channelId", channel.id)
  return `/api/v1/social/oauth/facebook/start?${params.toString()}`
}

/** «11:17» today, «26.10 21:54» on another day. */
function formatPolledAt(iso: string, locale: string): string {
  const at = new Date(iso)
  const sameDay = at.toDateString() === new Date().toDateString()
  return at.toLocaleString(locale, sameDay
    ? { hour: "2-digit", minute: "2-digit" }
    : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
}

/** `settings.channelClaimedElsewhere.*` from messages — the one state whose copy lives in next-intl. */
type ClaimedElsewhereCopy = { badge: string; status: string; hint: string }

type LocaleKey = "en" | "ru" | "az"
type CatalogTab = "all" | "business" | "calls" | "sms" | "email" | "live"
type CatalogAction =
  | { type: "form"; channelType: string; presetName: string; settings?: Record<string, unknown> }
  | { type: "link"; href: string }
  | { type: "guide"; guideType: "whatsapp-calling" }
  | { type: "disabled" }

interface CatalogCard {
  id: string
  tab: Exclude<CatalogTab, "all">
  channelType?: string
  provider?: string
  title: string
  description: string
  icon: ComponentType<{ className?: string }>
  logo: string
  accent: string
  badge?: string
  typeLabel?: string
  /** One-click OAuth start URL. When set, the card offers "Connect with Meta" directly and keeps the
   *  step-by-step wizard as the secondary link. Purely additive — other cards are unaffected. */
  oauthStart?: string
  action: CatalogAction
}

interface ChannelTutorial {
  key: string
  duration: string
  description: string
  steps: string[]
}

interface TutorialScene {
  provider: string
  screenTitle: string
  screenUrl: string
  leadDriveTitle: string
  fields: string[]
}

const LEADDRIVE_APP_ORIGIN = "https://app.leaddrivecrm.org"

/**
 * How each platform looks on its tile — the brand colour and mark, as on Social Monitoring's connect
 * tiles. A card with no entry gets the neutral one.
 */
type TileVisual = { bg: string; icon: ReactNode }
const glyph = (path: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className="h-[18px] w-[18px]" aria-hidden="true">{path}</svg>
)
const lucideGlyph = (Icon: ComponentType<{ className?: string }>) => <Icon className="h-[18px] w-[18px]" />
const WHATSAPP_GLYPH = glyph(
  <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-2-1.3 7.4 7.4 0 0 1-1.3-1.7c-.1-.2 0-.4.1-.5l.4-.5.2-.4v-.4l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3c-.2.3-.9.9-.9 2.2s.9 2.5 1 2.7c.1.2 1.8 2.8 4.5 3.9 1.6.7 2.3.7 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />,
)
const TILE_VISUALS: Record<string, TileVisual> = {
  "whatsapp-business": { bg: "#25D366", icon: WHATSAPP_GLYPH },
  facebook: {
    bg: "#1877f2",
    icon: glyph(<path d="M14 9h3l.4-3H14V4.3c0-.9.3-1.5 1.6-1.5H17V.1C16.7.1 15.7 0 14.5 0 12 0 10.3 1.5 10.3 4.2V6H7.5v3h2.8v9H14z" />),
  },
  instagram: {
    bg: "radial-gradient(120% 120% at 30% 107%, #fdf497 0%, #fd5949 45%, #d6249f 70%, #285AEB 100%)",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-[18px] w-[18px]" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none" />
      </svg>
    ),
  },
  telegram: {
    bg: "#229ED9",
    icon: glyph(<path d="M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.6 13.3l-4.7-1.5c-1-.3-1-1 .2-1.5L20.6 3.2c.9-.3 1.6.2 1.3 1.1Z" />),
  },
  tiktok: {
    bg: "#10131a",
    icon: glyph(<path d="M16 3c.3 2 1.5 3.4 3.5 3.7V9c-1.3 0-2.5-.4-3.5-1v5.8c0 3-2.2 5.2-5 5.2S6 16.8 6 13.9s2.4-5 5.2-4.7v2.4c-1.4-.3-2.7.6-2.7 2.1 0 1.3 1 2.3 2.3 2.3 1.4 0 2.4-1 2.4-2.6V3z" />),
  },
  vkontakte: { bg: "#0077FF", icon: <span className="text-[11px] font-black tracking-tight">VK</span> },
  "whatsapp-business-calls": { bg: "#25D366", icon: lucideGlyph(PhoneCall) },
  "twilio-calls": { bg: "#F22F46", icon: lucideGlyph(PhoneCall) },
  threecx: { bg: "#0b67d4", icon: lucideGlyph(Headphones) },
  asterisk: { bg: "#f68f1e", icon: lucideGlyph(Network) },
  "custom-sip": { bg: "#52525b", icon: lucideGlyph(PhoneCall) },
  "atl-sms": { bg: "#f97316", icon: lucideGlyph(Smartphone) },
  "twilio-sms": { bg: "#F22F46", icon: lucideGlyph(Smartphone) },
  "vonage-sms": { bg: "#111827", icon: lucideGlyph(Smartphone) },
  "google-workspace": { bg: "#4285F4", icon: lucideGlyph(Mail) },
  gmail: { bg: "#EA4335", icon: lucideGlyph(Mail) },
  "other-email": { bg: "#52525b", icon: lucideGlyph(Mail) },
  "website-chat": { bg: "#f97316", icon: lucideGlyph(MessageCircle) },
}
// The employees' bot wears the same Telegram mark; its title says whose it is.
TILE_VISUALS["telegram-staff"] = TILE_VISUALS.telegram
const NEUTRAL_TILE_VISUAL: TileVisual = { bg: "#71717a", icon: lucideGlyph(Webhook) }

function whatsappWebhookUrl(orgSlug?: string | null) {
  const slug = orgSlug ? encodeURIComponent(orgSlug) : "<tenant-slug>"
  return `${LEADDRIVE_APP_ORIGIN}/api/v1/webhooks/whatsapp?t=${slug}`
}

const copy = {
  en: {
    title: "Channel Catalog",
    desc: "Manage messaging channels and discover new ones to acquire more customers.",
    hint: "Choose a category, then connect the exact provider. Existing connected channels stay editable from the cards.",
    search: "Search Channel Catalog",
    connected: "Connected",
    notConnected: "Open setup",
    configure: "Configure",
    configureConnected: "Edit setup",
    openVoipSettings: "Open VoIP settings",
    openGuide: "Open guide",
    callingReadinessBadge: "Readiness checklist",
    comingSoon: "Roadmap",
    edit: "Edit",
    delete: "Delete",
    disconnect: "Disconnect",
    disconnecting: "Disconnecting…",
    disconnectTitle: "Disconnect {name}?",
    disconnectBody: "The channel stops receiving and sending messages, and LeadDrive's access to Meta for it is removed. All conversations stay in the CRM. You can connect it again from its card in the catalog.",
    deleteTitle: "Delete {name}?",
    deleteBody: "The channel's settings are deleted and it stops receiving and sending messages. All conversations stay in the CRM. To connect it again, set it up from its card in the catalog.",
    messagingOn: "Messaging",
    monitoringOn: "Monitoring",
    monitoringPolled: "posts collected {time}",
    monitoringOff: "Monitoring off",
    monitoringAwaiting: "Monitoring: waiting for Meta approval",
    monitoringAwaitingHint: "Posts and comments of this page will be collected once Meta approves reading them for the LeadDrive app. Messaging already works.",
    monitoringTurnOn: "Turn on monitoring",
    disconnectBodySocial: "New messages from this page stop arriving in the Inbox, and Social Monitoring stops collecting its posts and comments. All conversations and collected mentions stay in the CRM. You can connect it again from its card in the catalog.",
    deleteBodySocial: "The channel's settings are deleted: messages from this page stop arriving and Social Monitoring stops collecting its posts and comments. All conversations and collected mentions stay in the CRM. To connect it again, use its card in the catalog.",
    noResults: "No channels match this search.",
    noResultsHint: "Clear the search or switch back to All to see every provider.",
    active: "active",
    available: "available",
    guidedSetup: "Guided setup",
    oauthConnect: "Connect with Meta",
    metaQuickTitle: "WhatsApp, Facebook and Instagram — connect in one click",
    metaQuickHint: "Sign in with Meta and pick your number, Page or account. LeadDrive sets up the keys and webhooks — nothing to copy.",
    manualSetupLink: "Manual setup",
    tilesHint: "Click a platform to connect it. WhatsApp, Facebook and Instagram open Meta's window; TikTok opens its OAuth settings.",
    tileConnect: "Connect",
    tileNotConnected: "Not connected",
    oauthErrorTitle: "Connection did not finish",
    oauthErrorDesc: "Meta returned: {code}. Click the tile to try again.",
    dismiss: "Close",
    tileOpen: "Open",
    tileConnectedCount: "{count} connected",
    connectedListTitle: "Connected channels",
    tileWhatsAppManual: "Meta sign-in is not set up on this server — enter the keys instead.",
    esWorking: "Finishing the connection…",
    esConnected: "Connected: {number}",
    esCancelled: "The Meta window was closed before the connection finished.",
    esFailed: "The connection did not finish. Try again, or use manual setup.",
    esChoosePrompt: "How should this number work?",
    esKeepApp: "Keep my WhatsApp Business app",
    esKeepAppHint: "It keeps working on your phone; LeadDrive answers alongside it. Needs the app 2.24.17 or newer.",
    esMoveToApi: "Move the number to the API",
    esMoveToApiHint: "The number can no longer be used in the WhatsApp Business app.",
    esChooseBack: "Cancel",
    cardStatus: "Status",
    cardNextStep: "Next step",
    cardVerify: "Verify",
    cardConnectedHint: "Saved in LeadDrive. Edit credentials or send a controlled test before automation.",
    cardVoipSettingsHint: "Managed in VoIP settings. Change the provider, its credentials or the on/off switch there.",
    cardWaNumberIdPrefix: "Meta ID",
    cardDraftBadge: "Draft",
    cardDraftStatus: "Connection not finished",
    cardDraftHint: "The channel row is saved, but Meta has not returned a Page yet, so no message will arrive. Finish Connect with Meta.",
    cardPausedBadge: "Switched off",
    cardPausedStatus: "Channel is switched off",
    cardPausedHint: "The credentials are stored, but the channel is switched off and every inbound webhook only looks at active channels, so messages are dropped. Turn it back on in Edit setup.",
    cardReconnectBadge: "Reconnect needed",
    cardReconnectStatus: "Meta is not delivering messages",
    cardReconnectHint: "Meta refused the message subscription for this Page — usually a missing messaging permission — so DMs never reach Inbox. Run Connect with Meta again and approve every permission it asks for.",
    // A staged App Review row that never asked Meta for its subscription. All three strings come from
    // lib/channels/connection-reason, so the card, the form and the return banner cannot drift apart.
    cardAppReviewBadge: metaSubscriptionPendingLabels("en").badge,
    cardAppReviewStatus: metaSubscriptionPendingLabels("en").title,
    cardAppReviewHint: metaConnectionReason("en", "subscriptionPending"),
    cardNewHint: "Open the guided setup. It shows what to prepare, what to paste, and how to test delivery.",
    cardRoadmapHint: "This provider is visible for planning, but connection is not enabled yet.",
    catalogFlowTitle: "How channel setup works",
    catalogFlow: [
      { title: "Pick a provider", desc: "Use tabs to choose messaging, calls, SMS, email or live chat." },
      { title: "Follow the guide", desc: "Each supported provider opens a focused setup page with the required checklist." },
      { title: "Save credentials", desc: "Only the fields needed by that provider are shown." },
      { title: "Test delivery", desc: "Verify one real inbound message, call or SMS before using automation." },
    ],
    tabGuides: {
      all: "Choose a channel card. Connected channels can be edited; new providers open a guided setup.",
      business: "WhatsApp Business, Facebook, Instagram and TikTok use their own connection settings. TikTok offers direct OAuth sign-in.",
      calls: "Use VoIP settings for PBX/SIP providers. WhatsApp Business Calling has its own readiness checklist.",
      sms: "ATL is the default SMS route for Azerbaijan. Twilio and Vonage stay available for tenants that already use them.",
      email: "Email cards open SMTP/IMAP setup. Use provider app passwords where required.",
      live: "Website chat uses the LeadDrive widget; external live chat providers should route through Integrations.",
    },
    otherConnected: "Other connected channels",
    otherConnectedHint: "Existing saved channels that are not in the catalog yet stay visible here.",
    testMessage: "WhatsApp Test Message",
    testAction: "Test message",
    recipientNumber: "Recipient number",
    phoneFormat: "Format: +country_code number (no spaces)",
    templateName: "Template name",
    templateLanguage: "Language",
    templateHint: "Cold WhatsApp tests use an approved template. Use hello_world only with Meta public test numbers.",
    testCaveatTitle: "Before you send",
    testCaveatBody: "Meta blocks free-form messages outside the 24-hour customer window. This test sends a template message; production numbers need your own approved template.",
    publicTemplateError: "Meta rejected hello_world: that sample template can only be sent from Meta public test numbers. Use a public test number in Meta, or enter one of your approved production templates.",
    messageSent: "Message sent successfully",
    sendError: "Failed to send message",
    cancel: "Cancel",
    send: "Send",
    sending: "Sending...",
    connectChannel: "Connect Channel",
    backToCatalog: "Back to Channel Catalog",
    additionalResources: "Additional Resources",
    resourceGuide: "Setup checklist",
    resourcePricing: "Pricing and limits",
    resourceHelp: "Yardım mərkəzi",
    connectHeading: "Connect",
    connectHelp: "Use a guided setup first. Manual credentials are available when the provider requires them.",
    videoTitle: "Channel setup guide",
    watchTutorial: "Watch setup tutorial",
    connectionPathTitle: "Recommended connection path",
    connectionPathHint: "Start with the guide, then open the exact credential form for this channel.",
    connectionPath: [
      { title: "Choose scenario", desc: "New account or existing provider credentials." },
      { title: "Watch the guide", desc: "See the required provider steps before filling fields." },
      { title: "Save and test", desc: "Create the channel, then verify one real inbound message." },
    ],
    callingConnectionPath: [
      { title: "Match the Meta app", desc: "Use the app that owns the same WhatsApp number saved in LeadDrive." },
      { title: "Subscribe calls", desc: "Paste the LeadDrive callback and verify token in Meta, then subscribe calls." },
      { title: "Test in Inbox", desc: "Check one inbound call, then request customer call permission and start one approved outbound call from Inbox." },
    ],
    optionNewTitle: "Create and connect a new account",
    optionNewDesc: "Choose this when you want to set up a fresh provider account or a new number.",
    optionExistingTitle: "Connect an existing account",
    optionExistingDesc: "Choose this when you already have credentials or an existing provider account.",
    getStarted: "Get started",
    skip: "Skip",
    selectedChannel: "Selected channel",
    setupLockedHint: "channel type is fixed for this setup",
    manualSetup: "Manual API setup",
    manualSetupHint: "Embedded provider signup is not enabled yet, so this continues into the credential setup for the selected channel.",
    prepareSetup: "Prepare setup",
    callingReadinessTitle: "WhatsApp Calling readiness",
    callingReadinessHint: "Use this checklist before testing real WhatsApp calls in Inbox: inbound customer calls and outbound calls after the customer grants WhatsApp call permission.",
    callingTestDomain: "Test domain",
    callingMessageWebhook: "Current WhatsApp webhook",
    callingMessageWebhookHint: "Use this callback in Meta for messages and webhook verification. The same Meta app must also subscribe to calls events before Inbox call controls can appear.",
    callingBackendTitle: "How live calls are handled",
    callingBackendHint: "LeadDrive stores the WhatsApp API keys, accepts Meta calls events, records customer call permission and gates outbound connect until Meta returns start_call=true. Finish the Meta calls subscription, then test one inbound call and one approved outbound call from Inbox.",
    callingOpenMessagingSetup: "Set up WhatsApp Business API first",
    callingRequirementsTitle: "Readiness checklist",
    callingRequirements: [
      "The same Meta app owns the WhatsApp number already saved in this tenant.",
      "WhatsApp API channel has access token, Phone Number ID, verify token and app secret saved.",
      "Meta webhook uses app.leaddrivecrm.org and is subscribed to calls.",
      "One real inbound WhatsApp call and one permission-approved outbound WhatsApp call were checked in Inbox.",
    ],
    callingCredentialStatusTitle: "Saved WhatsApp credentials",
    callingCredentialStatusHint: "These checks come from the active WhatsApp Business API channel. Secret values are never shown.",
    callingNoMessagingChannel: "No active WhatsApp Business API channel is saved yet. Save the messaging channel first, then return to this checklist.",
    callingCredentialAccessToken: "Access token",
    callingCredentialPhoneNumberId: "Phone number ID",
    callingCredentialVerifyToken: "Verify token",
    callingCredentialAppSecret: "App secret",
    callingReady: "Ready",
    callingMissing: "Missing",
    callingSignedWebhookBlocked: "Signed calls webhooks will be rejected until App Secret is saved.",
    callingEditMessagingSetup: "Edit WhatsApp Business API setup",
    tabs: {
      all: "All",
      business: "Business Messaging",
      calls: "Calls",
      sms: "SMS",
      email: "Email",
      live: "Live Chat",
    },
    groups: {
      business: "Business Messaging",
      calls: "Calls",
      sms: "SMS",
      email: "Email",
      live: "Live Chat",
    },
    cards: {
      whatsappBusiness: "Meta WhatsApp Business API with WABA, templates, webhooks and inbox replies.",
      tiktok: "Direct TikTok messages · OAuth setup",
      facebook: "Connect Facebook Messenger from your tenant's own Meta app.",
      instagram: "Connect Instagram Direct via Facebook Page or Instagram Login.",
      telegram: "Connect a Telegram Bot for real-time customer support.",
      telegramClientsTitle: "Telegram · customers",
      telegramStaffTitle: "Telegram · employees",
      telegramStaff: "Your own bot where employees ask about tasks and create leads. A separate bot from the customers' one.",
      vk: "Connect VKontakte messages alongside the rest of your inbox.",
      customBusiness: "Use Integrations to register a webhook for channels that are not covered natively, then route inbound events into Inbox.",
      twilioCall: "Cloud telephony for outbound calls, call logs, recordings and insights.",
      threecx: "3CX PBX connector for call events and CRM call history.",
      asterisk: "Asterisk ARI connector for self-hosted PBX teams.",
      customSip: "Custom SIP profile for your own voice infrastructure.",
      whatsappCalling: "Enable live WhatsApp calls for the existing Cloud API number: inbound customer calls and outbound calls after the customer grants permission in WhatsApp.",
      atlSms: "Azerbaijan-first SMS delivery through ATL. This is the default LeadDrive SMS provider.",
      twilioSms: "Fallback SMS provider for international tenants that use Twilio.",
      vonageSms: "Fallback SMS provider for tenants already using Vonage.",
      googleWorkspace: "Connect Google Workspace mailboxes through SMTP/IMAP settings.",
      gmail: "Connect Gmail via SMTP to manage customer email communication.",
      otherEmail: "Connect another email provider through SMTP credentials.",
      websiteChat: "Configure the LeadDrive web chat widget, launcher behavior, AI handoff and escalation rules.",
      customLiveChat: "Use Integrations webhooks when a website chat provider needs to forward conversations into LeadDrive.",
    },
  },
  ru: {
    title: "Каталог каналов",
    desc: "Подключайте каналы сообщений и находите новые точки входа для клиентов.",
    hint: "Выберите категорию и подключите нужный провайдер. Уже подключённые каналы можно редактировать прямо в карточках.",
    search: "Поиск по каталогу каналов",
    connected: "Подключено",
    notConnected: "Открыть настройку",
    configure: "Настроить",
    configureConnected: "Изменить настройку",
    openVoipSettings: "Открыть настройки VoIP",
    openGuide: "Открыть инструкцию",
    callingReadinessBadge: "Чеклист готовности",
    comingSoon: "В разработке",
    edit: "Редактировать",
    delete: "Удалить",
    disconnect: "Отключить",
    disconnecting: "Отключаем…",
    disconnectTitle: "Отключить {name}?",
    disconnectBody: "Канал перестанет принимать и отправлять сообщения, доступ LeadDrive к Meta для него будет снят. Вся переписка останется в CRM. Подключить его снова можно через карточку в каталоге.",
    deleteTitle: "Удалить {name}?",
    deleteBody: "Настройки канала будут удалены, он перестанет принимать и отправлять сообщения. Вся переписка останется в CRM. Чтобы подключить его снова, настройте его через карточку в каталоге.",
    messagingOn: "Переписка",
    monitoringOn: "Мониторинг",
    monitoringPolled: "посты собраны {time}",
    monitoringOff: "Мониторинг выключен",
    monitoringAwaiting: "Мониторинг: ждёт разрешения Meta",
    monitoringAwaitingHint: "Посты и комментарии этой страницы начнут собираться, когда Meta разрешит приложению LeadDrive их читать. Переписка уже работает.",
    monitoringTurnOn: "Включить мониторинг",
    disconnectBodySocial: "Новые сообщения с этой страницы перестанут приходить во «Входящие», а «Мониторинг соцсетей» перестанет собирать её посты и комментарии. Вся переписка и уже собранные упоминания останутся в CRM. Подключить страницу снова можно через карточку в каталоге.",
    deleteBodySocial: "Настройки канала будут удалены: сообщения с этой страницы перестанут приходить, а «Мониторинг соцсетей» перестанет собирать её посты и комментарии. Вся переписка и собранные упоминания останутся в CRM. Подключить снова можно через карточку в каталоге.",
    noResults: "По этому поиску каналов нет.",
    noResultsHint: "Очистите поиск или вернитесь во вкладку «Все», чтобы увидеть всех провайдеров.",
    active: "активных",
    available: "доступно",
    guidedSetup: "Пошаговая настройка",
    oauthConnect: "Подключить через Meta",
    metaQuickTitle: "WhatsApp, Facebook и Instagram — подключение в один клик",
    metaQuickHint: "Войдите через Meta и выберите номер, страницу или аккаунт. Ключи и вебхуки LeadDrive настроит сам — ничего копировать не нужно.",
    manualSetupLink: "Ручная настройка",
    tilesHint: "Нажмите на платформу, чтобы подключить. WhatsApp, Facebook и Instagram открывают окно Meta, TikTok — настройки входа через OAuth.",
    tileConnect: "Подключить",
    tileNotConnected: "Не подключено",
    oauthErrorTitle: "Подключение не завершилось",
    oauthErrorDesc: "Meta вернула: {code}. Нажмите на плитку, чтобы попробовать ещё раз.",
    dismiss: "Закрыть",
    tileOpen: "Открыть",
    tileConnectedCount: "Подключено: {count}",
    connectedListTitle: "Подключённые каналы",
    tileWhatsAppManual: "Вход через Meta на этом сервере не настроен — введите ключи вручную.",
    esWorking: "Завершаем подключение…",
    esConnected: "Подключено: {number}",
    esCancelled: "Окно Meta закрыли до завершения подключения.",
    esFailed: "Подключение не завершилось. Попробуйте ещё раз или используйте ручную настройку.",
    esChoosePrompt: "Как должен работать этот номер?",
    esKeepApp: "Оставить приложение WhatsApp Business",
    esKeepAppHint: "Номер продолжит работать на телефоне, LeadDrive отвечает рядом. Нужно приложение 2.24.17 или новее.",
    esMoveToApi: "Перенести номер в API",
    esMoveToApiHint: "Приложением WhatsApp Business на этом номере пользоваться будет нельзя.",
    esChooseBack: "Отмена",
    cardStatus: "Статус",
    cardNextStep: "Следующий шаг",
    cardVerify: "Проверка",
    cardConnectedHint: "Канал сохранён в LeadDrive. Измените ключи или отправьте контролируемый тест перед автоматизацией.",
    cardVoipSettingsHint: "Управляется в настройках VoIP. Провайдера, его ключи и переключатель звонков меняют там.",
    cardWaNumberIdPrefix: "ID в Meta",
    cardDraftBadge: "Черновик",
    cardDraftStatus: "Подключение не завершено",
    cardDraftHint: "Запись канала сохранена, но Meta ещё не вернула страницу, поэтому сообщения приходить не будут. Завершите «Подключить через Meta».",
    cardPausedBadge: "Выключен",
    cardPausedStatus: "Канал выключен",
    cardPausedHint: "Ключи канала сохранены, но канал выключен, а обработчики входящих ищут только активные каналы — сообщения теряются. Включите канал в «Изменить настройку».",
    cardReconnectBadge: "Нужно переподключить",
    cardReconnectStatus: "Meta не доставляет сообщения",
    cardReconnectHint: "Meta отказала в подписке на сообщения этой страницы — обычно из-за не выданного разрешения на переписку — поэтому входящие не доходят до Inbox. Запустите «Подключить через Meta» ещё раз и подтвердите все запрошенные разрешения.",
    cardAppReviewBadge: metaSubscriptionPendingLabels("ru").badge,
    cardAppReviewStatus: metaSubscriptionPendingLabels("ru").title,
    cardAppReviewHint: metaConnectionReason("ru", "subscriptionPending"),
    cardNewHint: "Откройте пошаговую настройку. Она покажет, что подготовить, какие ключи вставить и как проверить доставку.",
    cardRoadmapHint: "Провайдер показан для планирования, но подключение ещё не включено.",
    catalogFlowTitle: "Как работает подключение канала",
    catalogFlow: [
      { title: "Выберите провайдера", desc: "Откройте нужную вкладку: сообщения, звонки, SMS, email или live chat." },
      { title: "Пройдите инструкцию", desc: "Поддерживаемые каналы открывают отдельный экран с чеклистом подключения." },
      { title: "Сохраните ключи", desc: "LeadDrive показывает только поля, нужные выбранному провайдеру." },
      { title: "Проверьте доставку", desc: "Перед автоматизацией подтвердите одно реальное входящее сообщение, звонок или SMS." },
    ],
    tabGuides: {
      all: "Выберите карточку канала. Подключённые каналы редактируются здесь, новые открывают пошаговую настройку.",
      business: "WhatsApp Business, Facebook, Instagram и TikTok подключаются в отдельных настройках. Для TikTok доступен прямой вход через OAuth.",
      calls: "PBX/SIP провайдеры настраиваются в VoIP. WhatsApp Business Calling имеет отдельный чеклист готовности.",
      sms: "ATL — основной SMS-маршрут для Азербайджана. Twilio и Vonage оставлены для tenant-ов, которые уже ими пользуются.",
      email: "Email-каналы открывают SMTP/IMAP настройку. Где нужно, используйте app password провайдера.",
      live: "Website Chat — это виджет LeadDrive. Внешние live chat провайдеры подключайте через Integrations.",
    },
    otherConnected: "Другие подключённые каналы",
    otherConnectedHint: "Сохранённые каналы, которых пока нет в каталоге, остаются видимыми здесь.",
    testMessage: "Тестовое сообщение WhatsApp",
    testAction: "Тестовое сообщение",
    recipientNumber: "Номер получателя",
    phoneFormat: "Формат: +код страны и номер без пробелов",
    templateName: "Название шаблона",
    templateLanguage: "Язык",
    templateHint: "Холодный WhatsApp‑тест идёт через approved template. hello_world работает только с публичными тестовыми номерами Meta.",
    testCaveatTitle: "Перед отправкой",
    testCaveatBody: "Meta блокирует обычные сообщения вне 24‑часового окна клиента. Этот тест отправляет шаблон; для production‑номеров нужен ваш approved template.",
    publicTemplateError: "Meta отклонила hello_world: этот примерный шаблон можно отправлять только с публичных тестовых номеров Meta. Используйте public test number в Meta или введите свой approved production template.",
    messageSent: "Сообщение успешно отправлено",
    sendError: "Не удалось отправить сообщение",
    cancel: "Отмена",
    send: "Отправить",
    sending: "Отправка...",
    connectChannel: "Подключение канала",
    backToCatalog: "Назад в каталог каналов",
    additionalResources: "Полезные материалы",
    resourceGuide: "Чеклист подключения",
    resourcePricing: "Тарифы и лимиты",
    resourceHelp: "Справочный центр",
    connectHeading: "Подключить",
    connectHelp: "Сначала выберите сценарий подключения. Ручные ключи появятся только там, где провайдер их требует.",
    videoTitle: "Справка по подключению канала",
    watchTutorial: "Смотреть туториал",
    connectionPathTitle: "Рекомендуемый порядок подключения",
    connectionPathHint: "Сначала посмотрите справку, затем откройте точную форму ключей для этого канала.",
    connectionPath: [
      { title: "Выберите сценарий", desc: "Новый аккаунт или уже готовые ключи провайдера." },
      { title: "Посмотрите туториал", desc: "Поймите шаги у провайдера до заполнения полей." },
      { title: "Сохраните и проверьте", desc: "Создайте канал и подтвердите одно реальное входящее сообщение." },
    ],
    callingConnectionPath: [
      { title: "Сверьте Meta app", desc: "Используйте app, где находится тот же WhatsApp-номер, сохранённый в LeadDrive." },
      { title: "Подпишите calls", desc: "Вставьте callback LeadDrive и verify token в Meta, затем подпишите calls." },
      { title: "Проверьте в Inbox", desc: "Проверьте один входящий звонок, затем запросите разрешение клиента и начните один разрешённый исходящий звонок из Inbox." },
    ],
    optionNewTitle: "Создать и подключить новый аккаунт",
    optionNewDesc: "Выберите, если нужно завести новый аккаунт провайдера или новый номер.",
    optionExistingTitle: "Подключить существующий аккаунт",
    optionExistingDesc: "Выберите, если аккаунт/ключи провайдера уже созданы.",
    getStarted: "Начать",
    skip: "Пропустить",
    selectedChannel: "Выбранный канал",
    setupLockedHint: "тип канала зафиксирован для этого подключения",
    manualSetup: "Ручная настройка API",
    manualSetupHint: "Embedded signup провайдера пока не включён, поэтому следующий шаг открывает настройку ключей только для выбранного канала.",
    prepareSetup: "Подготовить настройку",
    callingReadinessTitle: "Готовность WhatsApp Calling",
    callingReadinessHint: "Этот чеклист нужен до теста реальных WhatsApp-звонков в Inbox: входящих звонков клиента и исходящих звонков после разрешения клиента в WhatsApp.",
    callingTestDomain: "Тестовый домен",
    callingMessageWebhook: "Текущий webhook WhatsApp",
    callingMessageWebhookHint: "Этот callback используется в Meta для сообщений и webhook-верификации. Это же Meta app должно быть подписано на calls-события, чтобы в Inbox появились call controls.",
    callingBackendTitle: "Как обрабатываются живые звонки",
    callingBackendHint: "LeadDrive хранит WhatsApp API ключи, принимает Meta calls-события, записывает разрешение клиента на звонок и блокирует исходящий connect, пока Meta не вернёт start_call=true. Завершите подписку calls в Meta, затем проверьте один входящий и один разрешённый исходящий звонок из Inbox.",
    callingOpenMessagingSetup: "Сначала настроить WhatsApp Business API",
    callingRequirementsTitle: "Чеклист готовности",
    callingRequirements: [
      "То же Meta app владеет WhatsApp-номером, уже сохранённым в этом tenant-е.",
      "В WhatsApp API канале сохранены access token, Phone Number ID, verify token и app secret.",
      "Webhook Meta использует app.leaddrivecrm.org и подписан на calls.",
      "Один реальный входящий WhatsApp-звонок и один исходящий WhatsApp-звонок после разрешения клиента проверены в Inbox.",
    ],
    callingCredentialStatusTitle: "Сохранённые WhatsApp credentials",
    callingCredentialStatusHint: "Эти проверки читаются из активного канала WhatsApp Business API. Значения секретов не показываются.",
    callingNoMessagingChannel: "Активный канал WhatsApp Business API ещё не сохранён. Сначала сохраните messaging-канал, затем вернитесь к этому чеклисту.",
    callingCredentialAccessToken: "Access token",
    callingCredentialPhoneNumberId: "Phone number ID",
    callingCredentialVerifyToken: "Verify token",
    callingCredentialAppSecret: "App secret",
    callingReady: "Готово",
    callingMissing: "Не хватает",
    callingSignedWebhookBlocked: "Signed calls webhooks будут отклоняться, пока App Secret не сохранён.",
    callingEditMessagingSetup: "Редактировать WhatsApp Business API",
    tabs: {
      all: "Все",
      business: "Business Messaging",
      calls: "Звонки",
      sms: "SMS",
      email: "Email",
      live: "Live Chat",
    },
    groups: {
      business: "Business Messaging",
      calls: "Звонки",
      sms: "SMS",
      email: "Email",
      live: "Live Chat",
    },
    cards: {
      whatsappBusiness: "Meta WhatsApp Business API: WABA, шаблоны, webhook-и и ответы из инбокса.",
      tiktok: "Сообщения TikTok напрямую · Настройка OAuth",
      facebook: "Facebook Messenger через собственное Meta-приложение tenant-а.",
      instagram: "Instagram Direct через Facebook Page или Instagram Login.",
      telegram: "Telegram Bot для realtime-поддержки клиентов.",
      telegramClientsTitle: "Telegram · клиенты",
      telegramStaffTitle: "Telegram · сотрудники",
      telegramStaff: "Свой бот, где сотрудники спрашивают о задачах и создают лидов. Отдельный от бота для клиентов.",
      vk: "Сообщения VKontakte рядом с остальными каналами инбокса.",
      customBusiness: "Используйте Integrations, чтобы зарегистрировать webhook для каналов без нативной интеграции и направлять входящие события в Inbox.",
      twilioCall: "Облачная телефония: исходящие звонки, журнал, записи и инсайты.",
      threecx: "Коннектор 3CX PBX для событий звонков и CRM-истории.",
      asterisk: "Asterisk ARI для self-hosted PBX команд.",
      customSip: "Custom SIP-профиль для собственной голосовой инфраструктуры.",
      whatsappCalling: "Включите live WhatsApp-звонки для существующего Cloud API номера: входящие звонки клиента и исходящие звонки после разрешения клиента в WhatsApp.",
      atlSms: "SMS-доставка через ATL для Азербайджана. Это основной SMS-провайдер LeadDrive.",
      twilioSms: "Резервный SMS-провайдер для международных tenant-ов на Twilio.",
      vonageSms: "Резервный SMS-провайдер для tenant-ов, которые уже используют Vonage.",
      googleWorkspace: "Подключение почты Google Workspace через SMTP/IMAP-настройки.",
      gmail: "Gmail через SMTP для клиентской email-коммуникации.",
      otherEmail: "Любой другой email-провайдер через SMTP-доступы.",
      websiteChat: "Настройте LeadDrive web-chat виджет, поведение launcher-а, AI handoff и правила эскалации.",
      customLiveChat: "Используйте webhook-и в Integrations, если внешний chat-провайдер должен передавать диалоги в LeadDrive.",
    },
  },
  az: {
    title: "Kanal kataloqu",
    desc: "Mesaj kanallarını qoşun və müştəri cəlbi üçün yeni giriş nöqtələri yaradın.",
    hint: "Kateqoriyanı seçin, sonra lazımi provayderi qoşun. Qoşulmuş kanallar kartların içindən redaktə olunur.",
    search: "Kanal kataloqunda axtar",
    connected: "Qoşulub",
    notConnected: "Qurulmanı aç",
    configure: "Tənzimlə",
    configureConnected: "Qurulmanı dəyiş",
    openVoipSettings: "VoIP parametrlərini aç",
    openGuide: "Təlimatı aç",
    callingReadinessBadge: "Hazırlıq checklist-i",
    comingSoon: "Planlaşdırılır",
    edit: "Redaktə et",
    delete: "Sil",
    disconnect: "Ayır",
    disconnecting: "Ayrılır…",
    disconnectTitle: "{name} ayrılsın?",
    disconnectBody: "Kanal mesaj qəbul etməyi və göndərməyi dayandıracaq, LeadDrive-ın bu kanal üçün Meta-ya girişi götürüləcək. Bütün yazışmalar CRM-də qalır. Kataloqdakı kartdan onu yenidən qoşa bilərsiniz.",
    deleteTitle: "{name} silinsin?",
    deleteBody: "Kanalın ayarları silinəcək və o, mesaj qəbul etməyi və göndərməyi dayandıracaq. Bütün yazışmalar CRM-də qalır. Yenidən qoşmaq üçün onu kataloqdakı kartdan quraşdırın.",
    messagingOn: "Mesajlaşma",
    monitoringOn: "Monitorinq",
    monitoringPolled: "paylaşımlar {time} yığılıb",
    monitoringOff: "Monitorinq söndürülüb",
    monitoringAwaiting: "Monitorinq: Meta icazəsi gözlənilir",
    monitoringAwaitingHint: "Meta LeadDrive tətbiqinə oxumağa icazə verəndə bu səhifənin paylaşımları və şərhləri yığılmağa başlayacaq. Mesajlaşma artıq işləyir.",
    monitoringTurnOn: "Monitorinqi yandır",
    disconnectBodySocial: "Bu səhifədən yeni mesajlar «Gələn qutusu»na gəlməyəcək, «Sosial Monitorinq» isə onun paylaşımlarını və şərhlərini yığmağı dayandıracaq. Bütün yazışmalar və artıq yığılmış qeydlər CRM-də qalır. Səhifəni kataloqdakı kartdan yenidən qoşa bilərsiniz.",
    deleteBodySocial: "Kanalın ayarları silinəcək: bu səhifədən mesajlar gəlməyəcək, «Sosial Monitorinq» isə onun paylaşımlarını və şərhlərini yığmağı dayandıracaq. Bütün yazışmalar və yığılmış qeydlər CRM-də qalır. Yenidən qoşmaq üçün kataloqdakı kartdan istifadə edin.",
    noResults: "Bu axtarışa uyğun kanal yoxdur.",
    noResultsHint: "Axtarışı təmizləyin və ya bütün provayderləri görmək üçün Hamısı bölməsinə qayıdın.",
    active: "aktiv",
    available: "mövcud",
    guidedSetup: "Addım-addım quraşdırma",
    oauthConnect: "Meta ilə qoş",
    metaQuickTitle: "WhatsApp, Facebook və Instagram — bir kliklə qoşulma",
    metaQuickHint: "Meta ilə daxil olun və nömrəni, səhifəni və ya hesabı seçin. Açarları və webhook-ları LeadDrive özü qurur — heç nə köçürmək lazım deyil.",
    manualSetupLink: "Əl ilə quraşdırma",
    tilesHint: "Qoşmaq üçün platformaya klikləyin. WhatsApp, Facebook və Instagram Meta pəncərəsini, TikTok isə OAuth giriş parametrlərini açır.",
    tileConnect: "Qoş",
    tileNotConnected: "Qoşulmayıb",
    oauthErrorTitle: "Qoşulma tamamlanmadı",
    oauthErrorDesc: "Meta qaytardı: {code}. Yenidən cəhd etmək üçün plitəyə klikləyin.",
    dismiss: "Bağla",
    tileOpen: "Aç",
    tileConnectedCount: "Qoşulub: {count}",
    connectedListTitle: "Qoşulmuş kanallar",
    tileWhatsAppManual: "Bu serverdə Meta ilə giriş qurulmayıb — açarları əl ilə daxil edin.",
    esWorking: "Qoşulma tamamlanır…",
    esConnected: "Qoşuldu: {number}",
    esCancelled: "Meta pəncərəsi qoşulma bitmədən bağlandı.",
    esFailed: "Qoşulma tamamlanmadı. Yenidən cəhd edin və ya əl ilə quraşdırmadan istifadə edin.",
    esChoosePrompt: "Bu nömrə necə işləsin?",
    esKeepApp: "WhatsApp Business tətbiqim qalsın",
    esKeepAppHint: "Nömrə telefonda işləməyə davam edir, LeadDrive onunla birgə cavab verir. Tətbiqin 2.24.17 və ya daha yeni versiyası lazımdır.",
    esMoveToApi: "Nömrəni API-yə köçür",
    esMoveToApiHint: "Bu nömrədə WhatsApp Business tətbiqindən istifadə etmək mümkün olmayacaq.",
    esChooseBack: "Ləğv et",
    cardStatus: "Status",
    cardNextStep: "Növbəti addım",
    cardVerify: "Yoxlama",
    cardConnectedHint: "Kanal LeadDrive-da saxlanılıb. Avtomatizasiyadan əvvəl açarları dəyişin və ya kontrollu test göndərin.",
    cardVoipSettingsHint: "VoIP parametrlərində idarə olunur. Provayderi və onun açarlarını orada dəyişin, zəngləri də orada yandırıb-söndürün.",
    cardWaNumberIdPrefix: "Meta ID",
    cardDraftBadge: "Qaralama",
    cardDraftStatus: "Qoşulma tamamlanmayıb",
    cardDraftHint: "Kanal qeydi saxlanılıb, amma Meta hələ səhifə qaytarmayıb, ona görə mesaj gəlməyəcək. «Meta ilə qoş» addımını tamamlayın.",
    cardPausedBadge: "Söndürülüb",
    cardPausedStatus: "Kanal söndürülüb",
    cardPausedHint: "Kanalın açarları saxlanılıb, amma kanal söndürülüb, gələn mesaj həlledicilərinin hamısı isə yalnız aktiv kanallara baxır — mesajlar itir. «Qurulmanı redaktə et» bölməsində kanalı yenidən yandırın.",
    cardReconnectBadge: "Yenidən qoşulmalıdır",
    cardReconnectStatus: "Meta mesajları çatdırmır",
    cardReconnectHint: "Meta bu səhifə üçün mesaj abunəliyini rədd edib — adətən yazışma icazəsi verilmədiyinə görə — ona görə DM-lər Inbox-a çatmır. «Meta ilə qoş» addımını yenidən işə salın və istənilən bütün icazələri təsdiqləyin.",
    cardAppReviewBadge: metaSubscriptionPendingLabels("az").badge,
    cardAppReviewStatus: metaSubscriptionPendingLabels("az").title,
    cardAppReviewHint: metaConnectionReason("az", "subscriptionPending"),
    cardNewHint: "Addım-addım qurulmanı açın. Nə hazırlamaq, hansı açarları yazmaq və çatdırılmanı necə yoxlamaq göstərilir.",
    cardRoadmapHint: "Provayder planlama üçün görünür, amma qoşulma hələ aktiv deyil.",
    catalogFlowTitle: "Kanal qoşulması necə işləyir",
    catalogFlow: [
      { title: "Provayder seçin", desc: "Mesaj, zəng, SMS, email və ya live chat üçün uyğun tabı açın." },
      { title: "Təlimatı izləyin", desc: "Dəstəklənən provayderlər qoşulma checklist-i olan ayrıca səhifə açır." },
      { title: "Açarları saxlayın", desc: "LeadDrive yalnız seçilmiş provayderə lazım olan sahələri göstərir." },
      { title: "Çatdırılmanı yoxlayın", desc: "Avtomatizasiyadan əvvəl bir real inbound mesaj, zəng və ya SMS test edin." },
    ],
    tabGuides: {
      all: "Kanal kartını seçin. Qoşulmuş kanallar burada redaktə olunur, yeni provayderlər addım-addım qurulmaya açılır.",
      business: "WhatsApp Business, Facebook, Instagram və TikTok ayrıca parametrlərlə qoşulur. TikTok üçün birbaşa OAuth girişi mövcuddur.",
      calls: "PBX/SIP provayderləri VoIP-də qurulur. WhatsApp Business Calling üçün ayrıca hazırlıq checklist-i var.",
      sms: "ATL Azərbaycan üçün əsas SMS marşrutudur. Twilio və Vonage artıq istifadə edən tenant-lar üçün qalır.",
      email: "Email kartları SMTP/IMAP qurulmasını açır. Lazım olduqda provayder app password istifadə edin.",
      live: "Website Chat LeadDrive vidcetidir. Xarici live chat provayderlərini Integrations vasitəsilə qoşun.",
    },
    otherConnected: "Digər qoşulmuş kanallar",
    otherConnectedHint: "Kataloqda hələ olmayan saxlanmış kanallar burada görünür.",
    testMessage: "WhatsApp test mesajı",
    testAction: "Test mesajı",
    recipientNumber: "Alıcı nömrəsi",
    phoneFormat: "Format: +ölkə_kodu və nömrə (boşluqsuz)",
    templateName: "Şablon adı",
    templateLanguage: "Dil",
    templateHint: "Soyuq WhatsApp testi approved template ilə göndərilir. hello_world yalnız Meta public test nömrələri ilə işləyir.",
    testCaveatTitle: "Göndərməzdən əvvəl",
    testCaveatBody: "Meta 24 saatlıq müştəri pəncərəsindən kənar sərbəst mesajları bloklayır. Bu test şablon göndərir; production nömrələri üçün öz approved template-iniz lazımdır.",
    publicTemplateError: "Meta hello_world şablonunu rədd etdi: bu nümunə yalnız Meta public test nömrələrindən göndərilə bilər. Meta-da public test number istifadə edin və ya öz approved production template-inizi yazın.",
    messageSent: "Mesaj uğurla göndərildi",
    sendError: "Mesaj göndərilmədi",
    cancel: "Ləğv et",
    send: "Göndər",
    sending: "Göndərilir...",
    connectChannel: "Kanal qoş",
    backToCatalog: "Kanal kataloquna qayıt",
    additionalResources: "Əlavə materiallar",
    resourceGuide: "Qoşulma çeki",
    resourcePricing: "Qiymət və limitlər",
    resourceHelp: "Yardım mərkəzi",
    connectHeading: "Qoş",
    connectHelp: "Əvvəl qoşulma ssenarisini seçin. Manual açarlar yalnız provayder tələb etdikdə açılır.",
    videoTitle: "Kanal qoşulması üzrə yardım",
    watchTutorial: "Təlimata bax",
    connectionPathTitle: "Tövsiyə olunan qoşulma yolu",
    connectionPathHint: "Əvvəl yardıma baxın, sonra bu kanal üçün dəqiq açar formasını açın.",
    connectionPath: [
      { title: "Ssenarini seçin", desc: "Yeni hesab və ya hazır provayder açarları." },
      { title: "Təlimata baxın", desc: "Sahələri doldurmazdan əvvəl provayder addımlarını görün." },
      { title: "Saxlayın və yoxlayın", desc: "Kanalı yaradın və bir real incoming mesajı təsdiqləyin." },
    ],
    callingConnectionPath: [
      { title: "Meta app-i tutuşdurun", desc: "LeadDrive-da saxlanan eyni WhatsApp nömrəsi olan app-dən istifadə edin." },
      { title: "Calls-a abunə olun", desc: "LeadDrive callback və verify token-i Meta-da yazın, sonra calls-a abunə olun." },
      { title: "Inbox-da test edin", desc: "Bir inbound zəngi yoxlayın, sonra müştəri zəng icazəsi istəyin və Inbox-dan bir icazəli outbound zəng başladın." },
    ],
    optionNewTitle: "Yeni hesab yaradıb qoş",
    optionNewDesc: "Yeni provayder hesabı və ya yeni nömrə qurmaq istəyirsinizsə seçin.",
    optionExistingTitle: "Mövcud hesabı qoş",
    optionExistingDesc: "Provayder hesabı və ya açarlar artıq hazırdırsa seçin.",
    getStarted: "Başla",
    skip: "Keç",
    selectedChannel: "Seçilmiş kanal",
    setupLockedHint: "bu qoşulmada kanal tipi sabitdir",
    manualSetup: "Manual API qurulması",
    manualSetupHint: "Provayderin daxili qeydiyyatı hələ aktiv deyil; növbəti addım seçilmiş kanal üçün açar formasını açır.",
    prepareSetup: "Qurulmanı hazırla",
    callingReadinessTitle: "WhatsApp Calling hazırlığı",
    callingReadinessHint: "Inbox-da real WhatsApp zənglərini test etməzdən əvvəl bu checklist lazımdır: müştərinin inbound zəngləri və müştəri WhatsApp-da icazə verdikdən sonra outbound zənglər.",
    callingTestDomain: "Test domeni",
    callingMessageWebhook: "Cari WhatsApp webhook",
    callingMessageWebhookHint: "Bu callback Meta-da mesajlar və webhook yoxlaması üçün istifadə olunur. Inbox call controls görünməzdən əvvəl eyni Meta app calls hadisələrinə də abunə olmalıdır.",
    callingBackendTitle: "Canlı zənglər necə işlənir",
    callingBackendHint: "LeadDrive WhatsApp API açarlarını saxlayır, Meta calls hadisələrini qəbul edir, müştərinin zəng icazəsini yazır və Meta start_call=true qaytarmadan outbound connect-i bloklayır. Meta calls abunəliyini tamamlayın, sonra Inbox-dan bir inbound və bir icazəli outbound zəngi test edin.",
    callingOpenMessagingSetup: "Əvvəl WhatsApp Business API qur",
    callingRequirementsTitle: "Hazırlıq checklist-i",
    callingRequirements: [
      "Eyni Meta app bu tenant-da saxlanan WhatsApp nömrəsinə sahibdir.",
      "WhatsApp API kanalında access token, Phone Number ID, verify token və app secret saxlanıb.",
      "Meta webhook app.leaddrivecrm.org istifadə edir və calls üçün abunədir.",
      "Bir real inbound WhatsApp zəngi və müştəri icazəsindən sonra bir outbound WhatsApp zəngi Inbox-da yoxlanıb.",
    ],
    callingCredentialStatusTitle: "Saxlanmış WhatsApp credentials",
    callingCredentialStatusHint: "Bu yoxlamalar aktiv WhatsApp Business API kanalından oxunur. Secret dəyərləri göstərilmir.",
    callingNoMessagingChannel: "Aktiv WhatsApp Business API kanalı hələ saxlanmayıb. Əvvəl messaging kanalını saxlayın, sonra bu checklist-ə qayıdın.",
    callingCredentialAccessToken: "Access token",
    callingCredentialPhoneNumberId: "Phone number ID",
    callingCredentialVerifyToken: "Verify token",
    callingCredentialAppSecret: "App secret",
    callingReady: "Hazırdır",
    callingMissing: "Çatışmır",
    callingSignedWebhookBlocked: "App Secret saxlanana qədər signed calls webhooks rədd ediləcək.",
    callingEditMessagingSetup: "WhatsApp Business API qurulmasını redaktə et",
    tabs: {
      all: "Hamısı",
      business: "Business Messaging",
      calls: "Zənglər",
      sms: "SMS",
      email: "Email",
      live: "Live Chat",
    },
    groups: {
      business: "Business Messaging",
      calls: "Zənglər",
      sms: "SMS",
      email: "Email",
      live: "Live Chat",
    },
    cards: {
      whatsappBusiness: "Meta WhatsApp Business API: WABA, şablonlar, webhook-lar və inbox cavabları.",
      tiktok: "Birbaşa TikTok mesajları · OAuth quraşdırması",
      facebook: "Facebook Messenger tenant-ın öz Meta tətbiqi ilə qoşulur.",
      instagram: "Instagram Direct — Facebook Page və ya Instagram Login ilə.",
      telegram: "Realtime müştəri dəstəyi üçün Telegram Bot qoşun.",
      telegramClientsTitle: "Telegram · müştərilər",
      telegramStaffTitle: "Telegram · əməkdaşlar",
      telegramStaff: "Əməkdaşların tapşırıqlar barədə soruşduğu və lid yaratdığı öz botunuz. Müştəri botundan ayrıdır.",
      vk: "VKontakte mesajları bütün inbox kanalları ilə birlikdə işləyir.",
      customBusiness: "Nativ inteqrasiya olmayan kanallar üçün Integrations bölməsində webhook qeydiyyatdan keçirin və daxil olan hadisələri Inbox-a yönləndirin.",
      twilioCall: "Bulud telefoniyası: gedən zənglər, jurnal, qeydlər və insight-lar.",
      threecx: "3CX PBX konnektoru: zəng hadisələri və CRM zəng tarixçəsi.",
      asterisk: "Self-hosted PBX komandaları üçün Asterisk ARI.",
      customSip: "Öz səs infrastrukturunuz üçün Custom SIP profili.",
      whatsappCalling: "Mövcud Cloud API nömrəsi üçün live WhatsApp zənglərini aktiv edin: müştərinin inbound zəngləri və müştəri WhatsApp-da icazə verdikdən sonra outbound zənglər.",
      atlSms: "Azərbaycan üçün ATL SMS çatdırılması. LeadDrive-da əsas SMS provayderidir.",
      twilioSms: "Twilio istifadə edən beynəlxalq tenant-lar üçün ehtiyat SMS provayderi.",
      vonageSms: "Vonage istifadə edən tenant-lar üçün ehtiyat SMS provayderi.",
      googleWorkspace: "Google Workspace poçtlarını SMTP/IMAP parametrləri ilə qoşun.",
      gmail: "Müştəri email-kommunikasiyası üçün Gmail-i SMTP ilə qoşun.",
      otherEmail: "Başqa email provayderini SMTP məlumatları ilə qoşun.",
      websiteChat: "LeadDrive web-chat vidcetini, launcher davranışını, AI handoff-u və eskalasiya qaydalarını tənzimləyin.",
      customLiveChat: "Xarici chat provayderi söhbətləri LeadDrive-a ötürməlidirsə, Integrations webhook-larından istifadə edin.",
    },
  },
} as const

const catalogCards = (c: (typeof copy)[LocaleKey]): CatalogCard[] => [
  {
    id: "whatsapp-business",
    tab: "business",
    channelType: "whatsapp",
    title: "WhatsApp Business Platform (API)",
    description: c.cards.whatsappBusiness,
    icon: MessageCircle,
    logo: "☎",
    badge: "Popular",
    accent: "from-orange-500/22 via-orange-500/8 to-transparent border-orange-500/25",
    action: { type: "form", channelType: "whatsapp", presetName: "WhatsApp Business" },
  },
  {
    id: "tiktok",
    tab: "business",
    title: "TikTok",
    description: c.cards.tiktok,
    icon: Sparkles,
    logo: "♪",
    badge: "OAuth",
    accent: "from-orange-500/16 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/channels/tiktok" },
  },
  {
    id: "facebook",
    tab: "business",
    channelType: "facebook",
    title: "Facebook Messenger",
    description: c.cards.facebook,
    icon: MessagesSquare,
    logo: "f",
    badge: "Popular",
    accent: "from-orange-500/18 via-orange-500/8 to-transparent border-orange-400/20",
    oauthStart: "/api/v1/social/oauth/facebook/start?from=channels-facebook",
    action: { type: "form", channelType: "facebook", presetName: "Facebook Messenger" },
  },
  {
    id: "instagram",
    tab: "business",
    channelType: "instagram",
    title: "Instagram",
    description: c.cards.instagram,
    icon: AtSign,
    logo: "◎",
    accent: "from-orange-500/18 via-stone-500/8 to-transparent border-orange-400/20",
    // Meta App Review evaluates Instagram Login separately from Facebook
    // Login. Keep the catalog action on the flow that requests the declared
    // instagram_business_* permissions.
    oauthStart: "/api/v1/social/oauth/instagram/start?from=channels-instagram",
    action: { type: "form", channelType: "instagram", presetName: "Instagram Direct" },
  },
  {
    id: "telegram",
    tab: "business",
    channelType: "telegram",
    title: c.cards.telegramClientsTitle,
    description: c.cards.telegram,
    icon: Send,
    logo: "✈",
    accent: "from-orange-500/18 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "form", channelType: "telegram", presetName: "Telegram Bot" },
  },
  {
    // The employees' bot (lib/telegram-staff) is not a ChannelConfig the form can edit: it has its own screen and
    // endpoint. Its card sits beside the customers' one so all Telegram lives in one catalog (owner, 2026-10-26).
    id: "telegram-staff",
    tab: "business",
    title: c.cards.telegramStaffTitle,
    description: c.cards.telegramStaff,
    icon: Send,
    logo: "✈",
    accent: "from-orange-500/18 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/channels/telegram-staff" },
  },
  {
    id: "vkontakte",
    tab: "business",
    channelType: "vkontakte",
    title: "VKontakte",
    description: c.cards.vk,
    icon: MessageCircle,
    logo: "VK",
    accent: "from-orange-500/16 via-zinc-500/8 to-transparent border-orange-400/20",
    action: { type: "form", channelType: "vkontakte", presetName: "VKontakte" },
  },
  {
    id: "custom-business",
    tab: "business",
    title: "Custom Channel",
    description: c.cards.customBusiness,
    icon: Webhook,
    logo: "⌘",
    accent: "from-orange-500/16 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/integrations" },
  },
  {
    id: "twilio-calls",
    tab: "calls",
    channelType: "voip",
    provider: "twilio",
    title: "Twilio",
    description: c.cards.twilioCall,
    icon: PhoneCall,
    logo: "☎",
    accent: "from-orange-500/18 via-orange-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/voip" },
  },
  {
    id: "threecx",
    tab: "calls",
    channelType: "voip",
    provider: "threecx",
    title: "3CX",
    description: c.cards.threecx,
    icon: Headphones,
    logo: "3CX",
    accent: "from-orange-500/16 via-stone-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/voip" },
  },
  {
    id: "asterisk",
    tab: "calls",
    channelType: "voip",
    provider: "asterisk",
    title: "Asterisk",
    description: c.cards.asterisk,
    icon: Network,
    logo: "*",
    accent: "from-orange-500/16 via-orange-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/voip" },
  },
  {
    id: "custom-sip",
    tab: "calls",
    channelType: "voip",
    provider: "custom-sip",
    title: "Custom SIP",
    description: c.cards.customSip,
    icon: Radio,
    logo: "SIP",
    accent: "from-stone-400/14 via-orange-500/6 to-transparent border-stone-500/25",
    action: { type: "link", href: "/settings/voip" },
  },
  {
    id: "whatsapp-business-calls",
    tab: "calls",
    provider: "whatsapp-calling",
    title: "WhatsApp Business Calling",
    description: c.cards.whatsappCalling,
    icon: MessageCircle,
    logo: "WA",
    badge: c.callingReadinessBadge,
    typeLabel: "WhatsApp Calling",
    accent: "from-orange-500/18 via-orange-500/8 to-transparent border-orange-400/20",
    action: { type: "guide", guideType: "whatsapp-calling" },
  },
  {
    id: "atl-sms",
    tab: "sms",
    channelType: "sms",
    provider: "atl",
    title: "ATL SMS",
    description: c.cards.atlSms,
    icon: Smartphone,
    logo: "ATL",
    badge: "LeadDrive default",
    accent: "from-orange-500/22 via-orange-500/8 to-transparent border-orange-500/25",
    action: { type: "form", channelType: "sms", presetName: "ATL SMS", settings: { smsProvider: "atl" } },
  },
  {
    id: "twilio-sms",
    tab: "sms",
    channelType: "sms",
    provider: "twilio",
    title: "Twilio SMS",
    description: c.cards.twilioSms,
    icon: Smartphone,
    logo: "Tw",
    accent: "from-orange-500/16 via-stone-500/8 to-transparent border-orange-400/20",
    action: { type: "form", channelType: "sms", presetName: "Twilio SMS", settings: { smsProvider: "twilio" } },
  },
  {
    id: "vonage-sms",
    tab: "sms",
    channelType: "sms",
    provider: "vonage",
    title: "Vonage SMS",
    description: c.cards.vonageSms,
    icon: Smartphone,
    logo: "V",
    accent: "from-stone-400/14 via-orange-500/6 to-transparent border-stone-500/25",
    action: { type: "form", channelType: "sms", presetName: "Vonage SMS", settings: { smsProvider: "vonage" } },
  },
  {
    id: "google-workspace",
    tab: "email",
    channelType: "email",
    title: "Google Workspace",
    description: c.cards.googleWorkspace,
    icon: Mail,
    logo: "G",
    accent: "from-orange-500/16 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "form", channelType: "email", presetName: "Google Workspace" },
  },
  {
    id: "gmail",
    tab: "email",
    channelType: "email",
    title: "Gmail",
    description: c.cards.gmail,
    icon: Mail,
    logo: "M",
    accent: "from-orange-500/16 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "form", channelType: "email", presetName: "Gmail" },
  },
  {
    id: "other-email",
    tab: "email",
    channelType: "email",
    title: "Other Email",
    description: c.cards.otherEmail,
    icon: Mail,
    logo: "✉",
    accent: "from-orange-500/16 via-stone-500/8 to-transparent border-orange-400/20",
    action: { type: "form", channelType: "email", presetName: "Email SMTP" },
  },
  {
    id: "website-chat",
    tab: "live",
    channelType: "web-chat",
    title: "Website Chat",
    description: c.cards.websiteChat,
    icon: MessageCircle,
    logo: "💬",
    accent: "from-orange-500/16 via-stone-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/web-chat" },
  },
  {
    id: "custom-live-chat",
    tab: "live",
    title: "Custom Channel (Live Chat)",
    description: c.cards.customLiveChat,
    icon: Webhook,
    logo: "⌘",
    accent: "from-orange-500/16 via-amber-500/8 to-transparent border-orange-400/20",
    action: { type: "link", href: "/settings/integrations" },
  },
]

const catalogConnectAliases: Record<string, string> = {
  whatsapp: "whatsapp-business",
  whatsapp_business: "whatsapp-business",
  whatsapp_business_platform: "whatsapp-business",
  whatsapp_business_api: "whatsapp-business",
  whatsapp_business_calls: "whatsapp-business-calls",
  "whatsapp-business-calls": "whatsapp-business-calls",
  whatsapp_calling: "whatsapp-business-calls",
  "whatsapp-calling": "whatsapp-business-calls",
  tiktok_chatwoot: "tiktok",
  "tiktok-chatwoot": "tiktok",
  facebook_messenger: "facebook",
  "facebook-messenger": "facebook",
  instagram_direct: "instagram",
  "instagram-direct": "instagram",
  telegram_bot: "telegram",
  "telegram-bot": "telegram",
  vk: "vkontakte",
  custom_business: "custom-business",
  "custom-business": "custom-business",
  custom_channel: "custom-business",
  "custom-channel": "custom-business",
  atl_sms: "atl-sms",
  "atl-sms": "atl-sms",
  twilio_sms: "twilio-sms",
  "twilio-sms": "twilio-sms",
  vonage_sms: "vonage-sms",
  "vonage-sms": "vonage-sms",
  google_workspace: "google-workspace",
  "google-workspace": "google-workspace",
  other_email: "other-email",
  "other-email": "other-email",
  live_chat: "website-chat",
  "live-chat": "website-chat",
  website_chat: "website-chat",
  "website-chat": "website-chat",
  webchat: "website-chat",
  custom_live_chat: "custom-live-chat",
  "custom-live-chat": "custom-live-chat",
  calls: "twilio-calls",
  voip: "twilio-calls",
  custom_sip: "custom-sip",
  "custom-sip": "custom-sip",
}

const guidedCatalogIds = new Set([
  "whatsapp-business",
  "tiktok",
  "facebook",
  "instagram",
  "telegram",
  "vkontakte",
  "custom-business",
  "atl-sms",
  "twilio-sms",
  "vonage-sms",
  "google-workspace",
  "gmail",
  "other-email",
  "website-chat",
  "custom-live-chat",
  "twilio-calls",
  "threecx",
  "asterisk",
  "custom-sip",
  "whatsapp-business-calls",
])

function normalizeCatalogConnectId(connectId: string) {
  return catalogConnectAliases[connectId] || connectId
}

function guideHrefForCard(card: CatalogCard) {
  return guidedCatalogIds.has(card.id) ? `/settings/channels/connect/${card.id}` : null
}

const tutorialScenes: Record<string, TutorialScene[]> = {
  whatsapp: [
    {
      provider: "Meta Business Suite",
      screenTitle: "WhatsApp accounts",
      screenUrl: "business.facebook.com/settings/whatsapp-accounts",
      leadDriveTitle: "Choose scenario: new WABA or existing keys",
      fields: ["Business Manager", "WABA ID", "phone number"],
    },
    {
      provider: "Meta Business Manager",
      screenTitle: "Business access and phone number",
      screenUrl: "business.facebook.com/settings/users",
      leadDriveTitle: "Confirm admin access before opening the form",
      fields: ["admin role", "verified business", "display phone"],
    },
    {
      provider: "Meta for Developers",
      screenTitle: "Webhook callback",
      screenUrl: "developers.facebook.com/apps/webhooks",
      leadDriveTitle: "Copy callback URL and verify token into Meta",
      fields: ["callback URL", "verify token", "messages webhook"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Save and test WhatsApp",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save the channel and send one approved template",
      fields: ["access token", "phone number ID", "template name"],
    },
  ],
  whatsappCalling: [
    {
      provider: "Meta for Developers",
      screenTitle: "Correct Meta app",
      screenUrl: "developers.facebook.com/apps/{app-id}/settings/basic",
      leadDriveTitle: "Match the Meta app to the WhatsApp number saved in LeadDrive",
      fields: ["App ID", "App Secret", "Phone Number ID"],
    },
    {
      provider: "Meta Webhooks",
      screenTitle: "WhatsApp configuration",
      screenUrl: "developers.facebook.com/apps/{app-id}/use_cases",
      leadDriveTitle: "Paste the LeadDrive callback and subscribe calls",
      fields: ["callback URL", "verify token", "calls event"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "WhatsApp Business API credentials",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save the existing WhatsApp API channel keys",
      fields: ["access token", "Phone Number ID", "app secret"],
    },
    {
      provider: "LeadDrive Inbox",
      screenTitle: "Incoming call test",
      screenUrl: "app.leaddrivecrm.org/inbox",
      leadDriveTitle: "Ask the client to call the WhatsApp business number",
      fields: ["Inbox", "Calls tab", "answer/reject/end"],
    },
  ],
  tiktok: [
    {
      provider: "Chatwoot",
      screenTitle: "TikTok inbox",
      screenUrl: "chatwoot.example.com/app/accounts/inboxes",
      leadDriveTitle: "Create or select TikTok inbox",
      fields: ["inbox ID", "account ID", "channel name"],
    },
    {
      provider: "Chatwoot",
      screenTitle: "Webhook and access token",
      screenUrl: "chatwoot.example.com/profile/settings/api",
      leadDriveTitle: "Copy Chatwoot credentials",
      fields: ["base URL", "access token", "webhook URL"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "TikTok via Chatwoot",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save Chatwoot channel with provider = TikTok",
      fields: ["provider", "Chatwoot URL", "access token"],
    },
    {
      provider: "LeadDrive Inbox",
      screenTitle: "Incoming TikTok DM",
      screenUrl: "app.leaddrivecrm.org/inbox",
      leadDriveTitle: "Confirm that one TikTok DM appears in Inbox",
      fields: ["sender", "last message", "assigned queue"],
    },
  ],
  meta: [
    {
      provider: "Meta for Developers",
      screenTitle: "Facebook app",
      screenUrl: "developers.facebook.com/apps",
      leadDriveTitle: "Open the tenant's Meta app",
      fields: ["app ID", "app secret", "business verification"],
    },
    {
      provider: "Facebook",
      screenTitle: "Page or Instagram account",
      screenUrl: "facebook.com/settings?tab=linked_instagram",
      leadDriveTitle: "Select the exact page or business account",
      fields: ["page ID", "Instagram business ID", "page access"],
    },
    {
      provider: "Meta permissions",
      screenTitle: "Messaging permissions",
      screenUrl: "developers.facebook.com/apps/review",
      leadDriveTitle: "Grant messaging and webhook permissions",
      fields: ["pages_messaging", "instagram_manage_messages", "webhooks"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Save and verify Inbox delivery",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save the channel and send one inbound test message",
      fields: ["page token", "app secret", "verify token"],
    },
  ],
  bot: [
    {
      provider: "Provider bot console",
      screenTitle: "Create bot",
      screenUrl: "t.me/BotFather",
      leadDriveTitle: "Create or select the bot that will talk to customers",
      fields: ["bot username", "bot token", "bot status"],
    },
    {
      provider: "Provider bot console",
      screenTitle: "Copy access token",
      screenUrl: "provider.example.com/bot/settings",
      leadDriveTitle: "Copy the token exactly once",
      fields: ["access token", "webhook permissions", "bot ID"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Paste token",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save the bot token in the channel form",
      fields: ["channel name", "bot token", "webhook URL"],
    },
    {
      provider: "LeadDrive Inbox",
      screenTitle: "First inbound message",
      screenUrl: "app.leaddrivecrm.org/inbox",
      leadDriveTitle: "Send one message to the bot and verify routing",
      fields: ["conversation", "contact", "assigned user"],
    },
  ],
  smsAtl: [
    {
      provider: "ATL SMS portal",
      screenTitle: "Sender profile",
      screenUrl: "sms.atl.example.com/senders",
      leadDriveTitle: "Prepare ATL account and sender name",
      fields: ["sender name", "account status", "allowed routes"],
    },
    {
      provider: "ATL SMS portal",
      screenTitle: "API credentials",
      screenUrl: "sms.atl.example.com/api",
      leadDriveTitle: "Copy API credentials",
      fields: ["API key", "API secret", "sender ID"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "ATL SMS channel",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save ATL as the SMS provider",
      fields: ["smsProvider", "sender ID", "API key"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Delivery test",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Send a test SMS and check delivery status",
      fields: ["recipient number", "message", "delivery result"],
    },
  ],
  smsGeneric: [
    {
      provider: "SMS provider",
      screenTitle: "API dashboard",
      screenUrl: "provider.example.com/sms/api",
      leadDriveTitle: "Open provider credentials",
      fields: ["API key", "API secret", "account SID"],
    },
    {
      provider: "SMS provider",
      screenTitle: "Sending number",
      screenUrl: "provider.example.com/phone-numbers",
      leadDriveTitle: "Choose the approved sender number",
      fields: ["phone number", "country", "SMS capability"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "SMS channel form",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Paste provider credentials into LeadDrive",
      fields: ["provider", "sender number", "API key"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Test SMS",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Send one test SMS before using automation",
      fields: ["recipient", "message", "status"],
    },
  ],
  emailGoogle: [
    {
      provider: "Google Admin",
      screenTitle: "Workspace access",
      screenUrl: "admin.google.com/ac/apps",
      leadDriveTitle: "Confirm admin approval path",
      fields: ["admin role", "mailbox", "security policy"],
    },
    {
      provider: "Google Account",
      screenTitle: "App password or SMTP access",
      screenUrl: "myaccount.google.com/security",
      leadDriveTitle: "Prepare mailbox credentials",
      fields: ["email", "app password", "2-step verification"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Mailbox channel",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save SMTP/IMAP settings",
      fields: ["SMTP host", "port", "TLS"],
    },
    {
      provider: "LeadDrive Inbox",
      screenTitle: "Email test",
      screenUrl: "app.leaddrivecrm.org/inbox",
      leadDriveTitle: "Send and receive one test email",
      fields: ["from address", "subject", "thread"],
    },
  ],
  emailSmtp: [
    {
      provider: "Mail provider",
      screenTitle: "Security settings",
      screenUrl: "mail.example.com/security",
      leadDriveTitle: "Create app password if required",
      fields: ["email", "app password", "allowed login"],
    },
    {
      provider: "Mail provider",
      screenTitle: "SMTP settings",
      screenUrl: "mail.example.com/smtp",
      leadDriveTitle: "Copy SMTP server and port",
      fields: ["SMTP host", "port", "TLS/SSL"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Email channel form",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Paste mailbox credentials into LeadDrive",
      fields: ["email", "SMTP host", "password"],
    },
    {
      provider: "LeadDrive Inbox",
      screenTitle: "Forwarding test",
      screenUrl: "app.leaddrivecrm.org/inbox",
      leadDriveTitle: "Validate that replies land in Inbox",
      fields: ["outbound test", "inbound reply", "contact match"],
    },
  ],
  generic: [
    {
      provider: "Provider console",
      screenTitle: "Integration settings",
      screenUrl: "provider.example.com/integrations",
      leadDriveTitle: "Prepare webhook URL and credentials",
      fields: ["API key", "webhook URL", "secret"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Channel identifier",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Choose the channel type and provider",
      fields: ["channel type", "provider", "config name"],
    },
    {
      provider: "LeadDrive",
      screenTitle: "Save channel",
      screenUrl: "app.leaddrivecrm.org/settings/channels",
      leadDriveTitle: "Save the credentials",
      fields: ["credential fields", "active switch", "webhook status"],
    },
    {
      provider: "LeadDrive Inbox",
      screenTitle: "Verification",
      screenUrl: "app.leaddrivecrm.org/inbox",
      leadDriveTitle: "Verify one inbound and one outbound message",
      fields: ["inbound event", "reply", "delivery status"],
    },
  ],
}

const tutorialCopy: Record<LocaleKey, {
  title: string
  preview: string
  chapters: string
  ready: string
  play: string
  pause: string
  previous: string
  next: string
  replay: string
  frame: string
  fieldLabel: string
  leadDriveLabel: string
  duration: string
  descriptions: Record<string, string>
  steps: Record<string, string[]>
}> = {
  en: {
    title: "Setup guide",
    preview: "Guided setup preview",
    chapters: "Setup steps",
    ready: "Built for this channel",
    play: "Auto-play",
    pause: "Pause",
    previous: "Previous",
    next: "Next",
    replay: "Start over",
    frame: "Step",
    fieldLabel: "Field",
    leadDriveLabel: "LeadDrive",
    duration: "4 steps",
    descriptions: {
      whatsapp: "WABA choice, Meta requirements, webhook verification and a safe test send.",
      whatsappCalling: "Exact Meta app, webhook subscription and the inbound-call test in Inbox.",
      tiktok: "How TikTok DMs enter LeadDrive through the Chatwoot bridge.",
      meta: "Meta permission flow for Facebook Messenger and Instagram Direct.",
      bot: "Bot token setup, webhook check and first inbound message validation.",
      smsAtl: "ATL sender setup, API credentials and first SMS delivery check.",
      smsGeneric: "Provider credentials, sender number and delivery verification.",
      emailGoogle: "Google Workspace mailbox requirements and admin approval path.",
      emailSmtp: "SMTP credentials, app password and forwarding validation.",
      generic: "What to prepare, where to paste credentials and how to verify the channel.",
    },
    steps: {
      whatsapp: ["Choose new or existing WhatsApp Business account", "Check Meta Business access and phone number", "Copy webhook URL and verify token", "Send one test message from LeadDrive"],
      whatsappCalling: ["Open the same Meta app that owns the WhatsApp number saved in LeadDrive", "Copy App Secret from App settings -> Basic and save it in the WhatsApp API channel", "In WhatsApp configuration, set the LeadDrive callback and verify token, then subscribe calls", "Ask the client to call the WhatsApp business number; answer, reject or end it from Inbox"],
      tiktok: ["Create or select the TikTok inbox in Chatwoot", "Copy Chatwoot webhook and access token", "Save the channel as TikTok in LeadDrive", "Confirm that one TikTok DM appears in Inbox"],
      meta: ["Start the Meta connection flow", "Select the page or Instagram business account", "Grant messaging permissions", "Return to LeadDrive and verify Inbox delivery"],
      bot: ["Create or select an existing bot", "Copy the bot access token", "Paste the token into LeadDrive", "Send one inbound message to confirm routing"],
      smsAtl: ["Prepare ATL account and sender name", "Paste ATL API credentials", "Save the sender number or sender ID", "Send one test SMS and check delivery"],
      smsGeneric: ["Copy provider API credentials", "Select or paste the sending number", "Save the channel in LeadDrive", "Send one test SMS"],
      emailGoogle: ["Confirm Google Workspace admin access", "Allow the LeadDrive mail connection", "Save mailbox settings", "Send and receive one test email"],
      emailSmtp: ["Create an app password if required", "Enter email, SMTP server and port", "Enable TLS/SSL when required", "Validate forwarding into Inbox"],
      generic: ["Prepare webhook URL and credentials", "Choose the channel identifier", "Save the channel", "Verify one inbound and one outbound message"],
    },
  },
  ru: {
    title: "Справка по подключению",
    preview: "Пошаговый сценарий подключения",
    chapters: "Шаги подключения",
    ready: "Собрано под этот канал",
    play: "Автопрокрутка",
    pause: "Пауза",
    previous: "Назад",
    next: "Дальше",
    replay: "Сначала",
    frame: "Шаг",
    fieldLabel: "Поле",
    leadDriveLabel: "LeadDrive",
    duration: "4 шага",
    descriptions: {
      whatsapp: "Выбор WABA, требования Meta, проверка webhook и безопасная тестовая отправка.",
      whatsappCalling: "Точное Meta-приложение, подписка webhook и проверка входящего плюс разрешённого исходящего звонка в Inbox.",
      tiktok: "Как TikTok DM попадают в LeadDrive через Chatwoot bridge.",
      meta: "Права Meta для Facebook Messenger и Instagram Direct.",
      bot: "Bot token, проверка webhook и первое входящее сообщение.",
      smsAtl: "Настройка ATL sender, API‑ключи и первая проверка SMS‑доставки.",
      smsGeneric: "Ключи провайдера, номер отправителя и проверка доставки.",
      emailGoogle: "Требования Google Workspace и путь через администратора.",
      emailSmtp: "SMTP‑доступы, app password и проверка пересылки.",
      generic: "Что подготовить, куда вставить ключи и как проверить канал.",
    },
    steps: {
      whatsapp: ["Выбрать новый или существующий WhatsApp Business аккаунт", "Проверить доступ к Meta Business и номеру", "Скопировать webhook URL и verify token", "Отправить одно тестовое сообщение из LeadDrive"],
      whatsappCalling: ["Откройте то же Meta app, к которому привязан WhatsApp-номер, сохранённый в LeadDrive", "Скопируйте App Secret из App settings -> Basic и сохраните его в WhatsApp API канале", "В WhatsApp configuration вставьте callback LeadDrive и verify token, затем подпишите событие calls", "Попросите клиента позвонить на WhatsApp business номер; ответьте, отклоните или завершите звонок в Inbox"],
      tiktok: ["Создать или выбрать TikTok inbox в Chatwoot", "Скопировать webhook и access token из Chatwoot", "Сохранить канал как TikTok в LeadDrive", "Проверить, что один TikTok DM пришёл в Inbox"],
      meta: ["Запустить подключение Meta", "Выбрать страницу или Instagram business аккаунт", "Выдать права на сообщения", "Вернуться в LeadDrive и проверить Inbox"],
      bot: ["Создать или выбрать существующего бота", "Скопировать bot access token", "Вставить token в LeadDrive", "Отправить входящее сообщение и проверить routing"],
      smsAtl: ["Подготовить ATL аккаунт и sender name", "Вставить ATL API‑доступы", "Сохранить номер или sender ID", "Отправить тестовое SMS и проверить доставку"],
      smsGeneric: ["Скопировать API‑ключи провайдера", "Выбрать или вставить номер отправителя", "Сохранить канал в LeadDrive", "Отправить одно тестовое SMS"],
      emailGoogle: ["Проверить доступ администратора Google Workspace", "Разрешить почтовое подключение LeadDrive", "Сохранить mailbox settings", "Отправить и принять тестовый email"],
      emailSmtp: ["Создать app password, если требуется", "Ввести email, SMTP server и port", "Включить TLS/SSL при необходимости", "Проверить пересылку в Inbox"],
      generic: ["Подготовить webhook URL и ключи", "Выбрать идентификатор канала", "Сохранить канал", "Проверить одно входящее и одно исходящее сообщение"],
    },
  },
  az: {
    title: "Qoşulma yardımı",
    preview: "Addım-addım qoşulma ssenarisi",
    chapters: "Qoşulma addımları",
    ready: "Bu kanal üçün hazırlanıb",
    play: "Avtomatik bax",
    pause: "Pauza",
    previous: "Geri",
    next: "İrəli",
    replay: "Yenidən",
    frame: "Addım",
    fieldLabel: "Sahə",
    leadDriveLabel: "LeadDrive",
    duration: "4 addım",
    descriptions: {
      whatsapp: "WABA seçimi, Meta tələbləri, webhook yoxlaması və təhlükəsiz test mesajı.",
      whatsappCalling: "Düzgün Meta app, webhook abunəliyi və Inbox-da inbound plus icazəli outbound zəng testi.",
      tiktok: "TikTok DM-lərinin Chatwoot bridge vasitəsilə LeadDrive-a necə gəldiyi.",
      meta: "Facebook Messenger və Instagram Direct üçün Meta icazə axını.",
      bot: "Bot token, webhook yoxlaması və ilk gələn mesajın təsdiqi.",
      smsAtl: "ATL sender qurulması, API açarları və ilk SMS çatdırılma testi.",
      smsGeneric: "Provayder açarları, göndərən nömrə və çatdırılma yoxlaması.",
      emailGoogle: "Google Workspace mailbox tələbləri və admin təsdiqi.",
      emailSmtp: "SMTP məlumatları, app password və yönləndirmə yoxlaması.",
      generic: "Nə hazırlamaq, açarları hara yazmaq və kanalı necə yoxlamaq.",
    },
    steps: {
      whatsapp: ["Yeni və ya mövcud WhatsApp Business hesabını seçin", "Meta Business girişi və nömrəni yoxlayın", "Webhook URL və verify token-i kopyalayın", "LeadDrive-dan bir test mesajı göndərin"],
      whatsappCalling: ["LeadDrive-da saxlanan WhatsApp nömrəsinə bağlı eyni Meta app-i açın", "App settings -> Basic bölməsindən App Secret-i kopyalayıb WhatsApp API kanalında saxlayın", "WhatsApp configuration-da LeadDrive callback və verify token yazın, sonra calls event-ə abunə olun", "Müştəridən WhatsApp business nömrəsinə zəng etməsini istəyin; Inbox-da cavablayın, rədd edin və ya bitirin"],
      tiktok: ["Chatwoot-da TikTok inbox yaradın və ya seçin", "Chatwoot webhook və access token-i kopyalayın", "LeadDrive-da kanalı TikTok kimi saxlayın", "Bir TikTok DM-in Inbox-a gəldiyini yoxlayın"],
      meta: ["Meta qoşulma axınını başladın", "Page və ya Instagram business hesabını seçin", "Mesaj icazələrini verin", "LeadDrive-a qayıdıb Inbox çatdırılmasını yoxlayın"],
      bot: ["Yeni bot yaradın və ya mövcud botu seçin", "Bot access token-i kopyalayın", "Token-i LeadDrive-a yazın", "Bir gələn mesaj göndərib routing-i yoxlayın"],
      smsAtl: ["ATL hesabı və sender name hazırlayın", "ATL API məlumatlarını yazın", "Nömrə və ya sender ID saxlayın", "Test SMS göndərib çatdırılmanı yoxlayın"],
      smsGeneric: ["Provayder API açarlarını kopyalayın", "Göndərən nömrəni seçin və ya yazın", "Kanalı LeadDrive-da saxlayın", "Bir test SMS göndərin"],
      emailGoogle: ["Google Workspace admin girişini yoxlayın", "LeadDrive mail qoşulmasına icazə verin", "Mailbox parametrlərini saxlayın", "Bir test email göndərin və qəbul edin"],
      emailSmtp: ["Lazımdırsa app password yaradın", "Email, SMTP server və port yazın", "Lazımdırsa TLS/SSL aktiv edin", "Inbox-a yönləndirməni yoxlayın"],
      generic: ["Webhook URL və açarları hazırlayın", "Kanal identifikatorunu seçin", "Kanalı saxlayın", "Bir gələn və bir gedən mesajı yoxlayın"],
    },
  },
}

function tutorialKeyForCard(card: CatalogCard) {
  if (card.id === "whatsapp-business-calls") return "whatsappCalling"
  if (card.channelType === "whatsapp") return "whatsapp"
  if (card.id === "tiktok") return "tiktok"
  if (card.channelType === "facebook" || card.channelType === "instagram") return "meta"
  if (card.channelType === "telegram" || card.channelType === "vkontakte") return "bot"
  if (card.id === "atl-sms") return "smsAtl"
  if (card.channelType === "sms") return "smsGeneric"
  if (card.id === "google-workspace") return "emailGoogle"
  if (card.channelType === "email") return "emailSmtp"
  return "generic"
}

function tutorialForCard(card: CatalogCard, locale: LocaleKey): ChannelTutorial {
  const t = tutorialCopy[locale]
  const key = tutorialKeyForCard(card)
  return {
    key,
    duration: t.duration,
    description: t.descriptions[key] || t.descriptions.generic,
    steps: t.steps[key] || t.steps.generic,
  }
}

function sceneForTutorial(key: string, index: number) {
  const scenes = tutorialScenes[key] || tutorialScenes.generic
  return scenes[Math.min(index, scenes.length - 1)] || scenes[0]
}

function normalizeLocale(locale: string): LocaleKey {
  if (locale.startsWith("ru")) return "ru"
  if (locale.startsWith("az")) return "az"
  return "en"
}

function isInstagramLoginRow(settings: unknown): boolean {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return false
  const s = settings as Record<string, unknown>
  return s.igLogin === true && s.appReviewOnly !== true
}

function channelProvider(channel: ChannelConfig): string | undefined {
  const settings = channel.settings || {}
  if (channel.channelType === "sms") {
    if (typeof settings.smsProvider === "string") return settings.smsProvider
    if (typeof settings.accountSid === "string" || channel.phoneNumber) return "twilio"
    return "atl"
  }
  if (channel.channelType === "voip") {
    return typeof settings.provider === "string" ? settings.provider : "twilio"
  }
  if (channel.channelType === "chatwoot") {
    return typeof settings.provider === "string" ? settings.provider : undefined
  }
  return undefined
}

function channelMatchesCard(card: CatalogCard, channel: ChannelConfig) {
  if (!card.channelType || channel.channelType !== card.channelType) return false
  if (!card.provider) return true
  return channelProvider(channel) === card.provider
}

/**
 * A Meta row that is not live is not automatically a "draft". Three different things break delivery
 * and each needs a different action from the user: nothing came back from Meta (draft → finish the
 * OAuth), the row is switched off (paused → switch it on), or Meta refused the message subscription
 * (needsReconnect → re-run OAuth and grant the messaging permission). Labelling all three "Draft"
 * would send two of the three users to the wrong fix. A fourth, claimedElsewhere, has no fix the user can
 * apply at all: another workspace connected the same account first and the webhook routes to it, so the
 * copy sends them to support instead of to a button. A fifth, subscriptionPending, is not a failure: a
 * staged App Review connect deliberately asks Meta for nothing, so the row says "connected for App
 * Review, message subscription not requested yet" instead of claiming a refusal and sending the user back
 * through OAuth.
 */
function cardBrokenBadge(c: (typeof copy)[LocaleKey], state: ChannelConnectionState, claimed: ClaimedElsewhereCopy) {
  if (state === "draft") return c.cardDraftBadge
  if (state === "paused") return c.cardPausedBadge
  if (state === "claimedElsewhere") return claimed.badge
  if (state === "subscriptionPending") return c.cardAppReviewBadge
  if (state === "needsReconnect") return c.cardReconnectBadge
  return null
}

function cardBrokenStatus(c: (typeof copy)[LocaleKey], state: ChannelConnectionState, claimed: ClaimedElsewhereCopy) {
  if (state === "draft") return c.cardDraftStatus
  if (state === "paused") return c.cardPausedStatus
  if (state === "claimedElsewhere") return claimed.status
  if (state === "subscriptionPending") return c.cardAppReviewStatus
  if (state === "needsReconnect") return c.cardReconnectStatus
  return null
}

function cardBrokenHint(c: (typeof copy)[LocaleKey], state: ChannelConnectionState, claimed: ClaimedElsewhereCopy) {
  if (state === "draft") return c.cardDraftHint
  if (state === "paused") return c.cardPausedHint
  if (state === "claimedElsewhere") return claimed.hint
  if (state === "subscriptionPending") return c.cardAppReviewHint
  if (state === "needsReconnect") return c.cardReconnectHint
  return null
}

function explainWhatsAppTestError(message: string, c: (typeof copy)[LocaleKey]) {
  const normalized = message.toLowerCase()
  if (normalized.includes("#131058") || (normalized.includes("hello_world") && normalized.includes("public test"))) {
    return c.publicTemplateError
  }
  return message
}

export default function ChannelsPage() {
  return (
    <>
      {/* «Помощник настройки» for a company whose only thing to set up is its channels. An offer, not a gate. */}
      <SetupHelperInvite home="channels" quiet className="mb-5" />
      <Suspense fallback={<div className="min-h-[70vh] rounded-xl border bg-card" />}>
        <ChannelsPageInner />
      </Suspense>
    </>
  )
}

function ChannelsPageInner() {
  const { data: session } = useSession()
  const t = useTranslations("settings")
  const tc = useTranslations("common")
  const locale = normalizeLocale(useLocale())
  const router = useRouter()
  const searchParams = useSearchParams()
  const c = copy[locale]
  const claimedCopy: ClaimedElsewhereCopy = {
    badge: t("channelClaimedElsewhere.badge"),
    status: t("channelClaimedElsewhere.status"),
    hint: t("channelClaimedElsewhere.hint"),
  }
  useAutoTour("channels")

  const [channels, setChannels] = useState<ChannelConfig[]>([])
  const [loading, setLoading] = useState(true)
  const [listFailed, setListFailed] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [connectCard, setConnectCard] = useState<CatalogCard | null>(null)
  const [connectMode, setConnectMode] = useState<"new" | "existing">("new")
  const [tutorialOpen, setTutorialOpen] = useState(false)
  const [tutorialPlaying, setTutorialPlaying] = useState(true)
  const [tutorialStepIndex, setTutorialStepIndex] = useState(0)
  const [lockFormChannelType, setLockFormChannelType] = useState(false)
  const [editData, setEditData] = useState<(Partial<ChannelConfig> & { settings?: Record<string, unknown> }) | undefined>()
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleteName, setDeleteName] = useState("")
  const [deleteKind, setDeleteKind] = useState<ChannelRemovalKind>("delete")
  // Facebook/Instagram rows also feed Social Monitoring; their confirm text says it stops too.
  const [deleteMonitored, setDeleteMonitored] = useState(false)
  const [testPhone, setTestPhone] = useState("")
  const [testTemplateName, setTestTemplateName] = useState("hello_world")
  const [testLanguageCode, setTestLanguageCode] = useState("en_US")
  const [testChannelId, setTestChannelId] = useState<string | null>(null)
  const [testSending, setTestSending] = useState(false)
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null)
  const [reducedTutorialMotion, setReducedTutorialMotion] = useState(false)
  const orgId = session?.user?.organizationId
  const orgSlug = session?.user?.organizationSlug

  const cards = useMemo(() => catalogCards(c), [c])
  const whatsappCallingWebhook = whatsappWebhookUrl(orgSlug)

  const fetchChannels = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/channels", {
        headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
      })
      if (res.ok) {
        const result = await res.json()
        setChannels(result.data || [])
        setListFailed(false)
      } else {
        setListFailed(true)
      }
    } catch (err) {
      console.error(err)
      setListFailed(true)
    } finally {
      setLoading(false)
    }
  }, [orgId])

  useEffect(() => { fetchChannels() }, [fetchChannels])

  // The employees' Telegram bot is not a ChannelConfig the list route returns; its card asks its own endpoint.
  // Unknown (no answer) stays null, so the card never claims "not connected" for a bot it could not ask about.
  const [staffBot, setStaffBot] = useState<{ connected: boolean; botUsername: string | null } | null>(null)
  useEffect(() => {
    let alive = true
    fetch("/api/v1/settings/telegram-bot", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { success?: boolean; data?: { connected?: boolean; botUsername?: string | null } } | null) => {
        if (alive && body?.success && body.data) {
          setStaffBot({ connected: Boolean(body.data.connected), botUsername: body.data.botUsername ?? null })
        }
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // The WhatsApp tile starts Meta's Embedded Signup itself (components/channels/whatsapp-embedded-signup).
  // What a WhatsApp number is for — the inbox only, or Service Desk tickets
  // (components/channels/whatsapp-number-purpose). The window opens by itself for a number that was
  // just connected, and from «Изменить» on a number's row.
  const [purposeTarget, setPurposeTarget] = useState<{ channelId: string; justConnected: boolean } | null>(null)
  const whatsappSignup = useWhatsAppEmbeddedSignup({
    cancelledMessage: c.esCancelled,
    failedMessage: c.esFailed,
    onConnected: (channelId) => {
      void fetchChannels()
      setPurposeTarget({ channelId, justConnected: true })
    },
  })
  // The tile asks before it decides. One click used to start Meta's dialog on the path that moves the
  // number to the API — and a number that has moved cannot go back: the Deregister API refuses a
  // number that lives in the WhatsApp Business app. For a shop run from one phone that is the whole
  // business's WhatsApp, so the irreversible choice is not something a tile makes on its own.
  const purposeRow = purposeTarget
    ? channels.find((channel) => channel.id === purposeTarget.channelId && channel.channelType === "whatsapp") || null
    : null
  const [whatsappChoosing, setWhatsappChoosing] = useState(false)
  const [whatsappExplaining, setWhatsappExplaining] = useState(false)

  // Back from Meta's login (lib/social/oauth-return): `?oauth=facebook|instagram` plus what the callback
  // reports — `connected`, `pages`, `ig`, or `error` — and `channelId`, the row it wired or started from.
  // The banner judges that named row only (checked against this session's own list and the type), with the
  // same rule as the connect page (lib/channels/meta-oauth-return-banner).
  const oauthType = searchParams.get("oauth")
  const oauthChannelType = oauthType === "facebook" || oauthType === "instagram" ? oauthType : null
  const oauthConnected = oauthChannelType ? searchParams.get("connected") : null
  const oauthError = oauthChannelType ? searchParams.get("error") : null
  const oauthChannelId = oauthChannelType ? searchParams.get("channelId") : null
  const oauthRow = oauthChannelId
    ? channels.find((channel) => channel.id === oauthChannelId && channel.channelType === oauthChannelType) || null
    : null
  const oauthBanner = oauthChannelType && oauthConnected
    ? metaOAuthReturnBanner({
        locale,
        channelType: oauthChannelType,
        pages: searchParams.get("pages"),
        ig: searchParams.get("ig"),
        row: oauthRow,
        listUnknown: !orgId || loading || listFailed,
        listFailed,
        rowsOfTypeExist: channels.some((channel) => channel.channelType === oauthChannelType),
        claimedElsewhere: { title: t("channelClaimedElsewhere.title"), reason: t("channelClaimedElsewhere.reason") },
      })
    : null
  const dismissOAuthResult = () => router.replace("/settings/channels")

  useEffect(() => {
    const connectId = searchParams.get("connect")
    if (!connectId) return
    const normalizedConnectId = normalizeCatalogConnectId(connectId)
    const card = cards.find((item) => item.id === normalizedConnectId)
    const mode = searchParams.get("mode") === "existing" ? "existing" : "new"
    if (card) {
      router.replace(`/settings/channels/connect/${card.id}?mode=${mode}`)
      return
    }
    router.replace("/settings/channels")
  }, [cards, router, searchParams])

  // The confirm dialog shows what this throws and stays open. It used to refetch whatever the answer was, so a refused
  // delete — every press of the trash on a VoIP card met a 403 — closed the dialog and left the row with nothing on
  // screen saying why. A 403 carries its reason in `message` next to a bare "Forbidden" in `error`, so `message` goes
  // first; an answer without either (a proxy's HTML error page) still needs words, or the dialog's alert stays empty.
  const handleDelete = async () => {
    if (!deleteId) return
    const res = await fetch(`/api/v1/channels/${deleteId}`, {
      method: "DELETE",
      headers: orgId ? { "x-organization-id": String(orgId) } : {} as Record<string, string>,
    })
    fetchChannels()
    if (res.ok) return
    const body = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null
    const reason = [body?.message, body?.error].find((value): value is string => typeof value === "string" && value.trim() !== "")
    throw new Error(reason || tc("errorDeleteFailed"))
  }

  const sendTestWhatsApp = async () => {
    if (!testPhone || !testChannelId) return
    setTestSending(true)
    setTestResult(null)
    try {
      const res = await fetch("/api/v1/channels/whatsapp/test", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(orgId ? { "x-organization-id": String(orgId) } : {}),
        },
        body: JSON.stringify({
          to: testPhone,
          channelConfigId: testChannelId,
          templateName: testTemplateName.trim() || "hello_world",
          languageCode: testLanguageCode.trim() || "en_US",
        }),
      })
      const data = await res.json()
      const rawError = typeof data.error === "string" ? data.error : c.sendError
      setTestResult({
        success: res.ok && Boolean(data.success),
        message: res.ok && data.success ? c.messageSent : explainWhatsAppTestError(rawError, c),
      })
    } catch (error) {
      setTestResult({ success: false, message: error instanceof Error ? error.message : c.sendError })
    } finally {
      setTestSending(false)
    }
  }

  const openNewChannel = (card: CatalogCard) => {
    const guideHref = guideHrefForCard(card)
    if (guideHref) {
      router.push(`${guideHref}?mode=new`)
      return
    }
    if (card.action.type === "link") {
      router.push(card.action.href)
      return
    }
    if (card.action.type !== "form") return
    setTutorialOpen(false)
    setConnectCard(card)
    setConnectMode("new")
  }

  const startManualSetup = () => {
    if (!connectCard || connectCard.action.type !== "form") return
    setEditData({
      channelType: connectCard.action.channelType,
      configName: connectCard.action.presetName,
      settings: connectCard.action.settings,
      isActive: true,
    })
    setLockFormChannelType(true)
    setConnectCard(null)
    setShowForm(true)
  }

  const connectedByCard = useMemo(() => {
    const map = new Map<string, ChannelConfig>()
    const primaryIds = new Set<string>()
    for (const card of cards) {
      const matches = channels.filter((channel) => channelMatchesCard(card, channel))
      // Prefer a row that actually delivers. A Model B tenant keeps TWO facebook rows: the Meta-app
      // config row (appId/appSecret/verifyToken, no page) and the page row the OAuth callback writes.
      // The card must describe the delivering one instead of whichever the API ordered first.
      // For every other channel type this only prefers a switched-on row over a switched-off one.
      const connected = matches.find((channel) => channelIsLiveConnection(channel)) || matches[0]
      if (connected) {
        map.set(card.id, connected)
        primaryIds.add(connected.id)
      }
    }
    return { map, primaryIds }
  }, [cards, channels])

  const connectedForCard = (card: CatalogCard) => connectedByCard.map.get(card.id)
  const whatsappBusinessChannel =
    connectedByCard.map.get("whatsapp-business")
    || channels.find((channel) => channel.channelType === "whatsapp" && channel.isActive)
  const whatsappCallingCredentialChecks = whatsappBusinessChannel
    ? [
        { label: c.callingCredentialAccessToken, ready: Boolean(whatsappBusinessChannel.hasAccessToken) },
        { label: c.callingCredentialPhoneNumberId, ready: Boolean(whatsappBusinessChannel.hasPhoneNumberId) },
        { label: c.callingCredentialVerifyToken, ready: Boolean(whatsappBusinessChannel.hasVerifyToken) },
        { label: c.callingCredentialAppSecret, ready: Boolean(whatsappBusinessChannel.hasAppSecret) },
      ]
    : []
  const whatsappCallingCredentialsReady =
    whatsappCallingCredentialChecks.length > 0
    && whatsappCallingCredentialChecks.every((check) => check.ready)
  // Edit opens the channel's form in a small window over the catalog — the form already says whether the
  // channel delivers and why not (lib/channels/live-connection), so the old detour through the setup
  // wizard's pages added nothing but clicks.
  const editExistingChannel = (channel: ChannelConfig) => {
    setEditData({ ...channel, settings: channel.settings || undefined })
    setLockFormChannelType(true)
    setShowForm(true)
  }

  // Telephony is not here: VoIP providers and WhatsApp Calling are set up under VoIP calls, which has its
  // own menu entry (owner, 2026-10-03: «почему телефония в этом разделе»). Their cards stay in the catalog
  // list only so old `?connect=` links still resolve.
  const tileGroups = (["business", "sms", "email", "live"] as const)
    .map((group) => ({ group, cards: cards.filter((card) => card.tab === group && card.action.type !== "disabled") }))
    .filter((entry) => entry.cards.length > 0)
  // A row that belongs to its own screen (lib/channels/dedicated-channel-types) is not listed here: VoIP rows live under
  // VoIP calls, Social Monitoring's settings rows and the Slack/Teams notification hooks on their own screens. The list
  // used to offer them the channel form's Edit and a Delete — which the channels API refuses — and the "active" count
  // counted them.
  // Native TikTok credentials/status are managed only on its dedicated OAuth screen.
  // A generic active ChannelConfig cannot prove its webhook subscription is ready.
  const listedChannels = channels.filter((channel) => !isDedicatedChannelType(channel.channelType) && channel.channelType !== "tiktok_messaging")

  // "N active" sits next to a green check, so it has to mean "N channels that actually work". An
  // empty Meta row is created with isActive=true, so counting isActive alone counted drafts as wins.
  // The isActive term is now implied by the predicate for every type; it stays as a cheap guard for
  // callers that hand us a row with the column unselected.
  const activeCount = listedChannels.filter((cn) => cn.isActive && channelIsLiveConnection(cn)).length
  const ConnectIcon = connectCard?.icon
  const connectTutorial = useMemo(
    () => (connectCard ? tutorialForCard(connectCard, locale) : null),
    [connectCard, locale]
  )
  const tutorialUi = tutorialCopy[locale]
  const tutorialSteps = connectTutorial?.steps || []
  const connectResources = connectCard
    ? [
        { label: c.resourceGuide, icon: BookOpen, stepIndex: 0 },
        { label: c.resourcePricing, icon: CircleDot, stepIndex: Math.min(1, Math.max(tutorialSteps.length - 1, 0)) },
        { label: c.resourceHelp, icon: ExternalLink, stepIndex: Math.min(2, Math.max(tutorialSteps.length - 1, 0)) },
      ]
    : []
  const safeTutorialStepIndex = tutorialSteps.length
    ? Math.min(tutorialStepIndex, tutorialSteps.length - 1)
    : 0
  const currentTutorialStep = tutorialSteps[safeTutorialStepIndex] || ""
  const currentTutorialScene = connectTutorial ? sceneForTutorial(connectTutorial.key, safeTutorialStepIndex) : null
  const tutorialProgress = tutorialSteps.length ? ((safeTutorialStepIndex + 1) / tutorialSteps.length) * 100 : 0
  const connectionPathSteps = connectCard?.action.type === "guide" ? c.callingConnectionPath : c.connectionPath
  const openTutorialAt = (stepIndex: number) => {
    setTutorialStepIndex(stepIndex)
    setTutorialPlaying(!reducedTutorialMotion)
    setTutorialOpen(true)
  }

  useEffect(() => {
    setTutorialStepIndex(0)
    setTutorialPlaying(!reducedTutorialMotion)
  }, [connectCard?.id, reducedTutorialMotion])

  useEffect(() => {
    if (typeof window === "undefined") return
    const query = window.matchMedia("(prefers-reduced-motion: reduce)")
    const syncPreference = () => setReducedTutorialMotion(query.matches)
    syncPreference()
    query.addEventListener("change", syncPreference)
    return () => query.removeEventListener("change", syncPreference)
  }, [])

  useEffect(() => {
    if (reducedTutorialMotion || !tutorialOpen || !tutorialPlaying || tutorialSteps.length <= 1) return
    const timer = window.setInterval(() => {
      setTutorialStepIndex((index) => (index + 1) % tutorialSteps.length)
    }, 2600)
    return () => window.clearInterval(timer)
  }, [reducedTutorialMotion, tutorialOpen, tutorialPlaying, tutorialSteps.length])

  const openNewChannelForm = (card: CatalogCard) => {
    if (card.action.type !== "form") return
    setEditData({
      channelType: card.action.channelType,
      configName: card.action.presetName,
      settings: card.action.settings,
      isActive: true,
    })
    setLockFormChannelType(true)
    setShowForm(true)
  }

  // One platform tile, as Social Monitoring draws them: the mark, the name, one status line — and the
  // whole tile is the button. WhatsApp opens Meta's Embedded Signup, Facebook and Instagram Meta's
  // login; the platforms that need a key open the channel form in a small window; VoIP and the
  // integrations go to their own screens. Editing and deleting live in the connected list below.
  const renderChannelTile = (card: CatalogCard) => {
    const connected = connectedForCard(card)
    // The tile reads the same state as every other place (lib/channels/live-connection): a saved row is
    // not a connection, and a row Meta does not deliver for never wears "Connected".
    const connectionState = connected ? channelConnectionState(connected) : null
    const staffBotLive = card.id === "telegram-staff" && staffBot?.connected === true
    const connectionLive = connectionState === "live" || staffBotLive
    const connectionBroken = Boolean(connected) && !connectionLive
    const brokenBadge = connectionState ? cardBrokenBadge(c, connectionState, claimedCopy) : null
    const brokenStatus = connectionState ? cardBrokenStatus(c, connectionState, claimedCopy) : null
    const liveCount = channels.filter((channel) => channelMatchesCard(card, channel) && channelIsLiveConnection(channel)).length
    const visual = TILE_VISUALS[card.id] || NEUTRAL_TILE_VISUAL
    const isWhatsApp = card.id === "whatsapp-business"
    const whatsappManual = isWhatsApp && whatsappSignup.availability === "unavailable"
    const whatsappWorking = isWhatsApp && whatsappSignup.status.kind === "working"
    const whatsappError = isWhatsApp && whatsappSignup.status.kind === "error" ? whatsappSignup.status.message : null
    const actionLabel = card.oauthStart || (isWhatsApp && !whatsappManual)
      ? c.oauthConnect
      : card.action.type === "link"
        ? c.tileOpen
        : card.action.type === "guide"
          ? c.notConnected
          : c.tileConnect
    const subtitle = card.id === "tiktok"
      ? card.description
      : card.id === "telegram-staff"
        ? staffBotLive && staffBot?.botUsername ? `@${staffBot.botUsername}` : card.description
      : whatsappWorking
        ? c.esWorking
        : connectionLive
        ? liveCount > 1 ? c.tileConnectedCount.replace("{count}", String(liveCount)) : connected?.configName
        : connectionBroken
          ? brokenStatus || brokenBadge
          : whatsappManual
            ? c.tileWhatsAppManual
            : c.tileNotConnected

    const inner = (
      <>
        <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white ring-1 ring-black/5"
            style={{ background: visual.bg }}
            aria-hidden="true"
          >
            {visual.icon}
          </span>
          {connectionLive ? (
            <span
              data-testid="channel-card-connected-badge"
              className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
            >
              <CheckCircle2 className="h-3 w-3" />
              {c.connected}
            </span>
          ) : connectionBroken && brokenBadge ? (
            <span
              data-testid="channel-card-broken-badge"
              className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/30 dark:text-amber-300"
            >
              <Clock3 className="h-3 w-3" />
              {brokenBadge}
            </span>
          ) : (
            <span className="max-w-full min-w-0 break-words rounded-full border border-orange-200 px-2 py-0.5 text-[10px] font-semibold text-[hsl(var(--crm-accent-text))] dark:border-orange-800">
              {actionLabel}
            </span>
          )}
        </div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-foreground">{card.title}</div>
          <div className={cn("line-clamp-2 text-[11px] leading-4", connectionBroken ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")}>
            {subtitle}
          </div>
          {whatsappError && <div className="mt-1 text-[11px] leading-4 text-red-600 dark:text-red-300">{whatsappError}</div>}
        </div>
      </>
    )
    const actionClass =
      "flex h-full w-full flex-col gap-2.5 rounded-xl p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:cursor-wait"
    const ariaLabel = `${actionLabel}: ${card.title}`

    let action: ReactNode
    if (card.oauthStart) {
      // A plain same-origin navigation, like Social Monitoring's tiles: the session cookie rides along.
      // It stays a way back into Meta's login for a draft or refused row too.
      action = <a href={card.oauthStart} aria-label={ariaLabel} className={actionClass}>{inner}</a>
    } else if (isWhatsApp && !whatsappManual && whatsappChoosing && !whatsappWorking) {
      // Not a button wrapping the tile: the tile becomes the question. Both consequences are named,
      // and the path that keeps the customer's phone working is the first one.
      action = (
        <div className={cn(actionClass, "gap-2")} data-testid="whatsapp-connect-choice">
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-foreground">{card.title}</div>
            <div className="text-[11px] leading-4 text-muted-foreground">{c.esChoosePrompt}</div>
          </div>
          <button
            data-crm-color-role="provider"
            type="button"
            className="w-full rounded-lg bg-emerald-600 px-2 py-1.5 text-[11px] font-semibold leading-4 text-white transition-colors hover:bg-emerald-700"
            // What happens in Meta's window is said first (components/channels/whatsapp-keep-app-dialog);
            // its button opens the window.
            onClick={() => setWhatsappExplaining(true)}
          >
            {c.esKeepApp}
          </button>
          <p className="text-[10px] leading-3 text-muted-foreground">{c.esKeepAppHint}</p>
          <button
            type="button"
            className="w-full rounded-lg border border-emerald-300 px-2 py-1.5 text-[11px] font-semibold leading-4 text-emerald-800 transition-colors hover:bg-emerald-50 dark:text-emerald-300"
            onClick={() => void whatsappSignup.start()}
          >
            {c.esMoveToApi}
          </button>
          <p className="text-[10px] leading-3 text-muted-foreground">{c.esMoveToApiHint}</p>
          <button
            type="button"
            className="self-start text-[10px] font-medium text-muted-foreground underline"
            onClick={() => setWhatsappChoosing(false)}
          >
            {c.esChooseBack}
          </button>
        </div>
      )
    } else if (isWhatsApp && !whatsappManual) {
      action = (
        <button
          type="button"
          aria-label={ariaLabel}
          className={actionClass}
          disabled={whatsappSignup.availability === "loading" || whatsappWorking}
          onClick={() => setWhatsappChoosing(true)}
        >
          {inner}
        </button>
      )
    } else if (card.action.type === "link") {
      action = <Link href={card.action.href} aria-label={ariaLabel} className={actionClass}>{inner}</Link>
    } else if (card.action.type === "guide") {
      action = <Link href={`/settings/channels/connect/${card.id}`} aria-label={ariaLabel} className={actionClass}>{inner}</Link>
    } else {
      action = (
        <button
          type="button"
          aria-label={ariaLabel}
          className={actionClass}
          // A platform that already has a channel opens that channel; a fresh one opens an empty form.
          onClick={() => (connected ? editExistingChannel(connected) : openNewChannelForm(card))}
        >
          {inner}
        </button>
      )
    }

    return (
      <article
        key={card.id}
        data-testid={`channel-card-${card.id}`}
        className={cn(
          "rounded-xl border bg-card transition hover:-translate-y-0.5 hover:shadow-sm",
          connectionBroken ? "border-amber-200 dark:border-amber-800" : "border-border hover:border-input",
        )}
      >
        {action}
      </article>
    )
  }

  // One connected channel: what it is, whether it delivers, and what can be done with it here. A row whose
  // type has its own screen (VoIP — lib/channels/dedicated-channel-types) is changed there: the channels
  // API refuses to edit or delete it, so it gets the way to that screen instead of an Edit and a trash.
  const renderConnectedRow = (channel: ChannelConfig) => {
    const card = cards.find((item) => channelMatchesCard(item, channel))
    const visual = (card && TILE_VISUALS[card.id]) || NEUTRAL_TILE_VISUAL
    const rowState = channelConnectionState(channel)
    const rowBrokenBadge = cardBrokenBadge(c, rowState, claimedCopy)
    const rowBrokenStatus = cardBrokenStatus(c, rowState, claimedCopy)
    const rowBrokenHint = cardBrokenHint(c, rowState, claimedCopy)
    const ownScreenHref =
      isDedicatedChannelType(channel.channelType) && card && card.action.type === "link" ? card.action.href : null
    return (
      <article
        key={channel.id}
        data-testid={`channel-row-${channel.id}`}
        data-oauth-result={oauthRow?.id === channel.id ? "true" : undefined}
        className={cn(
          "flex flex-col gap-3 rounded-xl border bg-card p-3 sm:flex-row sm:items-center",
          // The channel Meta's login just wired, so the user sees which row the banner is about.
          oauthRow?.id === channel.id ? "border-emerald-300 ring-2 ring-emerald-200 dark:border-emerald-800" : "border-border",
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white ring-1 ring-black/5"
            style={{ background: visual.bg }}
            aria-hidden="true"
          >
            {visual.icon}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 break-words text-sm font-semibold text-foreground">{channel.configName}</span>
              {rowBrokenBadge ? (
                <span
                  data-testid="channel-row-broken-badge"
                  className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/30 dark:text-amber-300"
                >
                  <Clock3 className="h-3 w-3" />
                  {rowBrokenBadge}
                </span>
              ) : (
                <span
                  data-testid="channel-row-connected-badge"
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {channel.monitoring ? c.messagingOn : c.connected}
                </span>
              )}
              {channel.monitoring?.state === "on" ? (
                <span
                  data-testid="channel-row-monitoring"
                  data-state="on"
                  className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  {channel.monitoring.lastPolledAt
                    ? `${c.monitoringOn} · ${c.monitoringPolled.replace("{time}", formatPolledAt(channel.monitoring.lastPolledAt, locale))}`
                    : c.monitoringOn}
                </span>
              ) : channel.monitoring?.state === "off" ? (
                <span
                  data-testid="channel-row-monitoring"
                  data-state="off"
                  className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/30 dark:text-amber-300"
                >
                  {c.monitoringOff}
                </span>
              ) : channel.monitoring?.state === "awaiting_meta" ? (
                <span
                  data-testid="channel-row-monitoring"
                  data-state="awaiting_meta"
                  title={c.monitoringAwaitingHint}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground"
                >
                  <Clock3 className="h-3 w-3" />
                  {c.monitoringAwaiting}
                </span>
              ) : null}
            </div>
            <div className="text-xs text-muted-foreground">
              {[card?.title || channel.channelType, channelProvider(channel), channelNumberLabel(channel, c.cardWaNumberIdPrefix)].filter(Boolean).join(" · ")}
            </div>
            {/* A number that stays in the WhatsApp Business app brings its contacts and last six months
                of chats with it (lib/whatsapp-history-import) — over minutes, so where it stands is
                shown on the number itself, where the person who just connected it is looking. */}
            {channel.channelType === "whatsapp" && channel.isActive && isCoexistenceChannel(channel.settings) && (
              <WhatsAppHistoryImportStatus channelId={channel.id} locale={locale} />
            )}
            {/* Whether this number's messages stay in the inbox or become Service Desk tickets — said
                on the number itself, in words, with the way to change it beside them. */}
            {channel.channelType === "whatsapp" && channel.isActive && (
              <WhatsAppNumberPurposeLine
                settings={channel.settings}
                locale={locale}
                onChange={() => setPurposeTarget({ channelId: channel.id, justConnected: false })}
              />
            )}
            {/* Whether Meta delivers this number's messages to the CRM at all — asked of Meta on
                a press, said in words (components/channels/whatsapp-delivery-check). */}
            {channel.channelType === "whatsapp" && channel.isActive && (
              <WhatsAppDeliveryCheck channelId={channel.id} locale={locale} />
            )}
            {/* Whether comments under this Instagram account's posts reach the CRM, and the button that
                turns them on (components/channels/instagram-comments-line). Instagram Login rows only:
                a Facebook-Login row cannot grant the Instagram comments permission. */}
            {channel.channelType === "instagram" && channel.isActive && isInstagramLoginRow(channel.settings) && (
              <InstagramCommentsLine channelId={channel.id} settings={channel.settings} locale={locale} />
            )}
            {ownScreenHref ? (
              <p className="mt-1 text-xs text-muted-foreground">{c.cardVoipSettingsHint}</p>
            ) : rowBrokenBadge && (rowBrokenStatus || rowBrokenHint) ? (
              <p className="mt-1 text-xs leading-5 text-amber-700 dark:text-amber-300">
                {[rowBrokenStatus, rowBrokenHint].filter(Boolean).join(" ")}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {ownScreenHref ? (
            <Button asChild size="sm" variant="secondary" className="h-8 border border-border bg-card text-foreground hover:bg-muted">
              <Link href={ownScreenHref} aria-label={`${c.openVoipSettings}: ${channel.configName}`}>{c.openVoipSettings}</Link>
            </Button>
          ) : (
            <>
              {channel.monitoring?.state === "off" && (
                <Button asChild size="sm" className="h-8 bg-primary text-primary-foreground hover:bg-primary/90">
                  <a href={monitoringStartHref(channel)} data-testid="channel-row-monitoring-on">{c.monitoringTurnOn}</a>
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                className="h-8 gap-1.5 border border-border bg-card text-foreground hover:bg-muted"
                onClick={() => editExistingChannel(channel)}
              >
                <Pencil className="h-3.5 w-3.5" />
                {c.configureConnected}
              </Button>
              {channel.channelType === "whatsapp" && channel.isActive && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 w-8 p-0 text-[hsl(var(--crm-accent-text))] hover:bg-muted hover:text-foreground"
                  onClick={() => {
                    setTestChannelId(channel.id)
                    setTestPhone("")
                    setTestTemplateName("hello_world")
                    setTestLanguageCode("en_US")
                    setTestResult(null)
                  }}
                  title={c.testAction}
                >
                  <Send className="h-4 w-4" />
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                className="h-8 gap-1.5 px-2.5 text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-950/50 dark:hover:text-red-300"
                onClick={() => {
                  setDeleteId(channel.id)
                  setDeleteName(channel.configName)
                  setDeleteKind(channelRemovalKind(channel.channelType, channel.isActive))
                  setDeleteMonitored(Boolean(channel.monitoring))
                }}
              >
                {channelRemovalKind(channel.channelType, channel.isActive) === "disconnect"
                  ? <><Unplug className="h-3.5 w-3.5" />{c.disconnect}</>
                  : <><Trash2 className="h-3.5 w-3.5" />{c.delete}</>}
              </Button>
            </>
          )}
        </div>
      </article>
    )
  }

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-sm">
      <WhatsAppKeepAppDialog
        open={whatsappExplaining}
        locale={locale}
        onOpenChange={setWhatsappExplaining}
        onContinue={() => {
          setWhatsappExplaining(false)
          void whatsappSignup.start({ keepBusinessApp: true })
        }}
      />
      <WhatsAppNumberPurposeDialog
        open={purposeTarget !== null}
        channelId={purposeTarget?.channelId ?? null}
        numberLabel={purposeRow?.configName ?? null}
        // A number connected a moment ago may not be in the list yet: it starts as «Переписка».
        initial={purposeRow ? whatsappInboundPurpose(purposeRow.settings) : NEW_WHATSAPP_NUMBER_PURPOSE}
        justConnected={purposeTarget?.justConnected ?? false}
        locale={locale}
        onOpenChange={(open) => { if (!open) setPurposeTarget(null) }}
        onSaved={() => void fetchChannels()}
      />
      {connectCard ? (
        <>
          <div className="border-b border-border bg-card px-6 py-5">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setTutorialOpen(false)
                setConnectCard(null)
              }}
              className="mb-4 gap-2 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <ArrowLeft className="h-4 w-4" />
              {c.backToCatalog}
            </Button>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-semibold uppercase tracking-[0.24em] text-[hsl(var(--crm-accent-text))]">{c.connectChannel}</p>
                <div className="mt-3 flex items-center gap-4">
                  <div className="grid h-16 w-16 shrink-0 place-items-center rounded-xl border border-orange-200 bg-orange-50 text-2xl font-black text-orange-600 shadow-inner dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800">
                    {connectCard.logo}
                  </div>
                  <div>
                    <h1 className="text-2xl font-semibold tracking-tight">{connectCard.title}</h1>
                    <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">{connectCard.description}</p>
                  </div>
                </div>
              </div>
              {connectCard.badge && (
                <Badge className="w-fit border-orange-200 bg-orange-50 text-orange-700 hover:bg-orange-50 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800 dark:hover:bg-orange-950/50">
                  <BadgeCheck className="mr-1 h-3 w-3" />
                  {connectCard.badge}
                </Badge>
              )}
            </div>
          </div>

          <div className="grid min-h-[620px] gap-6 px-6 py-6 lg:grid-cols-[360px_minmax(0,1fr)]">
            <aside className="space-y-5">
              <div className="relative overflow-hidden rounded-xl border border-border bg-card p-5 shadow-sm">
                <div className="relative flex items-center gap-3">
                  <div className="grid h-12 w-12 place-items-center rounded-xl border border-orange-200 bg-orange-50 text-xl font-black text-orange-600 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800">
                    {ConnectIcon && <ConnectIcon className="h-6 w-6" />}
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">{c.connectHeading}</p>
                    <p className="text-lg font-semibold text-foreground">{connectCard.title}</p>
                  </div>
                </div>
                <p className="relative mt-4 text-sm leading-6 text-muted-foreground">
                  {connectCard.action.type === "guide" ? c.callingReadinessHint : c.connectHelp}
                </p>
              </div>

              <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-foreground">{c.additionalResources}</h2>
                <div className="mt-4 space-y-2">
                  {connectResources.map((resource) => {
                    const ResourceIcon = resource.icon
                    return (
                      <button
                        key={resource.label}
                        type="button"
                        onClick={() => openTutorialAt(resource.stepIndex)}
                        aria-label={`${resource.label}: ${tutorialUi.frame} ${resource.stepIndex + 1}`}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-orange-100 bg-orange-50/60 px-3 py-3 text-left text-sm text-orange-800 transition hover:border-orange-200 hover:bg-orange-50 hover:text-orange-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800 dark:hover:bg-orange-950/50 dark:hover:text-orange-300"
                      >
                        <span className="flex min-w-0 items-start gap-3">
                          <ResourceIcon className="mt-0.5 h-4 w-4 shrink-0 text-orange-600 dark:text-orange-300" />
                          <span className="min-w-0">
                            <span className="block break-words font-medium text-orange-950 dark:text-orange-300">{resource.label}</span>
                            <span className="mt-0.5 block line-clamp-2 break-words text-xs leading-5 text-orange-700 dark:text-orange-300">
                              {tutorialUi.frame} {resource.stepIndex + 1}: {tutorialSteps[resource.stepIndex] || connectTutorial?.description || tutorialUi.ready}
                            </span>
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-orange-200 bg-card px-2 py-1 text-[11px] font-semibold text-[hsl(var(--crm-accent-text))] dark:border-orange-800">
                          <PlayCircle className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">{c.watchTutorial}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </aside>

            <section className="space-y-5 rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="rounded-xl border border-border bg-muted/40 p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-foreground">{c.connectionPathTitle}</p>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">
                      {connectCard.action.type === "guide" ? c.callingReadinessHint : c.connectionPathHint}
                    </p>
                  </div>
                  <Badge className="w-fit border-orange-200 bg-card text-[hsl(var(--crm-accent-text))] hover:bg-card dark:border-orange-800">
                    {connectTutorial?.duration || tutorialUi.duration}
                  </Badge>
                </div>
                <ol className="mt-4 grid gap-3 md:grid-cols-3">
                  {connectionPathSteps.map((step, index) => {
                    const stepIndex = tutorialSteps.length ? Math.min(index, tutorialSteps.length - 1) : 0
                    return (
                      <li key={step.title}>
                        <button
                          type="button"
                          onClick={() => openTutorialAt(stepIndex)}
                          className="flex h-full w-full items-start gap-3 rounded-xl border border-orange-100 bg-card p-3 text-left transition hover:border-input hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:border-orange-800"
                        >
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-orange-500 text-sm font-bold text-white shadow-sm">
                            {index + 1}
                          </span>
                          <span>
                            <span className="block text-sm font-semibold text-foreground">{step.title}</span>
                            <span className="mt-1 block text-xs leading-5 text-muted-foreground">{step.desc}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ol>
              </div>

              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
                <div>
                  {connectTutorial && (
                    <div className="overflow-hidden rounded-xl border border-orange-200 bg-card shadow-sm dark:border-orange-800">
                      <div className="relative min-h-[250px] overflow-hidden bg-muted p-5">
                        <div className="absolute right-5 top-5 rounded-full border border-orange-200 bg-card/80 px-3 py-1 text-xs font-semibold text-[hsl(var(--crm-accent-text))] shadow-sm backdrop-blur dark:border-orange-800">
                          {connectTutorial.duration}
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="grid h-12 w-12 place-items-center rounded-xl border border-orange-200 bg-card text-[hsl(var(--crm-accent-text))] shadow-sm dark:border-orange-800">
                            <PlayCircle className="h-7 w-7" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[hsl(var(--crm-accent-text))]">
                              {tutorialUi.title}
                            </p>
                            <p className="mt-1 text-lg font-semibold text-foreground">{connectCard.title}</p>
                          </div>
                        </div>

                        <div className="mt-7 grid min-h-[126px] place-items-center rounded-xl border border-orange-200/70 bg-card/78 px-6 text-center shadow-sm backdrop-blur dark:border-orange-800">
                          <button
                            type="button"
                            onClick={() => {
                              setTutorialStepIndex(0)
                              setTutorialPlaying(true)
                              setTutorialOpen(true)
                            }}
                            data-crm-button="default"
                            className="group inline-flex items-center gap-3 rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
                            aria-label={`${tutorialUi.play} ${connectCard.title}`}
                          >
                            <span className="grid h-9 w-9 place-items-center rounded-full bg-card/18">
                              <PlayCircle className="h-5 w-5" />
                            </span>
                            <span>{c.watchTutorial}</span>
                          </button>
                        </div>

                        <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <Badge className="border-orange-200 bg-card text-[hsl(var(--crm-accent-text))] hover:bg-card dark:border-orange-800">
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            {tutorialUi.ready}
                          </Badge>
                          <span>{connectTutorial.description}</span>
                        </div>
                      </div>

                      <div className="border-t border-orange-100 bg-card p-5 dark:border-orange-800">
                        <p className="text-sm font-semibold text-foreground">{tutorialUi.chapters}</p>
                        <ol className="mt-4 grid gap-3 sm:grid-cols-2">
                          {connectTutorial.steps.map((step, index) => (
                            <li key={step} className="flex gap-3 rounded-xl border border-border bg-muted/80 p-3">
                              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-orange-100 text-xs font-bold text-orange-700 dark:bg-orange-950/30 dark:text-orange-300">
                                {index + 1}
                              </span>
                              <span className="text-sm leading-5 text-foreground">{step}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  )}
                </div>

                {connectCard.action.type === "guide" ? (
                  <div className="rounded-xl border border-border bg-muted/80 p-5">
                    <p className="text-lg font-semibold text-foreground">{c.callingReadinessTitle}</p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{c.callingReadinessHint}</p>

                    <div className="mt-5 space-y-3">
                      <div className="rounded-xl border border-orange-200 bg-card p-4 dark:border-orange-800">
                        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[hsl(var(--crm-accent-text))]">
                          {c.callingTestDomain}
                        </p>
                        <code className="mt-2 block break-all rounded-xl bg-orange-50 px-3 py-2 font-mono text-xs text-orange-800 dark:bg-orange-950/30 dark:text-orange-300">
                          {LEADDRIVE_APP_ORIGIN}
                        </code>
                      </div>
                      <div className="rounded-xl border border-border bg-card p-4">
                        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                          {c.callingMessageWebhook}
                        </p>
                        <code className="mt-2 block break-all rounded-xl bg-muted px-3 py-2 font-mono text-xs text-foreground">
                          {whatsappCallingWebhook}
                        </code>
                        <p className="mt-2 text-xs leading-5 text-muted-foreground">{c.callingMessageWebhookHint}</p>
                      </div>
                    </div>

                    <div className="mt-5 rounded-xl border border-border bg-card p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="text-sm font-semibold text-foreground">{c.callingCredentialStatusTitle}</p>
                          <p className="mt-1 text-xs leading-5 text-muted-foreground">
                            {whatsappBusinessChannel ? c.callingCredentialStatusHint : c.callingNoMessagingChannel}
                          </p>
                        </div>
                        {whatsappBusinessChannel && (
                          <Badge className={cn(
                            "w-fit border text-xs",
                            whatsappCallingCredentialsReady
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-950/50"
                              : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-50 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-800 dark:hover:bg-amber-950/50"
                          )}>
                            {whatsappCallingCredentialsReady ? c.callingReady : c.callingMissing}
                          </Badge>
                        )}
                      </div>

                      {whatsappBusinessChannel && (
                        <>
                          <div className="mt-4 grid gap-2 sm:grid-cols-2">
                            {whatsappCallingCredentialChecks.map((check) => {
                              const StatusIcon = check.ready ? CheckCircle2 : Clock3
                              return (
                                <div
                                  key={check.label}
                                  className={cn(
                                    "flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium",
                                    check.ready
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800"
                                      : "border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-800"
                                  )}
                                >
                                  <StatusIcon className={cn("h-4 w-4 shrink-0", check.ready ? "text-emerald-600 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")} />
                                  <span className="min-w-0 flex-1 break-words">{check.label}</span>
                                  <span className="shrink-0">{check.ready ? c.callingReady : c.callingMissing}</span>
                                </div>
                              )
                            })}
                          </div>
                          {!whatsappCallingCredentialsReady && (
                            <p className="mt-3 text-xs leading-5 text-amber-800 dark:text-amber-300">{c.callingSignedWebhookBlocked}</p>
                          )}
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => editExistingChannel(whatsappBusinessChannel)}
                            className="mt-4 border border-border bg-card text-foreground hover:bg-muted"
                          >
                            <Pencil className="h-4 w-4" />
                            {c.callingEditMessagingSetup}
                          </Button>
                        </>
                      )}
                    </div>

                    <div className="mt-5 rounded-xl border border-border bg-card p-4">
                      <p className="text-sm font-semibold text-foreground">{c.callingRequirementsTitle}</p>
                      <ol className="mt-3 space-y-2">
                        {c.callingRequirements.map((requirement, index) => (
                          <li key={requirement} className="flex gap-3 text-sm leading-5 text-foreground">
                            <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-orange-100 text-[11px] font-bold text-orange-700 dark:bg-orange-950/30 dark:text-orange-300">
                              {index + 1}
                            </span>
                            <span>{requirement}</span>
                          </li>
                        ))}
                      </ol>
                    </div>

                    <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 dark:bg-amber-950/30 dark:border-amber-800">
                      <p className="text-sm font-semibold text-amber-900 dark:text-amber-300">{c.callingBackendTitle}</p>
                      <p className="mt-2 text-xs leading-5 text-amber-800 dark:text-amber-300">{c.callingBackendHint}</p>
                    </div>

                    <div className="mt-5 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        onClick={() => {
                          const whatsappCard = cards.find((card) => card.id === "whatsapp-business")
                          if (whatsappCard) openNewChannel(whatsappCard)
                        }}
                        className="bg-primary text-primary-foreground hover:bg-primary/90"
                      >
                        {c.callingOpenMessagingSetup}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setTutorialOpen(false)
                          setConnectCard(null)
                        }}
                        className="border border-border bg-card text-foreground hover:bg-muted"
                      >
                        {c.backToCatalog}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-border bg-muted/80 p-5">
                    <p className="text-lg font-semibold text-foreground">{c.connectHeading} {connectCard.title}</p>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">{c.manualSetupHint}</p>
                    <div className="mt-5 space-y-3" role="radiogroup" aria-label={c.connectChannel}>
                      {([
                        ["new", c.optionNewTitle, c.optionNewDesc],
                        ["existing", c.optionExistingTitle, c.optionExistingDesc],
                      ] as const).map(([value, title, description]) => {
                        const selected = connectMode === value
                        return (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setConnectMode(value)}
                            className={cn(
                              "w-full rounded-xl border p-4 text-left transition",
                              selected
                                ? "border-orange-300 bg-orange-50 text-orange-950 shadow-[0_0_0_1px_rgba(251,146,60,0.22)] dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800"
                                : "border-border bg-card text-foreground hover:border-orange-200 hover:bg-muted hover:text-foreground"
                            )}
                            role="radio"
                            aria-checked={selected}
                          >
                            <span className="flex items-start gap-3">
                              <span className={cn("mt-1 h-3 w-3 rounded-full border", selected ? "border-orange-500 bg-orange-500" : "border-input")} />
                              <span>
                                <span className="block text-sm font-semibold">{title}</span>
                                <span className={cn(
                                  "mt-1 block text-xs leading-5",
                                  selected ? "text-orange-800 dark:text-orange-300" : "text-muted-foreground",
                                )}>{description}</span>
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                    <div className="mt-5 flex flex-wrap gap-2">
                      <Button onClick={startManualSetup} className="bg-primary text-primary-foreground hover:bg-primary/90">
                        {c.getStarted}
                      </Button>
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setTutorialOpen(false)
                          setConnectCard(null)
                        }}
                        className="border border-border bg-card text-foreground hover:bg-muted"
                      >
                        {c.skip}
                      </Button>
                    </div>
                    <p className="mt-4 text-xs text-muted-foreground">{c.manualSetup}</p>
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      ) : (
        <>
      <div className="border-b border-border bg-card px-6 py-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-3">
              <h1 data-tour-id="channels-header" className="text-2xl font-semibold tracking-tight">
                {c.title}
              </h1>
              <TourReplayButton tourId="channels" />
              <HelpButton slug="channels" variant="label" />
            </div>
            <p className="max-w-2xl text-sm text-muted-foreground">{c.tilesHint}</p>
          </div>
          <Badge
            data-testid="channels-active-count"
            className="w-fit gap-1 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-950/50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {activeCount} {c.active}
          </Badge>
        </div>
      </div>

      {(oauthBanner || oauthError) && (
        <div className="border-b border-border bg-card px-6 py-4">
          {oauthBanner ? (
            <div
              data-testid="oauth-result-banner"
              data-tone={oauthBanner.tone}
              className={cn(
                "flex items-start justify-between gap-3 rounded-xl border p-3",
                oauthBanner.tone === "success"
                  ? "border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 dark:border-emerald-800"
                  : oauthBanner.tone === "pending" || oauthBanner.tone === "neutral"
                    ? "border-border bg-muted"
                    : "border-amber-200 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800",
              )}
            >
              <div className="min-w-0">
                <p className={cn(
                  "text-sm font-semibold",
                  oauthBanner.tone === "success" ? "text-emerald-800 dark:text-emerald-300" : oauthBanner.tone === "warning" ? "text-amber-900 dark:text-amber-300" : "text-foreground",
                )}>
                  {oauthBanner.title}
                </p>
                <p className={cn(
                  "mt-0.5 text-sm leading-6",
                  oauthBanner.tone === "success" ? "text-emerald-700 dark:text-emerald-300" : oauthBanner.tone === "warning" ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground",
                )}>
                  {oauthBanner.desc}
                </p>
              </div>
              <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-xs text-muted-foreground" onClick={dismissOAuthResult}>
                {c.dismiss}
              </Button>
            </div>
          ) : (
            <div data-testid="oauth-error-banner" className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 dark:bg-red-950/30 dark:border-red-800">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-red-800 dark:text-red-300">{c.oauthErrorTitle}</p>
                <p className="mt-0.5 text-sm leading-6 text-red-700 dark:text-red-300">{c.oauthErrorDesc.replace("{code}", oauthError || "")}</p>
              </div>
              <Button size="sm" variant="ghost" className="h-8 shrink-0 px-2 text-xs text-muted-foreground" onClick={dismissOAuthResult}>
                {c.dismiss}
              </Button>
            </div>
          )}
        </div>
      )}

      <div id="channel-catalog-grid" className="space-y-6 px-6 py-6">
        {loading ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="h-[92px] animate-pulse rounded-xl border border-border bg-muted" />
            ))}
          </div>
        ) : (
          <>
            {tileGroups.map(({ group, cards: groupCards }) => (
              <section key={group} className="space-y-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">{c.groups[group]}</h2>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                  {groupCards.map((card) => renderChannelTile(card))}
                </div>
              </section>
            ))}
            {listedChannels.length > 0 && (
              <section className="space-y-2.5 border-t border-border pt-6">
                <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">{c.connectedListTitle}</h2>
                <div className="space-y-2">
                  {listedChannels.map((channel) => renderConnectedRow(channel))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
        </>
      )}

      <ChannelConfigForm
        open={showForm}
        onOpenChange={(open) => {
          setShowForm(open)
          if (!open) {
            setEditData(undefined)
            setLockFormChannelType(false)
          }
        }}
        onSaved={fetchChannels}
        initialData={editData}
        orgId={orgId}
        orgSlug={orgSlug}
        lockChannelType={lockFormChannelType}
        lockChannelTypeLabel={c.selectedChannel}
        lockChannelTypeHint={c.setupLockedHint}
        setupIntent={connectMode}
        // A small window with just the fields: the setup guides and field maps live in the docs, not here.
        guidanceMode="compact"
      />

      <Dialog
        open={tutorialOpen && Boolean(connectCard && connectTutorial)}
        onOpenChange={setTutorialOpen}
        widthClassName="max-w-4xl"
        maxHeightClassName="max-h-[92vh]"
      >
        <DialogHeader>
          <DialogTitle className="sr-only">
            {tutorialUi.title} — {connectCard?.title}
          </DialogTitle>
        </DialogHeader>
        <DialogContent className="border-border bg-card p-0 text-foreground">
          {connectTutorial && connectCard && currentTutorialScene && (
            <div className="grid overflow-hidden rounded-xl bg-card lg:grid-cols-[minmax(0,1.35fr)_320px]">
              <div className="bg-background p-5 text-foreground">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="grid h-11 w-11 place-items-center rounded-xl border border-orange-200 bg-card text-[hsl(var(--crm-accent-text))] dark:border-orange-800">
                      <PlayCircle className="h-6 w-6" />
                    </span>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[hsl(var(--crm-accent-text))]">
                        {tutorialUi.title}
                      </p>
                      <p className="mt-1 text-lg font-semibold text-foreground">{connectCard.title}</p>
                    </div>
                  </div>
                  <Badge className="border-orange-200 bg-card text-[hsl(var(--crm-accent-text))] hover:bg-card dark:border-orange-800">
                    {connectTutorial.duration}
                  </Badge>
                </div>

                <div className="force-light relative overflow-hidden rounded-[28px] border border-orange-200 bg-[radial-gradient(circle_at_20%_20%,rgba(249,115,22,0.16),transparent_30%),linear-gradient(135deg,#fff7ed_0%,#ffffff_54%,#f4f4f5_100%)] shadow-[0_24px_70px_rgba(249,115,22,0.14)]">
                  <div className="absolute left-5 right-5 top-5 flex items-center justify-between rounded-full border border-orange-100 bg-white/82 px-3 py-2 text-[11px] text-zinc-600 shadow-sm backdrop-blur">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-red-400" />
                      <span className="h-2 w-2 rounded-full bg-amber-300" />
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    </span>
                    <span>{tutorialUi.frame} {safeTutorialStepIndex + 1}/{tutorialSteps.length}</span>
                  </div>

                  <div className="grid min-h-[390px] place-items-center px-5 pb-8 pt-20 sm:min-h-[450px]">
                    <div className="w-full max-w-[620px] overflow-hidden rounded-[28px] border border-orange-100 bg-white text-zinc-950 shadow-[0_30px_80px_rgba(249,115,22,0.18)]">
                      <div className="border-b border-zinc-200 bg-zinc-100 px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="h-2.5 w-2.5 rounded-full bg-red-400" />
                          <span className="h-2.5 w-2.5 rounded-full bg-amber-300" />
                          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                          <div className="ml-2 min-w-0 flex-1 rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-500">
                            <span className="break-all">{currentTutorialScene.screenUrl}</span>
                          </div>
                        </div>
                      </div>

                      <div className="grid gap-0 md:grid-cols-[minmax(0,1.12fr)_220px]">
                        <div className="p-5">
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-orange-600">
                                {currentTutorialScene.provider}
                              </p>
                              <p className="mt-1 text-xl font-semibold leading-tight text-zinc-950">
                                {currentTutorialScene.screenTitle}
                              </p>
                            </div>
                            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-orange-50 text-lg font-black text-orange-600 ring-1 ring-orange-200">
                              {connectCard.logo}
                            </div>
                          </div>

                          <div className="mt-5 rounded-2xl border border-orange-100 bg-orange-50/70 p-4">
                            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-orange-700">
                              {tutorialUi.preview}
                            </p>
                            <p className="mt-2 text-base font-semibold leading-6 text-zinc-950">{currentTutorialStep}</p>
                            <p className="mt-2 text-sm leading-6 text-zinc-600">{connectTutorial.description}</p>
                          </div>

                          <div className="mt-5 grid gap-2 sm:grid-cols-2">
                            {currentTutorialScene.fields.map((field) => (
                              <div key={field} className="rounded-2xl border border-zinc-200 bg-zinc-50 px-3 py-2">
                                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">{tutorialUi.fieldLabel}</p>
                                <p className="mt-1 break-words text-sm font-medium leading-5 text-zinc-800">{field}</p>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="border-t border-zinc-200 bg-zinc-50 p-5 md:border-l md:border-t-0">
                          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-zinc-500">{tutorialUi.leadDriveLabel}</p>
                          <p className="mt-2 text-sm font-semibold leading-5 text-zinc-950">{currentTutorialScene.leadDriveTitle}</p>
                          <div className="mt-4 space-y-2">
                            {currentTutorialScene.fields.slice(0, 3).map((field) => (
                              <div key={field} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-xs text-zinc-700 ring-1 ring-zinc-200">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-orange-500" />
                                <span className="min-w-0 break-words">{field}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div
                        className="h-2 overflow-hidden bg-zinc-200"
                        role="progressbar"
                        aria-label={`${tutorialUi.frame} ${safeTutorialStepIndex + 1}/${tutorialSteps.length}`}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={Math.round(tutorialProgress)}
                      >
                        <div
                          className="h-full bg-orange-500 transition-[width] duration-500 motion-reduce:transition-none"
                          style={{ width: `${tutorialProgress}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-10 gap-2 border border-border bg-card text-foreground hover:bg-muted"
                      onClick={() => setTutorialStepIndex((index) => (index === 0 ? Math.max(tutorialSteps.length - 1, 0) : index - 1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      {tutorialUi.previous}
                    </Button>
                    <Button
                      type="button"
                      className="h-10 gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
                      onClick={() => setTutorialPlaying((playing) => !playing)}
                    >
                      {tutorialPlaying ? <PauseCircle className="h-4 w-4" /> : <PlayCircle className="h-4 w-4" />}
                      {tutorialPlaying ? tutorialUi.pause : tutorialUi.play}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-10 gap-2 border border-border bg-card text-foreground hover:bg-muted"
                      onClick={() => setTutorialStepIndex((index) => (index + 1) % Math.max(tutorialSteps.length, 1))}
                    >
                      {tutorialUi.next}
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-10 gap-2 text-muted-foreground hover:bg-orange-100 hover:text-foreground dark:hover:bg-orange-950/50"
                    onClick={() => {
                      setTutorialStepIndex(0)
                      setTutorialPlaying(true)
                    }}
                  >
                    <RotateCcw className="h-4 w-4" />
                    {tutorialUi.replay}
                  </Button>
                </div>
              </div>

              <aside className="border-l border-border bg-card p-5">
                <div className="mb-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[hsl(var(--crm-accent-text))]">
                    {tutorialUi.chapters}
                  </p>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">{connectTutorial.description}</p>
                </div>
                <ol className="space-y-3">
                  {connectTutorial.steps.map((step, index) => {
                    const selected = safeTutorialStepIndex === index
                    return (
                      <li key={step}>
                        <button
                          type="button"
                          onClick={() => {
                            setTutorialStepIndex(index)
                            setTutorialPlaying(false)
                          }}
                          aria-current={selected ? "step" : undefined}
                          className={cn(
                            "flex w-full gap-3 rounded-xl border p-3 text-left transition",
                            selected
                              ? "border-orange-300 bg-orange-50 text-orange-950 shadow-[0_0_0_1px_rgba(251,146,60,0.22)] dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800"
                              : "border-border bg-card text-foreground hover:border-orange-200 hover:bg-muted hover:text-foreground"
                          )}
                        >
                          {selected ? (
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-orange-500 text-sm font-bold text-white">
                              {index + 1}
                            </span>
                          ) : (
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-muted text-sm font-bold text-muted-foreground">
                              {index + 1}
                            </span>
                          )}
                          <span className="self-center text-sm leading-5">{step}</span>
                        </button>
                      </li>
                    )
                  })}
                </ol>
              </aside>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!testChannelId}
        onOpenChange={(open) => {
          if (!open) {
            setTestChannelId(null)
            setTestPhone("")
            setTestTemplateName("hello_world")
            setTestLanguageCode("en_US")
            setTestResult(null)
          }
        }}
        widthClassName="max-w-md"
      >
        <DialogHeader>
          <DialogTitle>{c.testMessage}</DialogTitle>
        </DialogHeader>
        <DialogContent className="border-border bg-card text-foreground">
          <div className="space-y-4">
            <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-sm text-orange-800 dark:bg-orange-950/30 dark:text-orange-300 dark:border-orange-800">
              <p className="font-semibold">{c.testCaveatTitle}</p>
              <p className="mt-1 leading-5">{c.testCaveatBody}</p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground" htmlFor="whatsapp-test-phone">
                {c.recipientNumber}
              </label>
              <Input
                id="whatsapp-test-phone"
                value={testPhone}
                onChange={(event) => setTestPhone(event.target.value)}
                placeholder="+994501234567"
                className="border-input bg-card text-foreground placeholder:text-muted-foreground focus-visible:ring-orange-500"
              />
              <p className="text-xs text-muted-foreground">{c.phoneFormat}</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_104px]">
              <div className="space-y-2">
                <label className="text-sm font-medium text-foreground" htmlFor="whatsapp-test-template">
                  {c.templateName}
                </label>
                <Input
                  id="whatsapp-test-template"
                  value={testTemplateName}
                  onChange={(event) => setTestTemplateName(event.target.value)}
                  placeholder="hello_world"
                  className="border-input bg-card font-mono text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-orange-500"
                />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium text-foreground" htmlFor="whatsapp-test-language">
                  {c.templateLanguage}
                </label>
                <Input
                  id="whatsapp-test-language"
                  value={testLanguageCode}
                  onChange={(event) => setTestLanguageCode(event.target.value)}
                  placeholder="en_US"
                  className="border-input bg-card font-mono text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-orange-500"
                />
              </div>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">{c.templateHint}</p>
            {testResult && (
              <div
                className={cn(
                  "rounded-xl border px-3 py-2 text-sm",
                  testResult.success
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800"
                    : "border-red-200 bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300 dark:border-red-800"
                )}
              >
                {testResult.message}
              </div>
            )}
          </div>
        </DialogContent>
        <DialogFooter className="gap-2">
          <Button
            variant="secondary"
            onClick={() => setTestChannelId(null)}
            className="border border-border bg-card text-foreground hover:bg-muted"
          >
            {c.cancel}
          </Button>
          <Button onClick={sendTestWhatsApp} disabled={testSending || !testPhone} className="bg-primary text-primary-foreground hover:bg-primary/90">
            {testSending ? c.sending : c.send}
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Keyed by the row: the dialog keeps its last refusal in its own state, and without a fresh instance per row the
          next delete would open under the previous row's reason. */}
      <DeleteConfirmDialog
        key={deleteId ?? "closed"}
        open={!!deleteId}
        onOpenChange={(open) => { if (!open) setDeleteId(null) }}
        onConfirm={handleDelete}
        title={(deleteKind === "disconnect" ? c.disconnectTitle : c.deleteTitle).replace("{name}", deleteName)}
        description={deleteMonitored
          ? (deleteKind === "disconnect" ? c.disconnectBodySocial : c.deleteBodySocial)
          : (deleteKind === "disconnect" ? c.disconnectBody : c.deleteBody)}
        confirmLabel={deleteKind === "disconnect" ? c.disconnect : c.delete}
        loadingLabel={deleteKind === "disconnect" ? c.disconnecting : undefined}
      />
    </div>
  )
}
