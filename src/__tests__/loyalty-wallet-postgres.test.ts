/**
 * The member's card in Apple Wallet and Google Wallet (owner 2026-12-07, «Сразу оба») on a real Postgres, connected as
 * an application role without BYPASSRLS, the tables under the standard tenant policy and the migration's CHECK.
 * Google is stood in for at `fetch` (what its API would receive), Apple's push by a recorder; the pass is signed for
 * real by the host's openssl with a test certificate chain. Everything on our side is real — the card's own routes,
 * Apple's web service routes, the minute sync.
 *
 *  - The card at its link offers the wallets the platform has; a forged token gets nothing from either.
 *  - Google: the company's class and the member's card are written before the link is given; the link names the card.
 *  - Apple: the pass carries the card's own token; only that token registers a phone, and only for a card that was
 *    given to Apple Wallet. The phone asks what changed and gets the new pass, or «not modified».
 *  - The balance moves → the next sync PATCHes Google's card and pushes Apple's phones; nothing moves → nothing is sent.
 *    A phone Apple says is gone is forgotten. Another company's card is never touched.
 *
 * Set LOYALTY_WALLET_TEST_DATABASE_URL to an admin connection, e.g.
 *   docker run --rm -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55505:5432 postgres:16
 *   LOYALTY_WALLET_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55505/postgres
 * Without it the suite is skipped. CI runs it in `static-checks` and in the deploy («Loyalty wallet database gate»),
 * where `LOYALTY_WALLET_DB_GATE=required` turns a missing URL into a failure.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { generateKeyPairSync } from "node:crypto"
import { createRequire } from "node:module"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import JSZip from "jszip"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const adminUrl = process.env.LOYALTY_WALLET_TEST_DATABASE_URL
if (!adminUrl && process.env.LOYALTY_WALLET_DB_GATE === "required") {
  throw new Error("LOYALTY_WALLET_TEST_DATABASE_URL is required by the loyalty wallet database gate")
}

const scratch = vi.hoisted(() => {
  process.env.NEXTAUTH_SECRET = "loyalty-wallet-test-secret-0123456789" // gitleaks:allow — synthetic test key
  process.env.NEXTAUTH_URL = "https://app.test"
  process.env.NEXT_PUBLIC_APP_URL = "https://app.test"
  process.env.TENANT_PII_MASTER_KEY = "0123456789abcdef".repeat(4) // gitleaks:allow — synthetic test key
  const admin = process.env.LOYALTY_WALLET_TEST_DATABASE_URL
  if (!admin) return null
  const name = `loyalty_wallet_${process.pid}_${Date.now()}`
  const role = `${name}_app`
  const db = new URL(admin)
  db.pathname = `/${name}`
  const app = new URL(db)
  app.username = role
  app.password = "loyalty-wallet-fixture-only"
  process.env.DATABASE_URL = app.toString()
  return { name, role, adminDb: db.toString() }
})

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }))

/* ─── Google, stood in ───────────────────────────────────────────────── */

const google = vi.hoisted(() => ({
  calls: [] as Array<{ method: string; path: string; body: Record<string, unknown> | null }>,
  objects: new Set<string>(),
  classes: new Set<string>(),
  tokens: 0,
}))

async function fakeGoogle(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  if (url.host === "oauth2.googleapis.com") {
    google.tokens += 1
    return json(200, { access_token: `ya29.test-${google.tokens}`, expires_in: 3600 })
  }
  if (url.host !== "walletobjects.googleapis.com") return json(404, {})
  const method = init?.method ?? "GET"
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null
  const path = url.pathname.replace("/walletobjects/v1", "")
  google.calls.push({ method, path, body })
  const [, kind, id] = path.split("/")
  const store = kind === "loyaltyClass" ? google.classes : google.objects
  if (method === "POST") {
    if (store.has(String(body!.id))) return json(409, { error: { code: 409 } })
    store.add(String(body!.id))
    return json(200, body)
  }
  if (method === "PATCH") return store.has(decodeURIComponent(id)) ? json(200, body) : json(404, { error: { code: 404 } })
  return json(404, {})
}

