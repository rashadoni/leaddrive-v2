/**
 * The balance in the phone's wallet updates by itself (owner 2026-12-07; mockup:
 * «баланс обновляется сам»). Each minute — on the campaign tick, which already
 * runs the loyalty WhatsApp notices — the cards a wallet holds and that changed
 * since the wallet was last told are read again; a card whose face (card-face.ts)
 * differs from what the wallet shows is sent: Google gets the object by PATCH,
 * Apple's phones get a push and fetch the new pass.
 *
 * «Changed» is the account's `updatedAt` past `walletSyncedAt`: every write to
 * a loyalty account goes through the ORM, which moves `updatedAt`, so nothing
 * that changes the balance needs to know about wallets. The sync's own write sets
 * both to one instant, under a compare-and-swap on the `updatedAt` it read, so
 * a balance that moves during the sync is sent on the next tick, never lost.
 *
 * Not seen until the account itself changes: a renamed company or contact, a
 * new reward or tier list.
 */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { faceFingerprint, nextChangeAt } from "./card-face"
import { loadWalletFace, walletAccount } from "./card-face-store"
import { appleWalletConfig, googleWalletConfig } from "./config"
import { googleUpdateCard } from "./google"
import { pushPassUpdates, type PassPusher } from "./apns"

/** Cards per tick: past this the rest go on the next minute. */
export const WALLET_SYNC_BATCH = 200

export interface WalletSyncResult {
  checked: number
  same: number
  google: number
  apple: number
  pushed: number
  failed: number
}

export async function runLoyaltyWalletSync(
  options: { now?: Date; fetch?: typeof fetch; push?: PassPusher } = {},
): Promise<WalletSyncResult> {
  const result: WalletSyncResult = { checked: 0, same: 0, google: 0, apple: 0, pushed: 0, failed: 0 }
  const google = googleWalletConfig()
  const apple = appleWalletConfig()
  if (!google && !apple) return result
  const push = options.push ?? pushPassUpdates

  const due: Array<{ id: string }> = await runWithRlsBypass(() =>
    prisma.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "loyalty_accounts"
      WHERE ("walletGoogleAt" IS NOT NULL OR "walletAppleAt" IS NOT NULL)
        AND ("walletSyncedAt" IS NULL OR "updatedAt" > "walletSyncedAt")
      ORDER BY "updatedAt" ASC
      LIMIT ${WALLET_SYNC_BATCH}`,
  )

  for (const { id } of due) {
    result.checked += 1
    try {
      const account = await walletAccount(id)
      if (!account) continue
      const face = await loadWalletFace(account)
      if (!face) {
        result.failed += 1
        continue
      }
      const now = options.now ?? new Date()
      const fingerprint = faceFingerprint(face)
      const changed = fingerprint !== account.walletFingerprint
      const toApple = changed && !!apple && !!account.walletAppleAt

      if (changed && google && account.walletGoogleAt) {
        await googleUpdateCard(google, face, { fetch: options.fetch })
        result.google += 1
      }

      const written = await runWithTenant(account.organizationId, () =>
        prisma.loyaltyAccount.updateMany({
          where: { id: account.id, organizationId: account.organizationId, updatedAt: account.updatedAt },
          data: {
            walletFingerprint: fingerprint,
            walletSyncedAt: now,
            updatedAt: now,
            ...(toApple ? { walletChangedAt: nextChangeAt(account.walletChangedAt, now) } : {}),
          },
        }),
      )
      // Moved while being read: the next tick sends the newer face.
      if (written.count === 0) continue
      if (!changed) {
        result.same += 1
        continue
      }
      if (!toApple) continue
      result.apple += 1
      const devices: Array<{ id: string; pushToken: string }> = await runWithTenant(account.organizationId, () =>
        prisma.loyaltyWalletDevice.findMany({
          where: { organizationId: account.organizationId, loyaltyAccountId: account.id },
          select: { id: true, pushToken: true },
        }),
      )
      if (devices.length === 0) continue
      const outcomes = await push(apple!, [...new Set(devices.map((device) => device.pushToken))])
      result.pushed += [...outcomes.values()].filter((outcome) => outcome === "sent").length
      const gone = devices.filter((device) => outcomes.get(device.pushToken) === "gone").map((device) => device.id)
      if (gone.length > 0) {
        await runWithTenant(account.organizationId, () =>
          prisma.loyaltyWalletDevice.deleteMany({ where: { organizationId: account.organizationId, id: { in: gone } } }),
        )
      }
    } catch (error) {
      result.failed += 1
      console.error("[loyalty-wallet] sync failed", error instanceof Error ? error.message : typeof error)
    }
  }
  return result
}
