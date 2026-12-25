import { Prisma } from "@prisma/client"

/**
 * Which stored mentions a list of them shows, in the pieces every list is made of: the API of mentions and «Tapıntılar»
 * (src/lib/social/findings) read the same rows because they read these.
 */

// Комментарий и ответ: определение одно на все списки, чтобы языковой фильтр и
// поиск прямых внешних совпадений не разъезжались.
export const COMMENT_LIKE_WHERE: Prisma.SocialMentionWhereInput = {
  OR: [
    { contentKind: { in: ["COMMENT", "REPLY"] } },
    { sourceType: { in: ["comment", "reply"] } },
  ],
}

/** A comment kept for what its brand context says, whatever its own words are. */
export const CONTEXT_ACCEPTED_REASONS = [
  "operator_review_accept",
  "negative_parent_post_inheritance",
  "comment_negative_in_brand_context",
]

export const NO_INHERITED_MATCH_WHERE: Prisma.SocialMentionWhereInput = {
  OR: [
    { sourceMetadata: { path: ["inheritedParentMatch"], not: true } },
    { sourceMetadata: { path: ["inheritedParentMatch"], equals: Prisma.DbNull } },
  ],
}

// Product rule: WEB monitoring is a news feed, not a generic search-results
// catalogue. This also keeps legacy Cloudflare/catalog/search-snippet rows
// out of every feed without destructively deleting audit data.
export const WEB_NEWS_ONLY_WHERE: Prisma.SocialMentionWhereInput = {
  OR: [
    { platform: { not: "web" } },
    { contentKind: "ARTICLE" },
  ],
}
// `NOT json_path = true` also rejects rows where the JSON key is absent on
// PostgreSQL (the comparison is NULL/unknown). Live provider rows created
// before archive stamping therefore disappeared from the feed. Mirror the
// proven hidden-noise shape so missing `archiveOnly` means live/visible,
// while explicit archive rows remain hidden until they are activated.
export const VISIBLE_ARCHIVE_WHERE: Prisma.SocialMentionWhereInput = {
  OR: [
    { sourceMetadata: { path: ["archiveOnly"], not: true } },
    { sourceMetadata: { path: ["archiveOnly"], equals: Prisma.DbNull } },
  ],
}
export function visibleNoiseWhere(
  showNoise: boolean,
  stream: string | undefined,
  organizationId: string,
  subjectId?: string,
): Prisma.SocialMentionWhereInput {
  if (showNoise) return {}

  const normalVisibleWhere: Prisma.SocialMentionWhereInput = {
    OR: [
      { sourceMetadata: { path: ["socialTriage", "hiddenNoise"], not: true } },
      { sourceMetadata: { path: ["socialTriage", "hiddenNoise"], equals: Prisma.DbNull } },
    ],
  }

  if (stream !== "search") return normalVisibleWhere

  const contextAcceptedWhere: Prisma.SocialMentionWhereInput = {
    subjectMatches: {
      some: {
        organizationId,
        ...(subjectId ? { subjectId } : {}),
        status: "MATCHED",
        reason: {
          in: CONTEXT_ACCEPTED_REASONS,
        },
      },
    },
  }

  return {
    OR: [
      contextAcceptedWhere,
      {
        AND: [
          normalVisibleWhere,
          { matchedTerm: { not: null } },
        ],
      },
    ],
  }
}

export function mentionStreamWhere(stream: string | undefined): Prisma.SocialMentionWhereInput {
  switch (stream) {
    case "owned":
      return { sourceProvider: "native" }
    case "search":
      return {
        OR: [
          {
            sourceProvider: {
              in: ["search_index", "provider_api", "browser_capture", "notification_inbox", "official_discovery"],
            },
          },
          {
            AND: [
              { platform: "youtube" },
              { sourceProvider: "native" },
              {
                OR: [
                  { sourceMetadata: { path: ["officialDiscovery"], equals: true } },
                  {
                    AND: [
                      { sourceMetadata: { path: ["officialCollector"], equals: true } },
                      { sourceMetadata: { path: ["ownership"], equals: "external" } },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      }
    default:
      return {}
  }
}
