import type { ApifySearchActors } from "@/lib/social/monitoring-settings"
import type { MonitoringSourceForRun } from "@/lib/social/monitoring-collector"

/**
 * The cheap TikTok and Instagram post search (owner, 2026-12-25: «Да, переключай» — for one brand first). Measured
 * live that day on one brand's phrases: TikTok $0.040 a pass and 27 matching posts of the week against $0.148 and 8,
 * Instagram $0.078 and 62 against $0.110 and 7.
 *
 * Three things differ from the suppliers the CRM used before, and this file answers for them:
 *  - their publisher keeps one build only, so a version cannot be pinned: the answer's shape is checked row by row;
 *  - TikTok's search hands back a phrase empty at random (6 of 20 requests): empty phrases are asked again;
 *  - rows carry e-mails and phones taken from the text: they are dropped here and stored nowhere.
 *
 * Rows leave this file in the shape of the previous suppliers, so the import reads both alike. Post ids are the
 * platform's own in both: a post found by one and then by the other stays one record.
 */
export const APIDOJO_TIKTOK_ACTOR = "apidojo/tiktok-scraper"
export const APIDOJO_INSTAGRAM_ACTOR = "apidojo/instagram-scraper"
/** The only build tag there is. */
export const APIDOJO_BUILD = "latest"

/** A phrase is asked at most three times a pass. */
export const EMPTY_PHRASE_RETRIES = 2
/**
 * The supplier always reads whole days back, so rows of the last days are paid for either way; a post the platform
 * showed in its search late is taken then instead of being thrown away. Posts already stored are recognised by id.
 */
export const APIDOJO_OVERLAP_MINUTES = 3 * 24 * 60

type Platform = "tiktok" | "instagram"
type JsonRecord = Record<string, unknown>

const PLATFORMS: Record<Platform, { actor: string; rowUsd: number; previousRowUsd: number; rowsPerPhrase: number }> = {
  tiktok: { actor: APIDOJO_TIKTOK_ACTOR, rowUsd: 0.0003, previousRowUsd: 0.003, rowsPerPhrase: 25 },
  instagram: { actor: APIDOJO_INSTAGRAM_ACTOR, rowUsd: 0.0005, previousRowUsd: 0.0023, rowsPerPhrase: 20 },
}

export function isApidojoActor(actorId: string | null | undefined): boolean {
  return actorId === APIDOJO_TIKTOK_ACTOR || actorId === APIDOJO_INSTAGRAM_ACTOR
}

