import { Prisma } from "@prisma/client"
import {
  COMMENT_LIKE_WHERE,
  CONTEXT_ACCEPTED_REASONS,
  mentionStreamWhere,
  NO_INHERITED_MATCH_WHERE,
  VISIBLE_ARCHIVE_WHERE,
  visibleNoiseWhere,
  WEB_NEWS_ONLY_WHERE,
} from "@/lib/social/mention-list-where"
import { mentionAuthorScopeWhere, type MonitoringAuthorIdentity } from "@/lib/social/mention-author-scope"
import { riskRelevantMentionWhere } from "@/lib/social/risk-mention-visibility"

const SEARCH_PROVIDERS = ["search_index", "provider_api", "browser_capture", "notification_inbox", "official_discovery"]

/** Private letters and forms are not what is written ABOUT a brand: they are answered in the inbox. */
const PUBLIC_WHERE: Prisma.SocialMentionWhereInput = { sourceType: { notIn: ["dm", "lead_ad"] }, contentKind: { not: "DM" } }

/**
 * What the search found, by the rules of the search (the brand's word must be there), and what came in any other way.
 * A video YouTube's own search found is stored as `native`; without a matched word it is nobody's finding.
 */
function visibleWhere(organizationId: string): Prisma.SocialMentionWhereInput {
  return {
    OR: [
      { AND: [mentionStreamWhere("search"), visibleNoiseWhere(false, "search", organizationId)] },
      {
        AND: [
          { sourceProvider: { notIn: SEARCH_PROVIDERS } },
          { OR: [{ platform: { not: "youtube" } }, { matchedTerm: { not: null } }] },
          visibleNoiseWhere(false, undefined, organizationId),
        ],
      },
    ],
  }
}

/**
 * English by the detector is mostly foreign namesakes (see `languageFilterWhere` of the mentions API); a row nobody
 * detected a language for is shown, and a comment is shown whatever its language.
 */
const LANGUAGE_WHERE: Prisma.SocialMentionWhereInput = {
  OR: [
    { sourceMetadata: { path: ["socialTriage", "language"], not: "en" } },
    { sourceMetadata: { path: ["socialTriage", "language"], equals: Prisma.DbNull } },
    COMMENT_LIKE_WHERE,
  ],
}

/** A comment that only stands under a post naming the brand says nothing of the brand itself. */
function ownWordsWhere(organizationId: string): Prisma.SocialMentionWhereInput {
  return {
    OR: [
      { NOT: COMMENT_LIKE_WHERE },
      NO_INHERITED_MATCH_WHERE,
      { subjectMatches: { some: { organizationId, status: "MATCHED", reason: { in: CONTEXT_ACCEPTED_REASONS } } } },
    ],
  }
}

export function findingsWhere(organizationId: string, scope: "others" | "official", identity: MonitoringAuthorIdentity, since: Date): Prisma.SocialMentionWhereInput {
  return {
    organizationId,
    // The Telegram poller keeps its cursor as a row of this table.
    externalId: { not: "__tg_offset__" },
    purgedAt: null,
    deletedAtSource: null,
    AND: [
      PUBLIC_WHERE,
      WEB_NEWS_ONLY_WHERE,
      VISIBLE_ARCHIVE_WHERE,
      riskRelevantMentionWhere(),
      { OR: [{ publishedAt: { gte: since } }, { publishedAt: null, createdAt: { gte: since } }] },
      mentionAuthorScopeWhere(scope, identity),
      ...(scope === "others" ? [visibleWhere(organizationId), LANGUAGE_WHERE, ownWordsWhere(organizationId)] : []),
    ],
  }
}
