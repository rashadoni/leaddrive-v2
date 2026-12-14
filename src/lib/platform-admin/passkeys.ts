/**
 * The finger: WebAuthn passkeys bound to the administration's own address. The browser refuses to show
 * a passkey of this address to any other site, so there is nothing to type and nothing to phish; a
 * device always asks for the finger or its screen lock (`userVerification: "required"`).
 */
import { createHash } from "node:crypto"
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { PLATFORM_ADMIN_HOST, PLATFORM_ADMIN_ORIGIN } from "./host"
import { hashToken, newToken } from "./secrets"
import type { PlatformRequestOrigin } from "./journal"

const CHALLENGE_MS = 5 * 60_000
const RP_ID = PLATFORM_ADMIN_HOST.replace(/:\d+$/, "")
const RP_NAME = "Управление LeadDrive"

/** `this`: the device the page is open on. `phone`: another one, by the square code on this screen. */
export type NewDeviceKind = "this" | "phone"

async function keepChallenge(purpose: "sign_in" | "register", challenge: string, origin: PlatformRequestOrigin, userId?: string): Promise<string> {
  const token = newToken()
  const now = Date.now()
  await runWithRlsBypass(async () => {
    await prisma.platformSignInStep.deleteMany({ where: { expiresAt: { lt: new Date(now - 24 * 3_600_000) } } })
    await prisma.platformSignInStep.create({
      data: { secretHash: hashToken(token), purpose, challenge, userId, ip: origin.ip, expiresAt: new Date(now + CHALLENGE_MS) },
    })
  })
  return token
}

/** A challenge answers once: two answers at the same moment, and only one gets it. */
async function takeChallenge(purpose: "sign_in" | "register", token: string | null | undefined, userId?: string): Promise<string | null> {
  if (!token) return null
  const where = { secretHash: hashToken(token), purpose, ...(userId ? { userId } : {}) }
  return runWithRlsBypass(async () => {
    const now = new Date()
    const taken = await prisma.platformSignInStep.updateMany({ where: { ...where, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } })
    if (taken.count !== 1) return null
    return (await prisma.platformSignInStep.findUnique({ where: { secretHash: where.secretHash }, select: { challenge: true } }))?.challenge ?? null
  })
}

export async function startFinger(origin: PlatformRequestOrigin) {
  const options = await generateAuthenticationOptions({ rpID: RP_ID, userVerification: "required", timeout: CHALLENGE_MS })
  return { options, stepToken: await keepChallenge("sign_in", options.challenge, origin) }
}

export type FingerResult =
  | { ok: true; userId: string; passkeyId: string; label: string }
  | { ok: false; reason: "expired" | "unknown_device" | "removed_device" | "refused"; userId: string | null }

export async function checkFinger(stepToken: string | null | undefined, response: AuthenticationResponseJSON): Promise<FingerResult> {
  const challenge = await takeChallenge("sign_in", stepToken)
  if (!challenge) return { ok: false, reason: "expired", userId: null }
  const passkey = await runWithRlsBypass(() => prisma.platformPasskey.findUnique({
    where: { credentialId: String(response.id) },
    include: { admin: { select: { user: { select: { role: true, isActive: true } } } } },
  }))
  if (!passkey) return { ok: false, reason: "unknown_device", userId: null }
  const { userId } = passkey
  if (passkey.revokedAt) return { ok: false, reason: "removed_device", userId }
  if (passkey.admin.user.role !== "superadmin" || !passkey.admin.user.isActive) return { ok: false, reason: "refused", userId }
  try {
    const { verified, authenticationInfo } = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: PLATFORM_ADMIN_ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: Number(passkey.counter),
        transports: passkey.transports as AuthenticatorTransport[],
      },
    })
    if (!verified) return { ok: false, reason: "refused", userId }
    const used = await runWithRlsBypass(() => prisma.platformPasskey.updateMany({
      where: { id: passkey.id, revokedAt: null },
      data: { counter: BigInt(authenticationInfo.newCounter), lastUsedAt: new Date() },
    }))
    return used.count === 1 ? { ok: true, userId, passkeyId: passkey.id, label: passkey.label } : { ok: false, reason: "removed_device", userId }
  } catch {
    return { ok: false, reason: "refused", userId }
  }
}

export async function startNewFinger(user: { id: string; email: string; name: string }, kind: NewDeviceKind, origin: PlatformRequestOrigin) {
  const known = await runWithRlsBypass(() => prisma.platformPasskey.findMany({
    where: { userId: user.id, revokedAt: null },
    select: { credentialId: true, transports: true },
  }))
  const options = await generateRegistrationOptions({
    rpID: RP_ID,
    rpName: RP_NAME,
    userID: new Uint8Array(createHash("sha256").update(`leaddrive-platform:${user.id}`).digest()),
    userName: user.email,
    userDisplayName: user.name,
    attestationType: "none",
    timeout: CHALLENGE_MS,
    excludeCredentials: known.map((key: { credentialId: string; transports: string[] }) => ({ id: key.credentialId, transports: key.transports as AuthenticatorTransport[] })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
      authenticatorAttachment: kind === "phone" ? "cross-platform" : "platform",
    },
    preferredAuthenticatorType: kind === "phone" ? "remoteDevice" : "localDevice",
  })
  return { options, stepToken: await keepChallenge("register", options.challenge, origin, user.id) }
}

export interface NewPasskey { credentialId: string; publicKey: Uint8Array<ArrayBuffer>; counter: bigint; transports: string[] }

export async function checkNewFinger(stepToken: string | null | undefined, userId: string, response: RegistrationResponseJSON): Promise<NewPasskey | null> {
  const challenge = await takeChallenge("register", stepToken, userId)
  if (!challenge) return null
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: PLATFORM_ADMIN_ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true,
    })
    if (!result.verified) return null
    const { credential } = result.registrationInfo
    return {
      credentialId: credential.id,
      publicKey: new Uint8Array(credential.publicKey),
      counter: BigInt(credential.counter),
      transports: credential.transports ?? [],
    }
  } catch {
    return null
  }
}
