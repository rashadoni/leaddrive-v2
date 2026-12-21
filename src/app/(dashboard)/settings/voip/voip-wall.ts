import type { VoipTileIconName } from "./voip-tile-icon"

/**
 * «Parametrlər → VoIP» as a wall, like «Parametrlər» of «Marşrut & Sahə» (owner, 2026-12-21: «этот раздел сделай
 * максимально дружелюбным также как и параметры которые делал для route and field»). Blocks by subject, two to a
 * row; in a block, tiles with a picture and what is set now; a tile pressed opens its settings in a full row under
 * its pair of blocks. Every value the page saves is on exactly one tile (`voip-settings-wall-ui.test.ts`): a value
 * on no tile is a value nobody can change, and a tile that does not name its values cannot say it was changed.
 */
export const VOIP_WALL_CATEGORIES = ["line", "ai", "after", "recording"] as const
export type VoipWallCategory = typeof VOIP_WALL_CATEGORIES[number]

/** Two blocks to a row; the panel of an opened tile comes under its row. */
export const VOIP_WALL_ROWS: VoipWallCategory[][] = [["line", "ai"], ["after", "recording"]]

/** What the page saves, by name: a tile is marked changed when one of its values differs from what was loaded. */
export type VoipValues = {
  provider: string
  accountSid: string
  authToken: string
  twilioNumber: string
  serverUrl: string
  extension: string
  clientId: string
  apiKey: string
  webhookSecret: string
  ariHost: string
  ariPort: string
  ariUsername: string
  ariPassword: string
  ariContext: string
  callerExtension: string
  sipServer: string
  sipPort: string
  sipDomain: string
  sipTransport: string
  sipUsername: string
  sipSecret: string
  isActive: boolean
  voiceAgentEnabled: boolean
  inboundAnswerMode: string
  inboundAiAfterRings: number
  inboundGreeting: string
  inboundRules: string
  voiceAgentPrompt: string
  voiceAgentKnowledge: string
  manualLeadAiCallsEnabled: boolean
  outboundGreeting: string
  voiceQueueEnabled: boolean
  aiCallLeads: boolean
  phoneBooking: boolean
  recordCalls: boolean
  operatorCallAnalysis: boolean
}
export type VoipValueKey = keyof VoipValues

/** Every value by name — `satisfies` makes a value added to `VoipValues` and left out here a compile error. */
export const VOIP_VALUE_KEYS = Object.keys({
  provider: true, accountSid: true, authToken: true, twilioNumber: true, serverUrl: true, extension: true, clientId: true,
  apiKey: true, webhookSecret: true, ariHost: true, ariPort: true, ariUsername: true, ariPassword: true, ariContext: true,
  callerExtension: true, sipServer: true, sipPort: true, sipDomain: true, sipTransport: true, sipUsername: true, sipSecret: true,
  isActive: true, voiceAgentEnabled: true, inboundAnswerMode: true, inboundAiAfterRings: true, inboundGreeting: true,
  inboundRules: true, voiceAgentPrompt: true, voiceAgentKnowledge: true, manualLeadAiCallsEnabled: true, outboundGreeting: true,
  voiceQueueEnabled: true, aiCallLeads: true, phoneBooking: true, recordCalls: true, operatorCallAnalysis: true,
} satisfies Record<VoipValueKey, true>) as VoipValueKey[]

export type VoipWallTile = {
  id: string
  category: VoipWallCategory
  icon: VoipTileIconName
  keys: VoipValueKey[]
  /** The switch on the tile itself: the value it turns on and off. */
  switchKey?: VoipValueKey
  /** Only the station line (Asterisk) does this: on another provider the tile is not shown. */
  stationOnly?: true
}

export const CONNECTION_KEYS: VoipValueKey[] = [
  "accountSid", "authToken", "twilioNumber",
  "serverUrl", "extension", "clientId", "apiKey", "webhookSecret",
  "ariHost", "ariPort", "ariUsername", "ariPassword", "ariContext", "callerExtension",
  "sipServer", "sipPort", "sipDomain", "sipTransport", "sipUsername", "sipSecret",
]

export const VOIP_WALL_TILES: VoipWallTile[] = [
  { id: "provider", category: "line", icon: "provider", keys: ["provider"] },
  { id: "connection", category: "line", icon: "connection", keys: CONNECTION_KEYS },
  // The numbers and the calling hours save themselves, each with its own button: nothing of theirs waits for «Save».
  { id: "numbers", category: "line", icon: "numbers", keys: [] },
  { id: "hours", category: "line", icon: "hours", keys: [] },
  { id: "active", category: "line", icon: "active", keys: ["isActive"], switchKey: "isActive" },
  { id: "whatsapp", category: "line", icon: "whatsapp", keys: [] },

  { id: "aiOperator", category: "ai", icon: "aiOperator", keys: ["voiceAgentEnabled"], switchKey: "voiceAgentEnabled" },
  { id: "whoAnswers", category: "ai", icon: "whoAnswers", keys: ["inboundAnswerMode", "inboundAiAfterRings"], stationOnly: true },
  { id: "greeting", category: "ai", icon: "greeting", keys: ["inboundGreeting", "inboundRules"], stationOnly: true },
  { id: "knowledge", category: "ai", icon: "knowledge", keys: ["voiceAgentPrompt", "voiceAgentKnowledge"] },
  {
    id: "aiCalls", category: "ai", icon: "aiCalls", keys: ["manualLeadAiCallsEnabled", "outboundGreeting", "voiceQueueEnabled"],
    switchKey: "manualLeadAiCallsEnabled", stationOnly: true,
  },

  { id: "aiLeads", category: "after", icon: "aiLeads", keys: ["aiCallLeads"], switchKey: "aiCallLeads", stationOnly: true },
  { id: "phoneBooking", category: "after", icon: "phoneBooking", keys: ["phoneBooking"], switchKey: "phoneBooking", stationOnly: true },

  { id: "recordCalls", category: "recording", icon: "recordCalls", keys: ["recordCalls"], switchKey: "recordCalls" },
  {
    id: "operatorAnalysis", category: "recording", icon: "operatorAnalysis", keys: ["operatorCallAnalysis"],
    switchKey: "operatorCallAnalysis", stationOnly: true,
  },
]

/** The tiles a provider shows: the station line's own tiles only on the station line. */
export function voipTilesFor(provider: string): VoipWallTile[] {
  return VOIP_WALL_TILES.filter((tile) => !tile.stationOnly || provider === "asterisk")
}

/** The values that differ from what was loaded or last saved. */
export function changedVoipKeys(now: VoipValues, saved: VoipValues): VoipValueKey[] {
  return (Object.keys(now) as VoipValueKey[]).filter((key) => now[key] !== saved[key])
}

/** Plain-letter text for the search: «zeng» finds «Zəng». */
export function foldVoipText(text: string): string {
  return text
    .toLocaleLowerCase("az")
    .replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u")
    .replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g").replace(/ё/g, "е")
}
