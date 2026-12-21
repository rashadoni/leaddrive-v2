/**
 * The member's card in the phone's wallet (owner 2026-12-07, «Сразу оба»): what
 * the card shows, Google's card and link, Apple's pass and its signature.
 *
 * The pass is signed for real by the host's openssl with a test certificate
 * chain made here, then unzipped and checked the way a phone checks it: every
 * file's SHA-1 in the manifest, and the manifest's signature against the chain.
 */
import { execFileSync } from "node:child_process"
import { createHash, createVerify, generateKeyPairSync } from "node:crypto"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { beforeAll, describe, expect, it } from "vitest"
import {
  appleAuthToken, companyInitials, faceFingerprint, logoKey, nextChangeAt, readLogoKey, rewardLine, walletColor, type WalletCardFace,
} from "@/lib/loyalty/wallet/card-face"
import { googleClassId, googleLoyaltyClass, googleLoyaltyObject, googleObjectId, googleSaveUrl } from "@/lib/loyalty/wallet/google"
import { applePassJson, buildPkpass, passManifest } from "@/lib/loyalty/wallet/apple-pass"
import { appleWalletConfig, forgetWalletFiles, googleWalletConfig, type AppleWalletConfig } from "@/lib/loyalty/wallet/config"
import { markPng } from "@/lib/loyalty/wallet/images"
import { phoneOf } from "@/components/loyalty/member-card-view"

const ENV = { NEXTAUTH_SECRET: "loyalty-wallet-unit-secret-0123456789", NEXT_PUBLIC_APP_URL: "https://app.test" } // gitleaks:allow — synthetic test key

const FACE: WalletCardFace = {
  accountId: "acc_wallet_1",
  organizationId: "org_kofe_1",
  company: "Kofe Bağı",
  locale: "az",
  memberName: "Aynur Məmmədova",
  number: "•••• D2XA",
  points: 70,
  tier: "Gümüş",
  next: { name: "Qızıl", pointsToGo: 430 },
  reward: { name: "Pulsuz kofe", cost: 100 },
  token: "acc_wallet_1.1.abcdefghijklmnopqrstuv", // gitleaks:allow — a made-up card token
  cardUrl: "https://app.test/k/acc_wallet_1.1.abcdefghijklmnopqrstuv",
  color: "#7C2D12",
}

