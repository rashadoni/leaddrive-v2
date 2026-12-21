/**
 * Apple's pass web service — what an iPhone calls about a card it keeps
 * (developer.apple.com, «Wallet Passes» web service):
 *
 *   POST   devices/<device>/registrations/<passType>/<serial>  — keep me told (push token in the body)
 *   DELETE devices/<device>/registrations/<passType>/<serial>  — the card was removed
 *   GET    devices/<device>/registrations/<passType>?passesUpdatedSince=<tag> — which of my cards changed
 *   GET    passes/<passType>/<serial>                          — the card as it is now
 *   POST   log                                                  — the phone's own errors
 *
 * The serial number is the loyalty account's id; calls about one card carry
 * `Authorization: ApplePass <token>`, the token in that card's pass.json
 * (card-face.ts, `appleAuthToken`). The device-list call names only the device,
 * as Apple defines it, and answers only serial numbers and a tag.
 */
import { timingSafeEqual } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass, runWithTenant } from "@/lib/rls-context"
import { appleAuthToken } from "./card-face"
import { loadWalletFace, walletAccount } from "./card-face-store"
import { appleWalletConfig } from "./config"
import { buildPkpass } from "./apple-pass"
import { applePassImages } from "./images"

export const DEVICE_ID = /^[A-Za-z0-9._-]{1,128}$/
export const PUSH_TOKEN = /^[A-Za-z0-9]{1,256}$/

/** Whether the header is this card's own token. */
export function applePassAuthorized(header: string | null, accountId: string): boolean {
  const expected = appleAuthToken(accountId)
  const match = header?.match(/^ApplePass\s+(\S+)$/)
  if (!expected || !match) return false
  const left = Buffer.from(match[1])
  const right = Buffer.from(expected)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** The card a device call names: right pass type, an account that has an Apple pass, the right token. */
async function authorizedCard(passTypeId: string, serial: string, header: string | null) {
  const config = appleWalletConfig()
  if (!config || passTypeId !== config.passTypeId) return { status: 404 as const }
  const account = await walletAccount(serial)
  if (!account || !account.walletAppleAt) return { status: 401 as const }
  if (!applePassAuthorized(header, account.id)) return { status: 401 as const }
  return { status: 200 as const, account, config }
}

export async function registerAppleDevice(deviceId: string, passTypeId: string, serial: string, header: string | null, pushToken: unknown): Promise<number> {
  if (!DEVICE_ID.test(deviceId)) return 400
  if (typeof pushToken !== "string" || !PUSH_TOKEN.test(pushToken)) return 400
  const card = await authorizedCard(passTypeId, serial, header)
  if (card.status !== 200) return card.status
  const { account } = card
  return runWithTenant(account.organizationId, async () => {
    const existing: { id: string; pushToken: string } | null = await prisma.loyaltyWalletDevice.findFirst({
      where: { organizationId: account.organizationId, deviceLibraryId: deviceId, loyaltyAccountId: account.id },
      select: { id: true, pushToken: true },
    })
    if (existing) {
      if (existing.pushToken !== pushToken) {
        await prisma.loyaltyWalletDevice.updateMany({ where: { id: existing.id, organizationId: account.organizationId }, data: { pushToken } })
      }
      return 200
    }
    await prisma.loyaltyWalletDevice.createMany({
      data: [{ organizationId: account.organizationId, loyaltyAccountId: account.id, deviceLibraryId: deviceId, pushToken }],
      skipDuplicates: true,
    })
    return 201
  })
}

export async function unregisterAppleDevice(deviceId: string, passTypeId: string, serial: string, header: string | null): Promise<number> {
  if (!DEVICE_ID.test(deviceId)) return 400
  const card = await authorizedCard(passTypeId, serial, header)
  if (card.status !== 200) return card.status
  const { account } = card
  await runWithTenant(account.organizationId, () =>
    prisma.loyaltyWalletDevice.deleteMany({ where: { organizationId: account.organizationId, deviceLibraryId: deviceId, loyaltyAccountId: account.id } }),
  )
  return 200
}

/** Which of a device's cards changed since the tag it holds. The tag is our own: milliseconds of the newest change. */
export async function appleDeviceUpdates(
  deviceId: string,
  passTypeId: string,
  since: string | null,
): Promise<{ status: 200; body: { serialNumbers: string[]; lastUpdated: string } } | { status: 204 | 400 | 404 }> {
  const config = appleWalletConfig()
  if (!config || passTypeId !== config.passTypeId) return { status: 404 }
  if (!DEVICE_ID.test(deviceId)) return { status: 400 }
  const sinceMs = since && /^\d{1,15}$/.test(since) ? Number(since) : null
  const rows: Array<{ loyaltyAccount: { id: string; walletChangedAt: Date | null } }> = await runWithRlsBypass(() =>
    prisma.loyaltyWalletDevice.findMany({
      where: { deviceLibraryId: deviceId },
      take: 500,
      select: { loyaltyAccount: { select: { id: true, walletChangedAt: true } } },
    }),
  )
  const changed = rows
    .map((row) => row.loyaltyAccount)
    .filter((account) => account.walletChangedAt && (sinceMs === null || account.walletChangedAt.getTime() > sinceMs))
  if (changed.length === 0) return { status: 204 }
  const newest = Math.max(...changed.map((account) => account.walletChangedAt!.getTime()))
  return { status: 200, body: { serialNumbers: changed.map((account) => account.id), lastUpdated: String(newest) } }
}

/** The card as it is now — or 304 when the phone already has it. */
export async function latestApplePass(
  passTypeId: string,
  serial: string,
  header: string | null,
  ifModifiedSince: string | null,
): Promise<{ status: 200; pass: Buffer; lastModified: Date } | { status: 304 | 401 | 404 | 500 }> {
  const card = await authorizedCard(passTypeId, serial, header)
  if (card.status !== 200) return { status: card.status }
  const { account, config } = card
  const lastModified = new Date(Math.floor((account.walletChangedAt ?? account.walletAppleAt ?? new Date()).getTime() / 1000) * 1000)
  const since = ifModifiedSince ? Date.parse(ifModifiedSince) : NaN
  if (Number.isFinite(since) && lastModified.getTime() <= since) return { status: 304 }
  const face = await loadWalletFace(account)
  const auth = appleAuthToken(account.id)
  if (!face || !auth) return { status: 500 }
  const pass = await buildPkpass(face, config, auth, await applePassImages(face.company, face.color))
  return { status: 200, pass, lastModified }
}