const record = (value: unknown): JsonRecord =>
  value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {}
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null
const amount = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null
const identity = (phrase: string): string => phrase.replace(/^[@#]/, "").trim().normalize("NFKC").toLocaleLowerCase()

function linkedSubjectIds(source: MonitoringSourceForRun): string[] {
  const target = source.routeExecution?.targetSubjectId?.trim()
  if (target) return [target]
  const links = record(source.settings).scenarioLinks
  return Array.isArray(links)
    ? links.map(link => text(record(link).subjectId)).filter((id): id is string => Boolean(id))
    : []
}

/**
 * The cheap supplier for this search, or null for the previous one. Only the word search of a brand that was switched:
 * a source several brands share moves when all of them have.
 */
export function apidojoActorForSource(
  source: MonitoringSourceForRun,
  capability: string,
  switchedSubjectIds: readonly string[],
  actors: ApifySearchActors,
): string | null {
  if (capability !== "DISCOVER_POSTS" || switchedSubjectIds.length === 0) return null
  if (source.routeExecution?.previousSupplier) return null
  if (source.platform !== "tiktok" && source.platform !== "instagram") return null
  if (!["keyword", "campaign"].includes(source.sourceType) || source.url) return null
  if (record(source.settings).canonicalBrandQuery !== true) return null
  // A tenant that chose an actor of its own keeps it.
  if (source.platform === "tiktok" && actors.tiktokSearch !== "clockworks/tiktok-scraper") return null
  if (source.platform === "instagram" && actors.instagramHashtag !== "apify/instagram-hashtag-scraper") return null
  const subjects = linkedSubjectIds(source)
  if (subjects.length === 0 || !subjects.every(id => switchedSubjectIds.includes(id))) return null
  return PLATFORMS[source.platform].actor
}

export type ApidojoPlan = {
  phrases: string[]
  rowsPerPhrase: number
  maxItems: number
  /** A fuse against a price change: half as much again as the pass can cost today. */
  maxTotalChargeUsd: number
}

/** `postCap` is the source's own limit, set in posts of the previous supplier: a pass never costs more than it did. */
export function apidojoPlan(platform: Platform, phrases: string[], postCap: number): ApidojoPlan {
  const { rowUsd, previousRowUsd, rowsPerPhrase: wanted } = PLATFORMS[platform]
  const affordable = Math.floor((Math.max(1, postCap) * previousRowUsd) / rowUsd)
  const rowsPerPhrase = Math.max(1, Math.min(wanted, Math.floor(affordable / Math.max(1, phrases.length))))
  const maxItems = rowsPerPhrase * phrases.length
  return { phrases, rowsPerPhrase, maxItems, maxTotalChargeUsd: Math.max(0.01, maxItems * rowUsd * 1.5) }
}

export function apidojoInput(platform: Platform, plan: ApidojoPlan, window: { since: Date; until: Date }): JsonRecord {
  const days = Math.max(1, Math.ceil((window.until.getTime() - window.since.getTime()) / 86_400_000))
  if (platform === "instagram") {
    return {
      keywords: plan.phrases,
      until: `${Math.max(3, days)} days`,
      resultsLimit: plan.rowsPerPhrase,
      maxItems: plan.maxItems,
    }
  }
  return {
    keywords: plan.phrases,
    sortType: "DATE_POSTED",
    dateRange: days <= 7
      ? "THIS_WEEK"
      : days <= 30
        ? "THIS_MONTH"
        : days <= 90
          ? "LAST_THREE_MONTHS"
          : days <= 180 ? "LAST_SIX_MONTHS" : "ALL_TIME",
    resultsPerPage: plan.rowsPerPhrase,
    maxItems: plan.maxItems,
    includeSearchKeywords: true,
  }
}

export type ApidojoAnswer = {
  /** Rows in the previous suppliers' shape; an unreadable one is `{}`, which the import counts as such. */
  rows: JsonRecord[]
  emptyPhrases: string[]
  /** The answer cannot be trusted to be what was asked for. */
  broken: boolean
  /** Readable, but these figures stopped coming. */
  missingFigures: string[]
}

type Read = { row: JsonRecord; phrase: string; caption: string; figures: Record<string, number | null> }

function readTikTok(item: JsonRecord, phraseOf: (value: unknown) => string | null): Read | null {
  const channel = record(item.channel)
  const id = text(item.id)
  const url = text(item.postPage)
  const username = text(channel.username)
  const publishedAt = text(item.uploadedAtFormatted)
  const phrase = phraseOf(item.keyword) ?? phraseOf(item.inputSource)
  if (!id || !username || !phrase || typeof item.title !== "string") return null
  if (!url || !/^https:\/\/(www\.)?tiktok\.com\/@[^/]+\/(video|photo)\/\d+/i.test(url)) return null
  if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) return null
  const figures = { views: amount(item.views), likes: amount(item.likes), comments: amount(item.comments) }
  return {
    phrase,
    caption: item.title.trim(),
    figures,
    row: {
      id,
      text: item.title,
      createTimeISO: publishedAt,
      webVideoUrl: url,
      authorMeta: {
        id: text(channel.id),
        name: username,
        nickName: text(channel.name),
        profileUrl: text(channel.url) ?? `https://www.tiktok.com/@${username}`,
        avatar: text(channel.avatar),
      },
      // The cover only, as before: a video address would send the clip to be transcribed.
      videoMeta: { coverUrl: text(record(item.video).cover) ?? text(record(item.video).thumbnail) },
      diggCount: figures.likes,
      playCount: figures.views,
      commentCount: figures.comments,
      shareCount: amount(item.shares),
      searchQuery: phrase,
    },
  }
}

function readInstagram(item: JsonRecord, phraseOf: (value: unknown) => string | null): Read | null {
  const owner = record(item.owner)
  const id = text(item.id)
  const url = text(item.url)
  const username = text(owner.username)
  const publishedAt = text(item.createdAt)
  const phrase = phraseOf(item.inputSource)
  if (!id || !username || !phrase || !(typeof item.caption === "string" || item.caption === null)) return null
  if (!url || !/^https:\/\/(www\.)?instagram\.com\/(p|reel|tv)\/[^/]+/i.test(url)) return null
  if (!publishedAt || !Number.isFinite(Date.parse(publishedAt))) return null
  const video = record(item.video)
  const figures = { likes: amount(item.likeCount), comments: amount(item.commentCount) }
  return {
    phrase,
    caption: text(item.caption) ?? "",
    figures,
    row: {
      id,
      shortCode: text(item.code),
      type: item.isCarousel === true ? "Sidecar" : item.isVideo === true ? "Video" : "Image",
      caption: item.caption,
      url,
      timestamp: publishedAt,
      likesCount: figures.likes,
      commentsCount: figures.comments,
      ownerUsername: username,
      ownerFullName: text(owner.fullName),
      ownerProfilePicUrl: text(owner.profilePicUrl),
      displayUrl: text(record(item.image).url),
      ...(item.isVideo === true
        ? {
            productType: "clips",
            videoUrl: text(video.url),
            videoPlayCount: amount(video.igPlayCount) ?? amount(video.playCount),
            fbPlayCount: amount(video.fbPlayCount),
          }
        : {}),
      searchQuery: phrase,
    },
  }
}

export function readApidojoAnswer(actorId: string, payload: unknown[], phrases: string[]): ApidojoAnswer {
  const byIdentity = new Map(phrases.map(phrase => [identity(phrase), phrase]))
  const phraseOf = (value: unknown) => {
    const echoed = text(value)
    return echoed ? byIdentity.get(identity(echoed)) ?? null : null
  }
  const read = actorId === APIDOJO_TIKTOK_ACTOR ? readTikTok : readInstagram
  // One paid row says «this phrase gave nothing»; it does not say which.
  const items = payload.map(record).filter(item => item.noResults !== true)
  const answers = items.map(item => read(item, phraseOf))
  const good = answers.filter((answer): answer is Read => answer !== null)
  const returned = new Set(good.map(answer => answer.phrase))
  const captionless = good.filter(answer => !answer.caption).length
  const figureNames = Array.from(new Set(good.flatMap(answer => Object.keys(answer.figures))))
  return {
    // A TikTok clip without words goes to review as before; an Instagram post without words can match no phrase.
    rows: answers
      .filter(answer => !(answer && !answer.caption && actorId === APIDOJO_INSTAGRAM_ACTOR))
      .map(answer => answer?.row ?? {}),
    emptyPhrases: phrases.filter(phrase => !returned.has(phrase)),
    broken: (items.length - good.length) / Math.max(1, items.length) > 0.2
      || (good.length >= 5 && captionless / good.length > 0.6),
    missingFigures: figureNames.filter(name =>
      good.filter(answer => answer.figures[name] === null).length > good.length / 2),
  }
}

/** The brand's own name filled its share and, where rows come newest first, did not reach back to the window's start. */
export function apidojoMainPhraseSaturated(
  actorId: string,
  rows: JsonRecord[],
  mainPhrase: string,
  rowsPerPhrase: number,
  since: Date,
): boolean {
  const own = rows.filter(row => row.searchQuery === mainPhrase)
  if (own.length < rowsPerPhrase) return false
  if (actorId !== APIDOJO_TIKTOK_ACTOR) return true
  return own.every(row => Date.parse(String(row.createTimeISO)) > since.getTime())
}