const ROOT = process.cwd()
const PRISMA_CLI = createRequire(import.meta.url).resolve("prisma/build/index.js")
const MIGRATION = "20270127090000_loyalty_wallet_cards"
const RLS_TABLES = ["contacts", "loyalty_accounts", "loyalty_transactions", "loyalty_tiers", "loyalty_rewards", "loyalty_redemptions", "loyalty_wallet_devices"]
const PASS_TYPE = "pass.org.leaddrive.test"
const ISSUER = "3388000000022"

const ORG = "org-kofe-w"
const OTHER = "org-other-w"

function cli(args: string[], env: NodeJS.ProcessEnv, input?: string) {
  const result = spawnSync(process.execPath, [PRISMA_CLI, ...args], { input, encoding: "utf8", env, timeout: 240_000, maxBuffer: 16 * 1024 * 1024 })
  if (result.status !== 0) {
    throw new Error(`prisma ${args[0]} failed: ${String(result.stderr || result.stdout || result.error).replace(/postgres(?:ql)?:\/\/[^\s]+/g, "[test database]")}`)
  }
}
const sql = (url: string, statement: string) => cli(["db", "execute", "--url", url, "--stdin"], process.env, statement)
function schemaWithoutEmbeddings(): string {
  const schema = readFileSync(path.join(ROOT, "prisma/schema.prisma"), "utf8")
  const file = path.join(mkdtempSync(path.join(tmpdir(), "loyalty-wallet-schema-")), "schema.prisma")
  writeFileSync(file, schema.split("\n").filter((line) => !/Unsupported\("vector/.test(line)).join("\n"))
  return file
}
function tenantPolicy(table: string): string {
  return `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "${table}"
  USING ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.org_id', true) OR current_setting('app.rls_bypass', true) = 'on');`
}
/** The migration's CHECK, as an ALTER on top of `db push`, which knows none. */
function migrationChecks(): string[] {
  const text = readFileSync(path.join(ROOT, "prisma/migrations", MIGRATION, "migration.sql"), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
  const checks: string[] = []
  for (const match of text.matchAll(/CONSTRAINT "(loyalty_wallet_devices_\w+_check)"\s+CHECK \(/g)) {
    let depth = 0
    let end = match.index! + match[0].length - 1
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++
      else if (text[end] === ")" && --depth === 0) break
    }
    checks.push(`ALTER TABLE "loyalty_wallet_devices" ADD CONSTRAINT "${match[1]}" CHECK ${text.slice(match.index! + match[0].length - 1, end + 1)}`)
  }
  if (checks.length !== 1) throw new Error(`expected the migration's one CHECK, found ${checks.length}`)
  return checks
}

;(scratch ? describe : describe.skip)("the member's card in Apple Wallet and Google Wallet, on a real Postgres", () => {
  type Prisma = typeof import("@/lib/prisma").prisma
  let prisma!: Prisma
  let rls!: typeof import("@/lib/rls-context")
  let cardLink!: typeof import("@/lib/loyalty/card-link")
  let face!: typeof import("@/lib/loyalty/wallet/card-face")
  let config!: typeof import("@/lib/loyalty/wallet/config")
  let googleLib!: typeof import("@/lib/loyalty/wallet/google")
  let sync!: typeof import("@/lib/loyalty/wallet/sync")
  let cardRoute!: typeof import("@/app/api/v1/public/loyalty-card/[token]/route")
  let googleRoute!: typeof import("@/app/api/v1/public/loyalty-card/[token]/wallet/google/route")
  let appleRoute!: typeof import("@/app/api/v1/public/loyalty-card/[token]/wallet/apple/route")
  let registerRoute!: typeof import("@/app/api/v1/public/loyalty-wallet-service/v1/devices/[device]/registrations/[passType]/[serial]/route")
  let updatesRoute!: typeof import("@/app/api/v1/public/loyalty-wallet-service/v1/devices/[device]/registrations/[passType]/route")
  let passRoute!: typeof import("@/app/api/v1/public/loyalty-wallet-service/v1/passes/[passType]/[serial]/route")
  let logoRoute!: typeof import("@/app/api/v1/public/loyalty-wallet-service/logo/[key]/route")
  let createdDb = false
  let createdRole = false
  let address = 0
  const pushed: string[][] = []
  const goneTokens = new Set<string>()
  const pusher = async (_config: unknown, tokens: string[]) => {
    pushed.push(tokens)
    return new Map(tokens.map((token) => [token, goneTokens.has(token) ? ("gone" as const) : ("sent" as const)]))
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bypass = (fn: () => Promise<unknown>): Promise<any> => rls.runWithRlsBypass(fn) as Promise<any>
  const tokenOf = (accountId: string, version = 1) => cardLink.cardToken(accountId, version)!
  const authOf = (accountId: string) => `ApplePass ${face.appleAuthToken(accountId)}`

  async function call(handler: (req: NextRequest, ctx: never) => Promise<Response>, method: string, url: string, init: { body?: unknown; headers?: Record<string, string>; params?: Record<string, string> } = {}) {
    const req = new NextRequest(`http://localhost:3000${url}`, {
      method,
      headers: { "content-type": "application/json", "x-real-ip": `10.1.${Math.floor(address / 250)}.${(address++ % 250) + 1}`, ...(init.headers ?? {}) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    })
    return handler(req, { params: Promise.resolve(init.params ?? {}) } as never)
  }
  const register = (device: string, serial: string, auth: string | null, pushToken: string, passType = PASS_TYPE) =>
    call(registerRoute.POST as never, "POST", `/x`, { body: { pushToken }, headers: auth ? { authorization: auth } : {}, params: { device, passType, serial } })
  const unregister = (device: string, serial: string, auth: string | null) =>
    call(registerRoute.DELETE as never, "DELETE", `/x`, { headers: auth ? { authorization: auth } : {}, params: { device, passType: PASS_TYPE, serial } })
  const updates = (device: string, since?: string) =>
    call(updatesRoute.GET as never, "GET", `/x${since ? `?passesUpdatedSince=${since}` : ""}`, { params: { device, passType: PASS_TYPE } })
  const latest = (serial: string, auth: string | null, ifModifiedSince?: string) =>
    call(passRoute.GET as never, "GET", `/x`, {
      headers: { ...(auth ? { authorization: auth } : {}), ...(ifModifiedSince ? { "if-modified-since": ifModifiedSince } : {}) },
      params: { passType: PASS_TYPE, serial },
    })
  const account = (id: string) =>
    bypass(() => prisma.loyaltyAccount.findUnique({ where: { id }, select: { walletGoogleAt: true, walletAppleAt: true, walletFingerprint: true, walletSyncedAt: true, walletChangedAt: true, updatedAt: true } }))
  const credit = (id: string, orgId: string, points: number) =>
    rls.runWithTenant(orgId, () => prisma.loyaltyAccount.update({ where: { id }, data: { points: { increment: points }, lifetimePoints: { increment: points } } }))

  beforeAll(async () => {
    sql(adminUrl!, `CREATE ROLE "${scratch!.role}" LOGIN PASSWORD 'loyalty-wallet-fixture-only' NOSUPERUSER NOBYPASSRLS`)
    createdRole = true
    sql(adminUrl!, `CREATE DATABASE "${scratch!.name}"`)
    createdDb = true
    cli(["db", "push", "--schema", schemaWithoutEmbeddings(), "--skip-generate", "--accept-data-loss"], { ...process.env, DATABASE_URL: scratch!.adminDb })
    sql(scratch!.adminDb, [...RLS_TABLES.map(tenantPolicy), ...migrationChecks().map((statement) => `${statement};`)].join("\n"))
    sql(scratch!.adminDb, `GRANT USAGE ON SCHEMA public TO "${scratch!.role}"; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${scratch!.role}"`)

    // The platform's wallet keys: a Google service account and a test Apple chain, as the server would have them.
    const dir = mkdtempSync(path.join(tmpdir(), "loyalty-wallet-keys-"))
    const openssl = (args: string[]) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" })
    openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "wwdr.key", "-out", "wwdr.pem", "-days", "2", "-subj", "/CN=Test WWDR"])
    openssl(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "pass.key", "-out", "pass.csr", "-subj", `/UID=${PASS_TYPE}/CN=Pass Type ID`])
    openssl(["x509", "-req", "-in", "pass.csr", "-CA", "wwdr.pem", "-CAkey", "wwdr.key", "-CAcreateserial", "-out", "pass.pem", "-days", "2"])
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    writeFileSync(path.join(dir, "sa.json"), JSON.stringify({
      type: "service_account", project_id: "leaddrive-wallet", client_email: "wallet@leaddrive-wallet.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    }))
    Object.assign(process.env, {
      GOOGLE_WALLET_ISSUER_ID: ISSUER,
      GOOGLE_WALLET_SERVICE_ACCOUNT_FILE: path.join(dir, "sa.json"),
      APPLE_WALLET_PASS_TYPE_ID: PASS_TYPE,
      APPLE_WALLET_TEAM_ID: "ABCDE12345",
      APPLE_WALLET_CERT_FILE: path.join(dir, "pass.pem"),
      APPLE_WALLET_KEY_FILE: path.join(dir, "pass.key"),
      APPLE_WALLET_WWDR_FILE: path.join(dir, "wwdr.pem"),
    })

    vi.stubGlobal("fetch", vi.fn(fakeGoogle))
    prisma = (await import("@/lib/prisma")).prisma
    rls = await import("@/lib/rls-context")
    cardLink = await import("@/lib/loyalty/card-link")
    face = await import("@/lib/loyalty/wallet/card-face")
    config = await import("@/lib/loyalty/wallet/config")
    googleLib = await import("@/lib/loyalty/wallet/google")
    sync = await import("@/lib/loyalty/wallet/sync")
    cardRoute = await import("@/app/api/v1/public/loyalty-card/[token]/route")
    googleRoute = await import("@/app/api/v1/public/loyalty-card/[token]/wallet/google/route")
    appleRoute = await import("@/app/api/v1/public/loyalty-card/[token]/wallet/apple/route")
    registerRoute = await import("@/app/api/v1/public/loyalty-wallet-service/v1/devices/[device]/registrations/[passType]/[serial]/route")
    updatesRoute = await import("@/app/api/v1/public/loyalty-wallet-service/v1/devices/[device]/registrations/[passType]/route")
    passRoute = await import("@/app/api/v1/public/loyalty-wallet-service/v1/passes/[passType]/[serial]/route")
    logoRoute = await import("@/app/api/v1/public/loyalty-wallet-service/logo/[key]/route")
    config.forgetWalletFiles()
    googleLib.forgetGoogleWalletTokens()

    await bypass(async () => {
      const settings = { language: "az", timezone: "Asia/Baku" }
      await prisma.organization.create({ data: { id: ORG, name: "Kofe Bağı", slug: ORG, settings, branding: { primaryColor: "#7C2D12" } } })
      await prisma.organization.create({ data: { id: OTHER, name: "Digər Kafe", slug: OTHER, settings } })
      await prisma.loyaltyReward.create({ data: { organizationId: ORG, name: "Pulsuz kofe", pointsCost: 100 } })
      await prisma.contact.create({ data: { id: "ct-aynur-w", organizationId: ORG, fullName: "Aynur Məmmədova", phone: "+994554443322" } })
      await prisma.contact.create({ data: { id: "ct-tural-w", organizationId: ORG, fullName: "Tural Əliyev", phone: "+994554443323" } })
      await prisma.contact.create({ data: { id: "ct-other-w", organizationId: OTHER, fullName: "Digər üzv", phone: "+994501112233" } })
      await prisma.loyaltyAccount.create({ data: { id: "acc-aynur-w", organizationId: ORG, contactId: "ct-aynur-w", points: 70, lifetimePoints: 70 } })
      await prisma.loyaltyAccount.create({ data: { id: "acc-tural-w", organizationId: ORG, contactId: "ct-tural-w", points: 10, lifetimePoints: 10 } })
      await prisma.loyaltyAccount.create({ data: { id: "acc-other-w", organizationId: OTHER, contactId: "ct-other-w", points: 5, lifetimePoints: 5 } })
    })
  }, 300_000)

  afterAll(async () => {
    vi.unstubAllGlobals()
    if (prisma) await prisma.$disconnect().catch(() => {})
    if (createdDb) sql(adminUrl!, `DROP DATABASE IF EXISTS "${scratch!.name}" WITH (FORCE)`)
    if (createdRole) sql(adminUrl!, `DROP ROLE IF EXISTS "${scratch!.role}"`)
  })

  it("the card at its link offers both wallets; a forged token gets nothing from either", async () => {
    const card = await call(cardRoute.GET as never, "GET", "/x", { params: { token: tokenOf("acc-aynur-w") } })
    expect(((await card.json()) as { data: { wallets: unknown } }).data.wallets).toEqual({ apple: true, google: true })
    const forged = "acc-aynur-w.1.AAAAAAAAAAAAAAAAAAAAAA"
    expect((await call(googleRoute.GET as never, "GET", "/x", { params: { token: forged } })).status).toBe(404)
    expect((await call(appleRoute.GET as never, "GET", "/x", { params: { token: forged } })).status).toBe(404)
    // After «Новая ссылка» the old token is a forged one.
    await bypass(() => prisma.loyaltyAccount.update({ where: { id: "acc-tural-w" }, data: { cardLinkVersion: 2 } }))
    expect((await call(appleRoute.GET as never, "GET", "/x", { params: { token: tokenOf("acc-tural-w", 1) } })).status).toBe(404)
    expect(google.calls).toHaveLength(0)
  })

  it("Google: the company's class and the member's card are written first, the link only names the card", async () => {
    const res = await call(googleRoute.GET as never, "GET", "/x", { params: { token: tokenOf("acc-aynur-w") } })
    expect(res.status).toBe(200)
    const { data } = (await res.json()) as { data: { url: string } }
    expect(data.url.startsWith("https://pay.google.com/gp/v/save/")).toBe(true)
    const claims = JSON.parse(Buffer.from(data.url.split("/").at(-1)!.split(".")[1], "base64url").toString())
    expect(claims.payload).toEqual({ loyaltyObjects: [{ id: `${ISSUER}.ld_card_acc-aynur-w` }] })

    const [klass, object] = google.calls
    expect(klass).toMatchObject({ method: "POST", path: "/loyaltyClass", body: { id: `${ISSUER}.ld_org_${ORG}`, issuerName: "Kofe Bağı", hexBackgroundColor: "#7C2D12" } })
    expect(object).toMatchObject({ method: "POST", path: "/loyaltyObject", body: { loyaltyPoints: { balance: { int: 70 } }, accountName: "Aynur Məmmədova" } })
    expect((object.body as { barcode: { value: string } }).barcode.value).toBe(tokenOf("acc-aynur-w"))

    // Google fetches the company's mark from the address in the class.
    const logoUri = (klass.body as { programLogo: { sourceUri: { uri: string } } }).programLogo.sourceUri.uri
    const logo = await call(logoRoute.GET as never, "GET", "/x", { params: { key: logoUri.split("/").at(-1)! } })
    expect(logo.status).toBe(200)
    expect(logo.headers.get("content-type")).toBe("image/png")
    expect((await call(logoRoute.GET as never, "GET", "/x", { params: { key: `${OTHER}.forged` } })).status).toBe(404)

    const stamped = await account("acc-aynur-w")
    expect(stamped.walletGoogleAt).not.toBeNull()
    expect(stamped.walletFingerprint).toMatch(/^[0-9a-f]{64}$/)
    // The sync has nothing to do until the card changes.
    expect(stamped.walletSyncedAt!.getTime()).toBe(stamped.updatedAt.getTime())

    // A second press: the class is not written again, the card is patched.
    google.calls.length = 0
    expect((await call(googleRoute.GET as never, "GET", "/x", { params: { token: tokenOf("acc-aynur-w") } })).status).toBe(200)
    expect(google.calls.map((row) => `${row.method} ${row.path.split("/")[1]}`)).toEqual(["POST loyaltyObject", "PATCH loyaltyObject"])
  })

  it("Apple: the pass carries the card's own token and our web service", async () => {
    const res = await call(appleRoute.GET as never, "GET", "/x", { params: { token: tokenOf("acc-aynur-w") } })
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("application/vnd.apple.pkpass")
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()))
    const pass = JSON.parse(await zip.file("pass.json")!.async("string"))
    expect(pass).toMatchObject({
      passTypeIdentifier: PASS_TYPE,
      serialNumber: "acc-aynur-w",
      authenticationToken: face.appleAuthToken("acc-aynur-w"),
      webServiceURL: "https://app.test/api/v1/public/loyalty-wallet-service",
      organizationName: "Kofe Bağı",
    })
    expect(pass.storeCard.headerFields[0].value).toBe(70)
    expect(zip.file("signature")).not.toBeNull()
    expect((await account("acc-aynur-w")).walletAppleAt).not.toBeNull()
  })

  it("only the card's own token registers a phone, and only for a card given to Apple Wallet", async () => {
    expect((await register("device-1", "acc-aynur-w", null, "pushtoken1")).status).toBe(401)
    expect((await register("device-1", "acc-aynur-w", authOf("acc-tural-w"), "pushtoken1")).status).toBe(401)
    expect((await register("device-1", "acc-aynur-w", authOf("acc-aynur-w"), "push token!")).status).toBe(400)
    expect((await register("device-1", "acc-aynur-w", authOf("acc-aynur-w"), "pushtoken1", "pass.someone.else")).status).toBe(404)
    // Tural's card never went to Apple Wallet: his own token does not register a phone either.
    expect((await register("device-1", "acc-tural-w", authOf("acc-tural-w"), "pushtoken1")).status).toBe(401)
    expect((await register("device-1", "acc-aynur-w", authOf("acc-aynur-w"), "pushtoken1")).status).toBe(201)
    expect((await register("device-1", "acc-aynur-w", authOf("acc-aynur-w"), "pushtoken1")).status).toBe(200)
    const rows = await bypass(() => prisma.loyaltyWalletDevice.findMany({ select: { organizationId: true, loyaltyAccountId: true, pushToken: true } }))
    expect(rows).toEqual([{ organizationId: ORG, loyaltyAccountId: "acc-aynur-w", pushToken: "pushtoken1" }])
    // The table itself refuses what Apple would never send.
    await expect(bypass(() => prisma.loyaltyWalletDevice.create({
      data: { organizationId: ORG, loyaltyAccountId: "acc-aynur-w", deviceLibraryId: "bad device", pushToken: "x" },
    }))).rejects.toThrow()
  })

  it("the phone asks what changed and gets the new pass, or «not modified»", async () => {
    const first = await updates("device-1")
    expect(first.status).toBe(200)
    const listed = (await first.json()) as { serialNumbers: string[]; lastUpdated: string }
    expect(listed.serialNumbers).toEqual(["acc-aynur-w"])
    expect((await updates("device-1", listed.lastUpdated)).status).toBe(204)
    expect((await updates("device-unknown")).status).toBe(204)

    const now = await latest("acc-aynur-w", authOf("acc-aynur-w"))
    expect(now.status).toBe(200)
    const lastModified = now.headers.get("last-modified")!
    expect((await latest("acc-aynur-w", authOf("acc-aynur-w"), lastModified)).status).toBe(304)
    expect((await latest("acc-aynur-w", authOf("acc-tural-w"))).status).toBe(401)
    expect((await latest("acc-aynur-w", null)).status).toBe(401)
  })

  it("the balance moves → the next sync tells Google and Apple's phones; nothing moves → nothing is sent", async () => {
    // Nothing changed since the cards were given.
    google.calls.length = 0
    const quiet = await sync.runLoyaltyWalletSync({ push: pusher })
    expect(quiet.google + quiet.apple).toBe(0)
    expect(google.calls).toHaveLength(0)
    expect(pushed).toHaveLength(0)

    const before = await account("acc-aynur-w")
    const tag = String(before.walletChangedAt!.getTime())
    await credit("acc-aynur-w", ORG, 35)
    // Another company's card moves too, and was never given to a wallet.
    await credit("acc-other-w", OTHER, 50)

    // In the same second as the card's last change (a fast till after the customer added it): an HTTP date has
    // whole seconds, and the phone must not read «not modified». (Found by the deploy gate on 2026-12-07.)
    // Never later than the real clock: the sync stamps the row with this moment, and a stamp ahead of the clock
    // makes the next real write look older than the sync — on a runner fast enough to still be inside that second
    // the next case then found nothing to check (deploy gate, 2026-12-07, twice).
    const sameSecond = new Date(Math.min(Date.now(), Math.floor(before.walletChangedAt!.getTime() / 1000) * 1000 + 999))
    const moved = await sync.runLoyaltyWalletSync({ push: pusher, now: sameSecond })
    expect(moved).toMatchObject({ checked: 1, google: 1, apple: 1, pushed: 1, failed: 0 })
    const patch = google.calls.find((row) => row.method === "PATCH" && row.path.startsWith("/loyaltyObject/"))!
    expect((patch.body as { loyaltyPoints: { balance: { int: number } } }).loyaltyPoints.balance.int).toBe(105)
    expect(pushed).toEqual([["pushtoken1"]])

    // The phone, woken, finds the card changed and fetches it with the new balance.
    const changed = await updates("device-1", tag)
    expect(((await changed.json()) as { serialNumbers: string[] }).serialNumbers).toEqual(["acc-aynur-w"])
    const pass = await latest("acc-aynur-w", authOf("acc-aynur-w"), new Date(before.walletChangedAt!.getTime()).toUTCString())
    expect(pass.status).toBe(200)
    const zip = await JSZip.loadAsync(Buffer.from(await pass.arrayBuffer()))
    expect(JSON.parse(await zip.file("pass.json")!.async("string")).storeCard.headerFields[0].value).toBe(105)
    // With 105 points the reward is ready: the card says so.
    expect(JSON.parse(await zip.file("pass.json")!.async("string")).storeCard.auxiliaryFields[0].value).toBe("«Pulsuz kofe» götürə bilərsiniz")

    // Sent once: the next tick has nothing.
    google.calls.length = 0
    pushed.length = 0
    const again = await sync.runLoyaltyWalletSync({ push: pusher })
    expect(again.checked).toBe(0)
    expect(google.calls).toHaveLength(0)
    expect(pushed).toHaveLength(0)
  })

  it("a write that changes nothing on the card's face sends nothing; a phone Apple says is gone is forgotten", async () => {
    // The card was opened at its link: the account row moves, the face does not.
    await rls.runWithTenant(ORG, () => prisma.loyaltyAccount.update({ where: { id: "acc-aynur-w" }, data: { cardOpenedAt: new Date() } }))
    const same = await sync.runLoyaltyWalletSync({ push: pusher })
    expect(same).toMatchObject({ checked: 1, same: 1, google: 0, apple: 0 })
    expect(pushed).toHaveLength(0)

    goneTokens.add("pushtoken1")
    await credit("acc-aynur-w", ORG, 1)
    const gone = await sync.runLoyaltyWalletSync({ push: pusher })
    expect(gone).toMatchObject({ apple: 1, pushed: 0 })
    expect(await bypass(() => prisma.loyaltyWalletDevice.count())).toBe(0)
  })

  it("the card removed from the phone: its registration goes", async () => {
    expect((await register("device-2", "acc-aynur-w", authOf("acc-aynur-w"), "pushtoken2")).status).toBe(201)
    expect((await unregister("device-2", "acc-aynur-w", authOf("acc-tural-w"))).status).toBe(401)
    expect(await bypass(() => prisma.loyaltyWalletDevice.count())).toBe(1)
    expect((await unregister("device-2", "acc-aynur-w", authOf("acc-aynur-w"))).status).toBe(200)
    expect(await bypass(() => prisma.loyaltyWalletDevice.count())).toBe(0)
  })
})
