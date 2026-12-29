import { handOverToStartingAddress } from "@/lib/oauth-starting-address"
import { adoptOrphanConversations } from "@/lib/inbox/adopt-orphan-conversations"
import { NextRequest, NextResponse } from "next/server"
import crypto from "crypto"
import { prisma } from "@/lib/prisma"
import { getOrgId } from "@/lib/api-auth"
import { runWithTenant } from "@/lib/rls-context"
import { getTenantInstagramLoginApp, getPinnedMetaApp, isAppReviewOnly } from "@/lib/social/tenant-meta-app"
import { redactOAuthProviderText } from "@/lib/oauth-redaction"
import { grantedInstagramScopes, subscribeInstagramLoginAccount } from "@/lib/social/instagram-login"
import {
  normalizeOAuthReturnKey,
  oauthReturnChannelType,
  oauthReturnUrl,
  pickOAuthReturnChannelId,
} from "@/lib/social/oauth-return"
import { resolveOAuthReturnChannel } from "@/lib/social/oauth-return-channel"

const IG_TOKEN_URL = "https://api.instagram.com/oauth/access_token"
const IG_GRAPH = "https://graph.instagram.com"

// The short-token endpoint historically returned { access_token, user_id }; newer Instagram-Login
// returns the same fields, occasionally wrapped in a `data` array. Accept both shapes.
interface ShortTokenJson {
  access_token?: string
  user_id?: string | number
  permissions?: string[] | string
  data?: Array<{ access_token: string; user_id: string | number; permissions?: string[] | string }>
  error_type?: string
  error_message?: string
}
interface LongTokenJson { access_token: string; token_type?: string; expires_in?: number }

function publicUrl(req: NextRequest, path: string): URL {
  const proto = req.headers.get("x-forwarded-proto") || "https"
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || "app.leaddrivecrm.org"
  return new URL(path, `${proto}://${host}`)
}
function redirectError(req: NextRequest, code: string, ret?: string | null, channelId?: string | null): NextResponse {
  // `ret` omitted => /social-monitoring, exactly as before. `channelId` only once verified against the org.
  return NextResponse.redirect(publicUrl(req, oauthReturnUrl(ret, { error: code }, channelId)))
}

function graphBearerInit(accessToken: string): RequestInit {
  return { headers: { Authorization: `Bearer ${accessToken}` } }
}

async function redactedProviderText(res: Response): Promise<string> {
  const text = await res.text().catch(() => "")
  return redactOAuthProviderText(text)
}

/**
 * Instagram-Login OAuth callback ("Path B" — "Instagram API with Instagram Login").
 *
 * Flow:
 *  1. Verify the signed state (orgId + CSRF) — same scheme as the Facebook flow.
 *  2. Exchange `code` -> short-lived Instagram User token (POST api.instagram.com/oauth/access_token).
 *  3. Exchange short -> long-lived token (~60d) (GET graph.instagram.com/access_token ig_exchange_token).
 *  4. GET /me -> IG user id + username.
 *  5. Enable the account's `messages` webhook subscription (POST /me/subscribed_apps) — skipped on a
 *     staged connect — and upsert ChannelConfig(instagram) holding the IG-Login token
 *     (settings.igLogin=true, settings.inboxSubscribed=the outcome) so the inbox webhook + reply path
 *     can use it, distinct from any legacy Facebook-Login page-token row.
 *     No SocialAccount(instagram) row is written here (see the step-5 note in the body for why).
 */
