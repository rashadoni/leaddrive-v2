import { createHash, createHmac, randomBytes, randomInt } from "node:crypto"

/** Random bits a browser keeps; the database keeps their hash only. */
export const newToken = () => randomBytes(32).toString("base64url")
export const hashToken = (token: string) => createHash("sha256").update(token, "utf8").digest("hex")

function pepper(): string {
  const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!secret) throw new Error("NEXTAUTH_SECRET is required")
  return secret
}
/** Short codes are guessable offline, so their hash also needs a secret the database does not hold. */
const keyed = (scope: string, value: string) => createHmac("sha256", pepper()).update(`platform-admin:${scope}:${value}`).digest("hex")

export const newMailCode = () => String(randomInt(0, 1_000_000)).padStart(6, "0")
export const hashMailCode = (stepId: string, code: string) => keyed(`mail:${stepId}`, code)

/** No 0/O, 1/I/L: the codes are read off paper. */
const PAPER_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
export const RECOVERY_CODE_COUNT = 8

export function newRecoveryCode(): string {
  const chars = Array.from({ length: 12 }, () => PAPER_ALPHABET[randomInt(PAPER_ALPHABET.length)])
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].map((part) => part.join("")).join("-")
}
/** As typed from paper: any case, with or without dashes and spaces. */
export function readRecoveryCode(typed: string): string | null {
  const code = typed.toUpperCase().replace(/[\s–—-]/g, "")
  return code.length === 12 && [...code].every((char) => PAPER_ALPHABET.includes(char)) ? code : null
}
export const hashRecoveryCode = (userId: string, code: string) => keyed(`paper:${userId}`, code)