describe("the card's face", () => {
  it("one fingerprint per face: the balance, the code and the name move it, nothing else is in it", () => {
    const base = faceFingerprint(FACE)
    expect(faceFingerprint({ ...FACE })).toBe(base)
    expect(faceFingerprint({ ...FACE, points: 71 })).not.toBe(base)
    expect(faceFingerprint({ ...FACE, token: "acc_wallet_1.2.zzzzzzzzzzzzzzzzzzzzzz" })).not.toBe(base)
    expect(faceFingerprint({ ...FACE, memberName: "Aynur M." })).not.toBe(base)
  })

  it("the reward line says ready or how far, in the company's language", () => {
    expect(rewardLine(FACE)).toBe("«Pulsuz kofe» üçün 30 xal qalıb")
    expect(rewardLine({ ...FACE, points: 100 })).toBe("«Pulsuz kofe» götürə bilərsiniz")
    expect(rewardLine({ ...FACE, locale: "ru", points: 40 })).toBe("До «Pulsuz kofe» — 60 баллов")
    expect(rewardLine({ ...FACE, reward: null })).toBeNull()
  })

  it("the company's colour only when it is one, two letters of its name", () => {
    expect(walletColor({ primaryColor: "#0176d3" })).toBe("#0176D3")
    expect(walletColor({ primaryColor: "red" })).toBe("#0F766E")
    expect(walletColor(null)).toBe("#0F766E")
    expect(companyInitials("Kofe Bağı")).toBe("KB")
    expect(companyInitials("«İnci» MMC")).toBe("İM")
    expect(companyInitials("Zeytun")).toBe("ZE")
  })

  it("Apple's token is the card's own and the logo address names only a real company", () => {
    const token = appleAuthToken("acc_wallet_1", ENV)!
    expect(token.length).toBeGreaterThanOrEqual(16)
    expect(appleAuthToken("acc_wallet_1", ENV)).toBe(token)
    expect(appleAuthToken("acc_wallet_2", ENV)).not.toBe(token)
    const key = logoKey("org_kofe_1", ENV)!
    expect(readLogoKey(key, ENV)).toBe("org_kofe_1")
    expect(readLogoKey(`org_other_1${key.slice(key.indexOf("."))}`, ENV)).toBeNull()
    expect(readLogoKey("org_kofe_1.forged", ENV)).toBeNull()
  })

  it("a change is stamped in a later second than the one before: an HTTP date has whole seconds", () => {
    const at = (iso: string) => new Date(iso)
    expect(nextChangeAt(null, at("2026-12-07T10:00:00.250Z"))).toEqual(at("2026-12-07T10:00:00.250Z"))
    // Same second as the previous change: moved to the next one, or the phone reads «not modified».
    expect(nextChangeAt(at("2026-12-07T10:00:00.100Z"), at("2026-12-07T10:00:00.900Z"))).toEqual(at("2026-12-07T10:00:01.000Z"))
    expect(nextChangeAt(at("2026-12-07T10:00:00.100Z"), at("2026-12-07T10:00:03.400Z"))).toEqual(at("2026-12-07T10:00:03.400Z"))
    // A clock that went back still moves forward.
    expect(nextChangeAt(at("2026-12-07T10:00:05.000Z"), at("2026-12-07T10:00:04.000Z"))).toEqual(at("2026-12-07T10:00:06.000Z"))
  })

  it("the phone decides the wallet: an iPhone sees Apple's, Android — Google's", () => {
    expect(phoneOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("ios")
    expect(phoneOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("ios")
    expect(phoneOf("Mozilla/5.0 (Linux; Android 14; SM-S918B)")).toBe("android")
    expect(phoneOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("other")
  })
})

describe("Google Wallet", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const config = {
    issuerId: "3388000000022",
    account: {
      type: "service_account" as const,
      project_id: "leaddrive-wallet",
      client_email: "wallet@leaddrive-wallet.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    },
  }

  it("the class is the company's, the object is the member's card with the till's code", () => {
    const klass = googleLoyaltyClass(FACE, config.issuerId, "https://app.test/logo.png")
    expect(klass).toMatchObject({
      id: "3388000000022.ld_org_org_kofe_1",
      issuerName: "Kofe Bağı",
      programName: "Bonus kartı",
      hexBackgroundColor: "#7C2D12",
      programLogo: { sourceUri: { uri: "https://app.test/logo.png" } },
    })
    const object = googleLoyaltyObject(FACE, config.issuerId)
    expect(object.id).toBe(googleObjectId(config.issuerId, "acc_wallet_1"))
    expect(object.classId).toBe(googleClassId(config.issuerId, "org_kofe_1"))
    expect(object.loyaltyPoints).toEqual({ label: "Xal", balance: { int: 70 } })
    expect(object.barcode).toEqual({ type: "QR_CODE", value: FACE.token, alternateText: "•••• D2XA" })
    expect(object.accountName).toBe("Aynur Məmmədova")
    expect(object.textModulesData.map((module) => module.body)).toContain("«Pulsuz kofe» üçün 30 xal qalıb")
    // Never the member's whole permanent number.
    expect(JSON.stringify(object)).not.toContain("ct_")
  })

  it("the save link is a JWT signed by the service account that only names the card", () => {
    const url = googleSaveUrl(config, "3388000000022.ld_card_acc_wallet_1", ["https://app.test"], Date.UTC(2026, 11, 7))
    expect(url.startsWith("https://pay.google.com/gp/v/save/")).toBe(true)
    const [header, claims, signature] = url.slice("https://pay.google.com/gp/v/save/".length).split(".")
    expect(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, signature, "base64url")).toBe(true)
    const body = JSON.parse(Buffer.from(claims, "base64url").toString())
    expect(body).toMatchObject({
      iss: config.account.client_email,
      aud: "google",
      typ: "savetowallet",
      origins: ["https://app.test"],
      payload: { loyaltyObjects: [{ id: "3388000000022.ld_card_acc_wallet_1" }] },
    })
    expect(url.length).toBeLessThan(1_800)
  })

  it("is offered only with an issuer number and a readable service-account file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "wallet-google-"))
    const file = path.join(dir, "sa.json")
    writeFileSync(file, JSON.stringify(config.account))
    forgetWalletFiles()
    expect(googleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: "3388000000022", GOOGLE_WALLET_SERVICE_ACCOUNT_FILE: file })?.issuerId).toBe("3388000000022")
    expect(googleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: "3388000000022" })).toBeNull()
    expect(googleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: "not-a-number", GOOGLE_WALLET_SERVICE_ACCOUNT_FILE: file })).toBeNull()
    expect(googleWalletConfig({ GOOGLE_WALLET_ISSUER_ID: "3388000000022", GOOGLE_WALLET_SERVICE_ACCOUNT_FILE: path.join(dir, "none.json") })).toBeNull()
  })
})