export async function GET(req: NextRequest) {
  const home = handOverToStartingAddress(req)
  if (home) return home
  const { searchParams } = new URL(req.url)
  const code = searchParams.get("code")
  const state = searchParams.get("state")
  if (searchParams.get("error")) return redirectError(req, "ig_denied")
  if (!code || !state) return redirectError(req, "missing_code")

  // Accept the signed state from the cookie (same-host) OR the `state` param (IG echoes it on any host).
  const cookieVal = req.cookies.get("ld_ig_oauth")?.value
  if (cookieVal && cookieVal !== state) return redirectError(req, "state_mismatch")
  const signedState = cookieVal || state

  const [payloadStr, sig] = Buffer.from(signedState, "base64url").toString("utf8").split(".")
  if (!payloadStr || !sig) return redirectError(req, "bad_cookie")
  const secret = process.env.NEXTAUTH_SECRET || "ld-social-oauth"
  const expectedSig = crypto.createHmac("sha256", secret).update(payloadStr).digest("hex")
  const a = Buffer.from(expectedSig)
  const b = Buffer.from(sig)
  if (a.length !== b.length) return redirectError(req, "bad_signature")
  try {
    if (!crypto.timingSafeEqual(a, b)) return redirectError(req, "bad_signature")
  } catch {
    return redirectError(req, "bad_signature")
  }
  const payload = JSON.parse(payloadStr) as {
    orgId: string
    state: string
    ts: number
    ret?: string
    app?: string
    channelId?: unknown
  }
  // Trusted only from here on — the HMAC was just verified. Branches above keep the static default.
  const ret = normalizeOAuthReturnKey(payload.ret)
  if (Date.now() - payload.ts > 30 * 60 * 1000) return redirectError(req, "expired", ret)

  // CSRF: the cookie-less (param-only) path gives no CSRF proof, so require a MATCHING session — else a
  // logged-out user could be tricked into linking their IG to an attacker's org (same guard as FB flow).
  const sessionOrg = await getOrgId(req)
  if (!cookieVal) {
    if (!sessionOrg) return redirectError(req, "no_session", ret)
    if (sessionOrg !== payload.orgId) return redirectError(req, "org_mismatch", ret)
  } else if (sessionOrg && sessionOrg !== payload.orgId) {
    return redirectError(req, "org_mismatch", ret)
  }

  // orgId is cryptographically verified from the signed state above. Run the
  // tenant-app read + ChannelConfig upsert under tenant context so the writes/reads
  // are RLS-scoped (prod no-op while RLS OFF). Redirect semantics preserved.
  return runWithTenant(payload.orgId, async () => {
  // Model B: use the SAME IG-Login app the start route used — the tenant's own appId/appSecret (resolved
  // by the signed-state orgId), with env fallback to LeadDrive's shared IG-Login app. appSecret is read
  // server-side only (token exchange below).
  // A PINNED flow names its Instagram-Login app inside the signed state; honour that id rather than
  // re-running the org-wide lookup, and fail closed rather than falling back to env (mirrors
  // oauth/facebook/callback — same reasoning, same consequence if it were allowed to substitute).
  const pinnedApp = payload.app ? await getPinnedMetaApp(payload.orgId, payload.app, "instagram-login") : null
  if (payload.app && !pinnedApp) return redirectError(req, "not_configured", ret)
  // The row the connect was started from, re-checked against the org and the card's type (mirrors
  // oauth/facebook/callback). Failed connects return to it; a successful one returns to the row below.
  const originChannelId = await resolveOAuthReturnChannel(payload.orgId, ret, payload.channelId)
  const tenantApp = pinnedApp ? null : await getTenantInstagramLoginApp(payload.orgId)
  const appId = pinnedApp?.appId || tenantApp?.appId || process.env.INSTAGRAM_APP_ID
  const appSecret = pinnedApp?.appSecret || tenantApp?.appSecret || process.env.INSTAGRAM_APP_SECRET
  const redirectUri = process.env.INSTAGRAM_REDIRECT_URI
  if (!appId || !appSecret || !redirectUri) return redirectError(req, "not_configured", ret, originChannelId)

  // 1) short-lived Instagram User token (form-encoded POST)
  const form = new URLSearchParams()
  form.set("client_id", appId)
  form.set("client_secret", appSecret)
  form.set("grant_type", "authorization_code")
  form.set("redirect_uri", redirectUri)
  form.set("code", code)
  const shortRes = await fetch(IG_TOKEN_URL, { signal: AbortSignal.timeout(15_000), method: "POST", body: form })
  if (!shortRes.ok) {
    console.error("[instagram-oauth] short token failed:", await redactedProviderText(shortRes))
    return redirectError(req, "token_exchange_failed", ret, originChannelId)
  }
  const shortJson = await shortRes.json() as ShortTokenJson
  const short = shortJson.access_token || shortJson.data?.[0]?.access_token
  const shortUserId = String(shortJson.user_id ?? shortJson.data?.[0]?.user_id ?? "")
  // What the account actually granted — comments ride on it (lib/social/instagram-comments).
  const grantedScopes = grantedInstagramScopes(shortJson.permissions ?? shortJson.data?.[0]?.permissions)
  if (!short) {
    console.error("[instagram-oauth] no short token in response:", JSON.stringify(shortJson))
    return redirectError(req, "token_exchange_failed", ret, originChannelId)
  }

  // 2) long-lived token (~60 days)
  const longRes = await fetch(
    `${IG_GRAPH}/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(appSecret)}&access_token=${encodeURIComponent(short)}`,
    { signal: AbortSignal.timeout(15_000) },
  )
  if (!longRes.ok) {
    console.error("[instagram-oauth] long token failed:", await redactedProviderText(longRes))
    return redirectError(req, "long_token_failed", ret, originChannelId)
  }
  const longJson = await longRes.json() as LongTokenJson
  const longToken = longJson.access_token
  if (!longToken) return redirectError(req, "long_token_failed", ret, originChannelId)
  const expiresAt = longJson.expires_in ? Date.now() + longJson.expires_in * 1000 : null

  // 3) IG user profile (id + username)
  let username = ""
  let userId = shortUserId
  // The app-scoped id (`id` of GET /me). Meta's Deauthorize / Data Deletion callbacks name the user by
  // an id, and the revocation (lib/social/instagram-revoke) matches either this one or `user_id`.
  let scopedId = ""
  try {
    const meRes = await fetch(`${IG_GRAPH}/me?fields=user_id,username`, { ...graphBearerInit(longToken), signal: AbortSignal.timeout(15_000) })
    if (meRes.ok) {
      const me = await meRes.json() as { user_id?: string | number; username?: string; id?: string }
      userId = String(me.user_id ?? me.id ?? shortUserId)
      username = me.username || ""
      scopedId = me.id ? String(me.id) : ""
    }
  } catch {
    /* non-fatal — fall back to the id from the token exchange */
  }
  if (!userId) return redirectError(req, "no_ig_user", ret, originChannelId)

  const displayName = username ? `@${username}` : `Instagram ${userId}`

  // 4) ChannelConfig(instagram) holding the IG-Login token. Keyed on (org, instagram, pageId=igUserId).
  //    settings.igLogin marks this as the Instagram-Login (Path B) row; the token is stored raw in
  //    apiKey to match the existing ChannelConfig send-path convention (see inbox-channel.ts).
  // A STAGED (pinned) connect must not read-modify-write a row that already exists: the update below
  // overwrites `apiKey` and forces `isActive: true`, so staging the app under review against an
  // account whose row somebody deliberately switched off would silently turn it back on. In staged
  // mode only a row that is itself staged may be updated; otherwise a separate staged row is created
  // and the existing one is left exactly as it stands.
  const staged = Boolean(pinnedApp)
  const candidates = await prisma.channelConfig.findMany({
    where: { organizationId: payload.orgId, channelType: "instagram", pageId: userId },
    select: { id: true, settings: true },
    orderBy: { createdAt: "asc" },
  })
  const existing = staged
    ? candidates.find((c: { id: string; settings: unknown }) => isAppReviewOnly(c.settings)) || null
    : candidates[0] || null
  if (staged && !existing && candidates.length > 0) {
    console.warn(
      `[instagram-oauth] staged connect for IG ${userId}: ${candidates.length} existing row(s) left untouched`,
    )
  }
  const prevSettings =
    existing?.settings && typeof existing.settings === "object" && !Array.isArray(existing.settings)
      ? (existing.settings as Record<string, unknown>)
      : {}
  const settings: Record<string, unknown> = { ...prevSettings, igLogin: true, tokenExpiresAt: expiresAt, username }
  if (scopedId && scopedId !== userId) settings.igScopedId = scopedId
  if (grantedScopes) settings.grantedScopes = grantedScopes
  // A reconnect is a fresh grant: a revocation recorded for an earlier one no longer describes the row.
  // A data deletion request also renamed the row and dropped its handle (lib/social/instagram-revoke);
  // the account is back, so is its name — otherwise the inbox keeps calling it «Instagram account (data
  // deletion requested)» (2026-11-16, @rentacarazerbaijan reconnected for the App Review video).
  const revokedByMeta = prevSettings.revokedByMeta
  const renamedByDeletion = !!revokedByMeta && typeof revokedByMeta === "object"
    && (revokedByMeta as { reason?: unknown }).reason === "data_deletion"
  delete settings.revokedByMeta
  if (staged) {
    settings.appReviewOnly = true
  } else {
    // Ask Meta to deliver this account's Direct messages to the webhook. Authorizing is not enough:
    // without this call the account reads "connected" and receives nothing (see
    // subscribeInstagramLoginAccount). The outcome goes on the row, where every channel screen already
    // reads it (lib/channels/live-connection): a refusal shows as "reconnect needed", not as a working
    // inbox. A STAGED connect asks for nothing, for the same reason the Facebook one does not
    // (lib/social/inbox-channel): the account may be a live one claimed by another workspace, and
    // switching its delivery on is not something a staging run gets to do as a side effect.
    const sub = await subscribeInstagramLoginAccount(longToken, grantedScopes)
    if (!sub.success) console.warn(`[instagram-oauth] webhook subscribe failed for IG ${userId}: ${sub.error}`)
    settings.inboxSubscribed = sub.success
    delete settings.subscriptionPending
  }
  // The one row this round trip wired — handed back to the channel card so it opens this account.
  let wiredChannelId: string
  if (existing) {
    await prisma.channelConfig.update({
      where: { id: existing.id },
      data: { apiKey: longToken, isActive: true, settings, ...(renamedByDeletion && !staged ? { configName: displayName } : {}) },
    })
    wiredChannelId = existing.id
  } else {
    const row = await prisma.channelConfig.create({
      data: {
        organizationId: payload.orgId,
        channelType: "instagram",
        configName: staged ? `${displayName} (App Review)` : displayName,
        pageId: userId,
        apiKey: longToken,
        // appId/appSecret are env-global for the single IG-Login app (read from env by the webhook +
        // token exchange) — not stored per-row.
        isActive: true,
        settings,
      },
      select: { id: true },
    })
    wiredChannelId = row.id
  }

  // The account connected again after its row was deleted: its conversations come back with it.
  if (!staged) await adoptOrphanConversations({ id: wiredChannelId, organizationId: payload.orgId, channelType: "instagram", pageId: userId })

  // 5) Intentionally NO SocialAccount(instagram) row. Social Monitoring's poll-all cron iterates
  //    SocialAccount(instagram) and polls graph.facebook.com/{handle}/media with a Facebook-page-token
  //    encryption AAD — an IG-Login user token can't serve that (wrong host + wrong AAD), so a row here
  //    would be a permanently-erroring poller entry. The inbox resolves IG DMs via ChannelConfig alone;
  //    IG comments/mentions stay on the Facebook-Login SocialAccount (created by the FB OAuth callback).
  //    (Architect review 2026-06-08 — fix-before-build.)

  // The row is an `instagram` ChannelConfig, so only the Instagram card may be handed it; a Facebook
  // card return falls back to its own origin row (pickOAuthReturnChannelId, rule 3).
  const wiredForReturnCard = oauthReturnChannelType(ret) === "instagram" ? [wiredChannelId] : []
  const res = NextResponse.redirect(publicUrl(req, oauthReturnUrl(
    ret,
    { connected: "instagram", ig: "1" },
    pickOAuthReturnChannelId(originChannelId, wiredForReturnCard),
  )))
  res.cookies.delete("ld_ig_oauth")
  return res
  })
}
