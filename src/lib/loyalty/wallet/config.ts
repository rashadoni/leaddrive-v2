/**
 * Who issues the cards in the phone's wallet (owner 2026-12-07, «Сразу оба»).
 *
 * LeadDrive is the issuer for every company: one Google Wallet issuer and one
 * Apple «Pass Type ID» for the whole platform, and the card carries the
 * company's own name. So the configuration is the server's, not a company
 * setting: files under /etc/leaddrive, named in the environment.
 *
 *   GOOGLE_WALLET_ISSUER_ID              — the issuer number from the Google Pay & Wallet console
 *   GOOGLE_WALLET_SERVICE_ACCOUNT_FILE   — the service account's JSON key (role: Developer in the console)
 *
 *   APPLE_WALLET_PASS_TYPE_ID            — pass.…, registered under the Apple developer account
 *   APPLE_WALLET_TEAM_ID                 — the account's ten-character team id
 *   APPLE_WALLET_CERT_FILE               — the Pass Type ID certificate, PEM
 *   APPLE_WALLET_KEY_FILE                — its private key, PEM (APPLE_WALLET_KEY_PASSWORD if encrypted)
 *   APPLE_WALLET_WWDR_FILE               — Apple's WWDR intermediate certificate (G4), PEM
 *
 * Nothing set, a file missing or unreadable — that wallet is simply not
 * offered: the card stays at its link, as it was before wallets.
 */
import { readFileSync } from "node:fs"
import { parseServiceAccount, type GoogleServiceAccount } from "@/lib/ai/gateway/google-service-account"

type Env = Partial<Record<string, string | undefined>>

export interface GoogleWalletConfig {
  issuerId: string
  account: GoogleServiceAccount
}

export interface AppleWalletConfig {
  passTypeId: string
  teamId: string
  certPem: string
  keyPem: string
  keyPassword: string | null
  wwdrPem: string
}

/** Files are re-read at most this often: a key put in place starts working without a restart. */
const REREAD_MS = 60_000
const files = new Map<string, { at: number; text: string | null }>()

function fileText(file: string | undefined, nowMs: number): string | null {
  if (!file) return null
  const kept = files.get(file)
  if (kept && nowMs - kept.at < REREAD_MS) return kept.text
  let text: string | null = null
  try {
    text = readFileSync(file, "utf8")
  } catch {
    text = null
  }
  files.set(file, { at: nowMs, text })
  return text
}

/** Tests write new files under the same names. */
export function forgetWalletFiles(): void {
  files.clear()
}

export function googleWalletConfig(env: Env = process.env, nowMs: number = Date.now()): GoogleWalletConfig | null {
  const issuerId = env.GOOGLE_WALLET_ISSUER_ID?.trim()
  if (!issuerId || !/^\d{6,25}$/.test(issuerId)) return null
  const account = parseServiceAccount(fileText(env.GOOGLE_WALLET_SERVICE_ACCOUNT_FILE, nowMs) ?? "")
  return account ? { issuerId, account } : null
}

const PEM_CERT = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/
const PEM_KEY = /-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/

export function appleWalletConfig(env: Env = process.env, nowMs: number = Date.now()): AppleWalletConfig | null {
  const passTypeId = env.APPLE_WALLET_PASS_TYPE_ID?.trim()
  const teamId = env.APPLE_WALLET_TEAM_ID?.trim()
  if (!passTypeId || !/^pass\.[A-Za-z0-9.-]{3,120}$/.test(passTypeId)) return null
  if (!teamId || !/^[A-Z0-9]{10}$/.test(teamId)) return null
  const cert = fileText(env.APPLE_WALLET_CERT_FILE, nowMs)?.match(PEM_CERT)?.[0]
  const key = fileText(env.APPLE_WALLET_KEY_FILE, nowMs)?.match(PEM_KEY)?.[0]
  const wwdr = fileText(env.APPLE_WALLET_WWDR_FILE, nowMs)?.match(PEM_CERT)?.[0]
  if (!cert || !key || !wwdr) return null
  return {
    passTypeId,
    teamId,
    certPem: `${cert}\n`,
    keyPem: `${key}\n`,
    keyPassword: env.APPLE_WALLET_KEY_PASSWORD || null,
    wwdrPem: `${wwdr}\n`,
  }
}

export function walletsAvailable(env: Env = process.env): { apple: boolean; google: boolean } {
  return { apple: appleWalletConfig(env) !== null, google: googleWalletConfig(env) !== null }
}
