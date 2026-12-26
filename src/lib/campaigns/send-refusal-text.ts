/**
 * The words a person reads when a campaign is refused. The server answers with
 * a code (`SEGMENT_MISSING`, `SOURCE_MISSING`, `UNFILLED_FIELDS`,
 * `CAMPAIGN_STARTED`, `MAIL_NOT_CONNECTED`, `LETTER_EMPTY`, `NO_RECIPIENTS`,
 * `CHANNEL_NOT_CONNECTED`, `AUDIENCE_TOO_LARGE`, `WHATSAPP_QUALITY_RED`, `WHATSAPP_OVER_LIMIT`) and an English sentence for API clients; the screen
 * shows the code in the person's language, and the server's sentence only for
 * a refusal it does not know.
 */

type Translate = (key: string, values?: Record<string, string | number>) => string

const CODE_KEYS: Record<string, string> = {
  SEGMENT_MISSING: "refusedSegmentMissing",
  SOURCE_MISSING: "refusedSourceMissing",
  UNFILLED_FIELDS: "refusedUnfilledFields",
  CAMPAIGN_STARTED: "refusedCampaignStarted",
  MAIL_NOT_CONNECTED: "refusedMailNotConnected",
  LETTER_EMPTY: "refusedLetterEmpty",
  NO_RECIPIENTS: "refusedNoRecipients",
  CHANNEL_NOT_CONNECTED: "refusedChannelNotConnected",
  AUDIENCE_TOO_LARGE: "refusedAudienceTooLarge",
  WHATSAPP_QUALITY_RED: "refusedWhatsappQualityRed",
  WHATSAPP_OVER_LIMIT: "refusedWhatsappOverLimit",
}

export function campaignRefusalText(body: unknown, t: Translate, fallback: string): string {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {}
  const key = typeof record.code === "string" ? CODE_KEYS[record.code] : undefined
  if (key) {
    const fields = Array.isArray(record.fields)
      ? record.fields.filter((field): field is string => typeof field === "string").map((field) => `{{${field}}}`).join(", ")
      : ""
    const channel = { sms: "SMS", whatsapp: "WhatsApp", telegram: "Telegram" }[String(record.channel)] ?? ""
    return t(key, { fields, channel, limit: typeof record.limit === "number" ? record.limit : "" })
  }
  return typeof record.error === "string" && record.error ? record.error : fallback
}
