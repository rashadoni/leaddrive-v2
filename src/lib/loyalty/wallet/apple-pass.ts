/**
 * The member's card in Apple Wallet (owner 2026-12-07, «Сразу оба»): a signed
 * `.pkpass` — pass.json, the images, a manifest of their SHA-1 hashes and a
 * detached PKCS#7 signature of the manifest made with LeadDrive's Pass Type ID
 * certificate (and Apple's WWDR intermediate).
 *
 * The pass names Apple's web service (apple-service.ts): the phone registers
 * there, and when the card's face changes the server pushes and the phone
 * fetches the new pass. `changeMessage` on the balance makes the phone say the
 * new balance on its lock screen.
 *
 * The signature is made by the host's `openssl` — Node's crypto has no CMS — with
 * the key written to a private temporary directory for the length of the call.
 */
import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import JSZip from "jszip"
import { publicAppBase } from "../card-link"
import { WALLET_WORDS, rewardLine, type WalletCardFace } from "./card-face"
import type { AppleWalletConfig } from "./config"

const run = promisify(execFile)
const SIGN_TIMEOUT_MS = 10_000

export const APPLE_SERVICE_PATH = "/api/v1/public/loyalty-wallet-service"

const CHANGE_MESSAGE: Record<WalletCardFace["locale"], string> = {
  az: "Balansınız: %@ xal",
  ru: "Ваш баланс: %@ баллов",
  en: "Your balance: %@ points",
}

function rgb(color: string): string {
  const value = /^#[0-9a-fA-F]{6}$/.test(color) ? color : "#0F766E"
  return `rgb(${parseInt(value.slice(1, 3), 16)}, ${parseInt(value.slice(3, 5), 16)}, ${parseInt(value.slice(5, 7), 16)})`
}

/** pass.json for one card. */
export function applePassJson(
  face: WalletCardFace,
  config: Pick<AppleWalletConfig, "passTypeId" | "teamId">,
  authToken: string,
  env: Partial<Record<string, string | undefined>> = process.env,
) {
  const words = WALLET_WORDS[face.locale]
  const secondary: Array<Record<string, unknown>> = [{ key: "member", label: words.member, value: face.memberName ?? face.number }]
  if (face.tier) secondary.push({ key: "tier", label: words.tier, value: face.tier, textAlignment: "PKTextAlignmentRight" })
  const auxiliary: Array<Record<string, unknown>> = []
  const reward = rewardLine(face)
  if (reward) auxiliary.push({ key: "reward", label: words.reward, value: reward })
  else if (face.next) auxiliary.push({ key: "next", label: words.next, value: words.nextToGo(face.next.name, face.next.pointsToGo) })
  const back: Array<Record<string, unknown>> = [
    { key: "number", label: words.number, value: face.number },
    { key: "till", label: words.program, value: words.showAtTill },
    { key: "card", label: words.openCard, value: face.cardUrl, attributedValue: `<a href="${face.cardUrl}">${words.openCard}</a>` },
  ]
  if (face.next && reward) back.splice(1, 0, { key: "next", label: words.next, value: words.nextToGo(face.next.name, face.next.pointsToGo) })
  return {
    formatVersion: 1,
    passTypeIdentifier: config.passTypeId,
    teamIdentifier: config.teamId,
    serialNumber: face.accountId,
    organizationName: face.company,
    description: words.description(face.company),
    logoText: face.company,
    foregroundColor: "rgb(255, 255, 255)",
    labelColor: "rgb(255, 255, 255)",
    backgroundColor: rgb(face.color),
    sharingProhibited: true,
    webServiceURL: `${publicAppBase(env)}${APPLE_SERVICE_PATH}`,
    authenticationToken: authToken,
    barcodes: [{ format: "PKBarcodeFormatQR", message: face.token, messageEncoding: "iso-8859-1", altText: face.number }],
    storeCard: {
      headerFields: [{ key: "points", label: words.points, value: face.points, changeMessage: CHANGE_MESSAGE[face.locale] }],
      secondaryFields: secondary,
      auxiliaryFields: auxiliary,
      backFields: back,
    },
  }
}

/** manifest.json: each file's SHA-1, as Apple wants it. */
export function passManifest(files: Record<string, Buffer>): Buffer {
  const manifest: Record<string, string> = {}
  for (const [name, bytes] of Object.entries(files)) manifest[name] = createHash("sha1").update(bytes).digest("hex")
  return Buffer.from(JSON.stringify(manifest))
}

/** The manifest's detached PKCS#7 signature (DER), made by the host's openssl. */
export async function signManifest(manifest: Buffer, config: AppleWalletConfig): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "ld-pkpass-"))
  try {
    const file = (name: string) => path.join(dir, name)
    await Promise.all([
      writeFile(file("manifest.json"), manifest, { mode: 0o600 }),
      writeFile(file("cert.pem"), config.certPem, { mode: 0o600 }),
      writeFile(file("key.pem"), config.keyPem, { mode: 0o600 }),
      writeFile(file("wwdr.pem"), config.wwdrPem, { mode: 0o600 }),
    ])
    const args = [
      "smime", "-binary", "-sign",
      "-signer", file("cert.pem"), "-inkey", file("key.pem"), "-certfile", file("wwdr.pem"),
      "-in", file("manifest.json"), "-out", file("signature"), "-outform", "DER",
    ]
    // The password goes by the environment, never on the command line other processes can read.
    if (config.keyPassword) args.push("-passin", "env:LD_WALLET_KEY_PASSWORD")
    await run("openssl", args, {
      timeout: SIGN_TIMEOUT_MS,
      // Only what openssl needs: not the server's own secrets.
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", ...(config.keyPassword ? { LD_WALLET_KEY_PASSWORD: config.keyPassword } : {}) } as unknown as NodeJS.ProcessEnv,
    })
    return await readFile(file("signature"))
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** The whole .pkpass. */
export async function buildPkpass(
  face: WalletCardFace,
  config: AppleWalletConfig,
  authToken: string,
  images: Record<string, Buffer>,
  env: Partial<Record<string, string | undefined>> = process.env,
): Promise<Buffer> {
  const files: Record<string, Buffer> = {
    "pass.json": Buffer.from(JSON.stringify(applePassJson(face, config, authToken, env))),
    ...images,
  }
  const manifest = passManifest(files)
  const signature = await signManifest(manifest, config)
  const zip = new JSZip()
  for (const [name, bytes] of Object.entries(files)) zip.file(name, bytes)
  zip.file("manifest.json", manifest)
  zip.file("signature", signature)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
