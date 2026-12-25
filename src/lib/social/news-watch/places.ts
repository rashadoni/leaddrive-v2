/**
 * Where the news watch looks (owner 2026-12-25: «новостные сайты, а после них и открытые Telegram-каналы»). Everything
 * here is read from what the publisher itself gives out — a site's RSS feed, a channel's public page — with no account
 * and no payment. A place is added only after its address was seen to answer with fresh items.
 */
export interface NewsPlace { kind: "site" | "telegram"; name: string; host: string; url: string }

const site = (name: string, url: string): NewsPlace => ({ kind: "site", name, host: new URL(url).hostname.replace(/^www\./, ""), url })
const channel = (name: string, handle: string): NewsPlace => ({ kind: "telegram", name, host: handle, url: `https://t.me/s/${handle}` })

export const NEWS_PLACES: readonly NewsPlace[] = [
  site("Report", "https://report.az/rss/"),
  site("Oxu.az", "https://oxu.az/feed"),
  site("APA", "https://apa.az/rss"),
  site("Trend", "https://az.trend.az/feeds/index.rss"),
  site("Qafqazinfo", "https://qafqazinfo.az/rss"),
  site("Baku TV", "https://baku.tv/rss"),
  site("Baku.ws", "https://baku.ws/rss"),
  site("Modern.az", "https://modern.az/rss"),
  site("Banker.az", "https://banker.az/feed/"),
  site("Media.az", "https://media.az/rss"),
  site("Minval", "https://minval.az/feed"),
  site("Haqqin", "https://haqqin.az/rss"),
  channel("FHN", "azerbaycanfhn"),
  channel("APA", "apa_az"),
  channel("Qafqazinfo", "qafqazinfo"),
  channel("Axar.az", "axaraz"),
  channel("Lent.az", "lent_az"),
  channel("Yeni Sabah", "yenisabah"),
  channel("Minval", "minval_az"),
  channel("BakuPost", "bakupost"),
]

/** A managed source carries this mark; every other «web» source stays closed (owner 2026-08-01: Google Alerts only). */
export const isNewsWatchSettings = (settings: unknown): boolean =>
  Boolean(settings) && typeof settings === "object" && (settings as Record<string, unknown>).newsWatch === true

/** «Only Azerbaijan»: a piece about another country alone is not taken. */
export const isHomeOnlySettings = (settings: unknown): boolean => isNewsWatchSettings(settings) && (settings as Record<string, unknown>).newsHomeOnly === true

export const NEWS_WATCH_CADENCE_MINUTES = 15
/** The schedule comes every five minutes, a few seconds this way or that: without this the third visit is often missed. */
export const NEWS_WATCH_EARLY_MS = 2 * 60_000
