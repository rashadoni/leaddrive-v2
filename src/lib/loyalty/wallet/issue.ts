/**
 * Giving a member their card for the phone's wallet — from the card at its link
 * (`/k/<token>`), the token being the right to it, as everywhere on that page.
 *
 * Both record on the account that a wallet now has this card and what it was
 * shown, so the sync (sync.ts) tells that wallet about every later change.
 */
import { prisma } from "@/lib/prisma"
import { runWithTenant } from "@/lib/rls-context"
import { accountForCardToken } from "../member-card"
import { appleAuthToken, faceFingerprint, nextChangeAt, type WalletCardFace } from "./card-face"
import { loadWalletFace, walletAccount, type WalletAccountRow } from "./card-face-store"
import { appleWalletConfig, googleWalletConfig } from "./config"
import { buildPkpass } from "./apple-pass"
import { googleAddLink } from "./google"
import { applePassImages } from "./images"

export type WalletIssue<T> = { ok: true; value: T } | { ok: false; code: "INVALID" | "UNAVAILABLE" | "FAILED" }

async function cardOf(token: unknown): Promise<{ account: WalletAccountRow; face: WalletCardFace } | null> {
  const claimed = await accountForCardToken(token)
  if (!claimed) return null
  const account = await walletAccount(claimed.id)
  if (!account) return null
  const face = await loadWalletFace(account)
  return face ? { account, face } : null
}

/**
 * The wallet now holds this face. Written only if the account did not change
 * since it was read (its `updatedAt`), and `walletSyncedAt` equals the new
 * `updatedAt`, so the sync has nothing to do until the card changes again.
 * Changed meanwhile — only «this wallet has the card» is written, and the sync
 * sends the newer face.
 */
async function recordIssued(account: WalletAccountRow, face: WalletCardFace, wallet: "google" | "apple", now: Date) {
  const stamp = wallet === "google" ? { walletGoogleAt: account.walletGoogleAt ?? now } : { walletAppleAt: account.walletAppleAt ?? now }
  await runWithTenant(account.organizationId, async () => {
    const fingerprint = faceFingerprint(face)
    const sameFace = account.walletFingerprint === fingerprint
    const written = await prisma.loyaltyAccount.updateMany({
      where: { id: account.id, organizationId: account.organizationId, updatedAt: account.updatedAt },
      data: {
        ...stamp,
        walletFingerprint: fingerprint,
        walletSyncedAt: now,
        updatedAt: now,
        walletChangedAt: sameFace && account.walletChangedAt ? account.walletChangedAt : nextChangeAt(account.walletChangedAt, now),
      },
    })
    if (written.count === 0) {
      await prisma.loyaltyAccount.updateMany({ where: { id: account.id, organizationId: account.organizationId }, data: stamp })
    }
  })
}

/** The «Add to Google Wallet» link for the card a token opens. */
export async function issueGoogleCard(
  token: unknown,
  options: { fetch?: typeof fetch; now?: Date } = {},
): Promise<WalletIssue<string>> {
  const config = googleWalletConfig()
  if (!config) return { ok: false, code: "UNAVAILABLE" }
  const card = await cardOf(token)
  if (!card) return { ok: false, code: "INVALID" }
  const now = options.now ?? new Date()
  try {
    const url = await googleAddLink(config, card.face, { fetch: options.fetch, nowMs: now.getTime() })
    await recordIssued(card.account, card.face, "google", now)
    return { ok: true, value: url }
  } catch (error) {
    console.error("[loyalty-wallet] google link failed", error instanceof Error ? error.message : typeof error)
    return { ok: false, code: "FAILED" }
  }
}

/** The card as an Apple Wallet pass, for the card a token opens. */
export async function issueApplePass(token: unknown, options: { now?: Date } = {}): Promise<WalletIssue<Buffer>> {
  const config = appleWalletConfig()
  if (!config) return { ok: false, code: "UNAVAILABLE" }
  const card = await cardOf(token)
  if (!card) return { ok: false, code: "INVALID" }
  const auth = appleAuthToken(card.account.id)
  if (!auth) return { ok: false, code: "UNAVAILABLE" }
  const now = options.now ?? new Date()
  try {
    const pass = await buildPkpass(card.face, config, auth, await applePassImages(card.face.company, card.face.color))
    await recordIssued(card.account, card.face, "apple", now)
    return { ok: true, value: pass }
  } catch (error) {
    console.error("[loyalty-wallet] apple pass failed", error instanceof Error ? error.message : typeof error)
    return { ok: false, code: "FAILED" }
  }
}