describe("Apple Wallet", () => {
  let dir = ""
  let config!: AppleWalletConfig
  const openssl = (args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" })

  beforeAll(() => {
    // A stand-in for Apple's WWDR intermediate and a Pass Type ID certificate it issued.
    dir = mkdtempSync(path.join(tmpdir(), "wallet-apple-"))
    openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "wwdr.key", "-out", "wwdr.pem", "-days", "2", "-subj", "/CN=Test WWDR"])
    openssl(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "pass.key", "-out", "pass.csr", "-subj", "/UID=pass.org.leaddrive.test/CN=Pass Type ID: pass.org.leaddrive.test"])
    openssl(["x509", "-req", "-in", "pass.csr", "-CA", "wwdr.pem", "-CAkey", "wwdr.key", "-CAcreateserial", "-out", "pass.pem", "-days", "2"])
    forgetWalletFiles()
    config = appleWalletConfig({
      APPLE_WALLET_PASS_TYPE_ID: "pass.org.leaddrive.test",
      APPLE_WALLET_TEAM_ID: "ABCDE12345",
      APPLE_WALLET_CERT_FILE: path.join(dir, "pass.pem"),
      APPLE_WALLET_KEY_FILE: path.join(dir, "pass.key"),
      APPLE_WALLET_WWDR_FILE: path.join(dir, "wwdr.pem"),
    })!
  })

  it("is offered only with a pass type, a team and all three files", () => {
    expect(config).not.toBeNull()
    expect(appleWalletConfig({ APPLE_WALLET_PASS_TYPE_ID: "pass.org.leaddrive.test", APPLE_WALLET_TEAM_ID: "ABCDE12345" })).toBeNull()
    expect(appleWalletConfig({
      APPLE_WALLET_PASS_TYPE_ID: "org.leaddrive.test", APPLE_WALLET_TEAM_ID: "ABCDE12345",
      APPLE_WALLET_CERT_FILE: path.join(dir, "pass.pem"), APPLE_WALLET_KEY_FILE: path.join(dir, "pass.key"), APPLE_WALLET_WWDR_FILE: path.join(dir, "wwdr.pem"),
    })).toBeNull()
  })

  it("pass.json: the company's store card, the balance that announces its change, the till's code, our web service", () => {
    const pass = applePassJson(FACE, config, "auth-token-0123456789abcd", ENV)
    expect(pass).toMatchObject({
      formatVersion: 1,
      passTypeIdentifier: "pass.org.leaddrive.test",
      teamIdentifier: "ABCDE12345",
      serialNumber: "acc_wallet_1",
      organizationName: "Kofe Bağı",
      logoText: "Kofe Bağı",
      backgroundColor: "rgb(124, 45, 18)",
      webServiceURL: "https://app.test/api/v1/public/loyalty-wallet-service",
      authenticationToken: "auth-token-0123456789abcd",
      barcodes: [{ format: "PKBarcodeFormatQR", message: FACE.token, messageEncoding: "iso-8859-1", altText: "•••• D2XA" }],
    })
    expect(pass.storeCard.headerFields[0]).toEqual({ key: "points", label: "Xal", value: 70, changeMessage: "Balansınız: %@ xal" })
    expect(pass.storeCard.secondaryFields.map((field) => field.value)).toEqual(["Aynur Məmmədova", "Gümüş"])
    expect(pass.storeCard.auxiliaryFields[0].value).toBe("«Pulsuz kofe» üçün 30 xal qalıb")
  })

  it("the .pkpass a phone accepts: every file hashed in the manifest, the manifest signed by the chain", async () => {
    const images = { "icon.png": await markPng("Kofe Bağı", "#7C2D12", 29), "logo.png": await markPng("Kofe Bağı", "#7C2D12", 50) }
    const pkpass = await buildPkpass(FACE, config, "auth-token-0123456789abcd", images, ENV)
    const zip = await JSZip.loadAsync(pkpass)
    expect(Object.keys(zip.files).sort()).toEqual(["icon.png", "logo.png", "manifest.json", "pass.json", "signature"])
    const manifestBytes = await zip.file("manifest.json")!.async("nodebuffer")
    const manifest = JSON.parse(manifestBytes.toString()) as Record<string, string>
    for (const name of ["pass.json", "icon.png", "logo.png"]) {
      const bytes = await zip.file(name)!.async("nodebuffer")
      expect(manifest[name]).toBe(createHash("sha1").update(bytes).digest("hex"))
    }
    expect(manifestBytes.equals(passManifest({
      "pass.json": await zip.file("pass.json")!.async("nodebuffer"),
      "icon.png": await zip.file("icon.png")!.async("nodebuffer"),
      "logo.png": await zip.file("logo.png")!.async("nodebuffer"),
    }))).toBe(true)
    writeFileSync(path.join(dir, "check-manifest.json"), manifestBytes)
    writeFileSync(path.join(dir, "check-signature"), await zip.file("signature")!.async("nodebuffer"))
    // Exits non-zero, and throws, if the signature is not the chain's over these bytes.
    openssl(["smime", "-verify", "-binary", "-inform", "DER", "-in", "check-signature", "-content", "check-manifest.json", "-CAfile", "wwdr.pem", "-purpose", "any", "-out", "/dev/null"])
    // A changed byte in the manifest breaks it.
    writeFileSync(path.join(dir, "check-manifest.json"), Buffer.concat([manifestBytes, Buffer.from(" ")]))
    expect(() => openssl(["smime", "-verify", "-binary", "-inform", "DER", "-in", "check-signature", "-content", "check-manifest.json", "-CAfile", "wwdr.pem", "-purpose", "any", "-out", "/dev/null"])).toThrow()
    expect(readFileSync(path.join(dir, "pass.pem"), "utf8")).toContain("BEGIN CERTIFICATE")
  })

  it("the company's mark is a real PNG of the asked size", async () => {
    const png = await markPng("Kofe Bağı", "#7C2D12", 58)
    expect(png.subarray(1, 4).toString()).toBe("PNG")
    expect(png.readUInt32BE(16)).toBe(58)
    expect(png.readUInt32BE(20)).toBe(58)
  })
})
