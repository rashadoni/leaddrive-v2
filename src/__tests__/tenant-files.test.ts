/**
 * A client deleted for good takes every file with it, and nothing of the client next to it. On 2026-12-31 the deletion
 * was found to leave employees' documents, candidates' CVs, documents for signature, chat media, visit photos, agents'
 * documents and tickets' attachments on the server. Files here are real files; only the rows are given.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({ prisma: {} }))

import { tenantFileLocations } from "@/lib/crypto/tenant-file-locations"
import { collectTenantNamedFiles, NAMED_FILES, removeTenantFiles, type TenantFileClient } from "@/lib/tenant-files"

const GOES = "cgoes000000000000000000001"
const STAYS = "cstays00000000000000000001"

/** Rows as the tables hold them: which model, which column, for whom. */
const ROWS: Array<[model: string, field: string, directory: string, value: (name: string) => string]> = [
  ["contractFile", "fileName", "contracts", (name) => name],
  ["taskAttachment", "fileName", "tasks", (name) => name],
  ["dealFile", "fileName", "deal-files", (name) => name],
  ["teamMessageFile", "fileName", "discussion-files", (name) => name],
  ["ticketAttachment", "fileName", "tickets", (name) => name],
  ["eQaimeInvoice", "pdfFile", "e-qaime", (name) => name],
  ["productionSpec", "drawingFile", "production-drawings", (name) => name],
  ["productionOrder", "drawingFile", "production-drawings", (name) => name],
  ["mtmPhoto", "url", "mtm-photos", (name) => `/uploads/mtm-photos/${name}`],
  ["mtmDocument", "storageKey", "mtm-documents", (name) => name],
  ["mtmAttendanceAttachment", "storageKey", "mtm-attendance", (name) => name],
  ["bookingPage", "photoUrl", "booking-photos", (name) => `/uploads/booking-photos/${name}`],
  ["organization", "logo", "logos", (name) => `/uploads/logos/${name}`],
]
const DIRECTORIES = ["employee-files", "candidate-files", "employee-templates", "position-instructions", "sign-documents", "approval-files", "company-marks", "bill-files", "invoice-answers", "procurement-files", "bank-statements", "loyalty-receipts", "call-recordings", "call-phrases", "inbox", "whatsapp", "telegram", "web-chat", "contract-images", "avatars", "email-images", "a-kind-added-tomorrow"]

let runtime = ""
let logs = ""
const before: Record<string, string | undefined> = {}
const uploads = (...parts: string[]) => path.join(runtime, "uploads", ...parts)
const put = (...parts: string[]) => {
  const file = uploads(...parts)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, "x")
  return file
}
const everyFile = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const full = path.join(directory, name)
  return statSync(full).isDirectory() ? everyFile(full) : [full]
}).sort()

type Row = Record<string, string | null>
let tables: Record<string, Row[]> = {}
/** Answers a `where` the way the module asks: equals, `in`, `not`. */
const client = new Proxy({} as TenantFileClient, {
  get: (_target, model: string) => ({
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      if (!(model in tables)) throw new Error(`no table ${model}`)
      return tables[model].filter((row) => Object.entries(where).every(([field, rule]) => {
        if (typeof rule === "string") return row[field] === rule
        const { in: list, not } = rule as { in?: string[]; not?: string }
        return (list === undefined || list.includes(row[field] ?? "")) && (not === undefined || row[field] !== not)
      }))
    },
  }),
})
const erase = async (orgId: string) => removeTenantFiles(orgId, await collectTenantNamedFiles(orgId, client))

beforeAll(() => {
  for (const name of ["LEADDRIVE_RUNTIME_DIR", "LEADDRIVE_LOG_DIR", "MTM_DOCUMENT_STORAGE_DIR", "HELP_VIDEO_ASSET_DIR"]) { before[name] = process.env[name]; delete process.env[name] }
  // The runtime guard refuses /tmp, as it should in production.
  runtime = mkdtempSync(path.join(homedir(), ".tenant-files-test-"))
  logs = mkdtempSync(path.join(homedir(), ".tenant-files-logs-"))
  process.env.LEADDRIVE_RUNTIME_DIR = runtime
  process.env.LEADDRIVE_LOG_DIR = logs
})
afterAll(() => {
  for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
  for (const folder of [runtime, logs]) rmSync(folder, { recursive: true, force: true })
})

beforeEach(() => {
  rmSync(uploads(), { recursive: true, force: true })
  tables = {}
  for (const orgId of [GOES, STAYS]) {
    for (const directory of DIRECTORIES) put(directory, orgId, "paper.pdf")
    put("call-recordings", orgId, "call.tracks", "0.ulaw")
    for (const [model, field, directory, value] of ROWS) {
      const name = `${orgId}-${model}`
      put(directory, name)
      ;(tables[model] ??= []).push({ id: orgId, organizationId: orgId, [field]: value(name) })
    }
    put("mtm-photos", ".thumbs", `${orgId}-mtmPhoto.w480.webp`)
    put("tasks", ".thumbs", `${orgId}-taskAttachment.w480.webp`)
  }
})

describe("the files of a client deleted for good", () => {
  it("all leave the disk, and the client next to it keeps every one", async () => {
    const files = everyFile(uploads())
    const kept = files.filter((file) => file.includes(STAYS))
    expect(files.length).toBe(kept.length * 2)

    const result = await erase(GOES)

    expect(everyFile(uploads())).toEqual(kept)
    expect(result).toEqual({ files: ROWS.length + 2, directories: DIRECTORIES.length, failed: 0 })
    for (const directory of DIRECTORIES) expect(existsSync(uploads(directory, GOES))).toBe(false)
  })

  it("a second deletion finds nothing and fails on nothing", async () => {
    await erase(GOES)
    expect(await erase(GOES)).toEqual({ files: 0, directories: 0, failed: 0 })
  })

  it("a picture another client also shows stays, and an address elsewhere is not ours to follow", async () => {
    tables.bookingPage.find((row) => row.organizationId === GOES)!.photoUrl = `/uploads/booking-photos/${STAYS}-bookingPage`
    tables.organization.find((row) => row.id === GOES)!.logo = "https://example.com/logo.png"
    await erase(GOES)
    expect(existsSync(uploads("booking-photos", `${STAYS}-bookingPage`))).toBe(true)
    expect(existsSync(uploads("logos", `${STAYS}-organization`))).toBe(true)
  })

  it("a stored name with a path in it leads nowhere", async () => {
    const outside = path.join(runtime, "keep.txt")
    writeFileSync(outside, "x")
    tables.contractFile = [{ organizationId: GOES, fileName: "../../keep.txt" }, { organizationId: GOES, fileName: `../inbox/${STAYS}/paper.pdf` }, { organizationId: GOES, fileName: ".." }]
    await erase(GOES)
    expect(existsSync(outside)).toBe(true)
    expect(existsSync(uploads("inbox", STAYS, "paper.pdf"))).toBe(true)
  })

  it.each(["", ".", "..", "../x", "a/b"])("an organization id that is no directory name (%j) sweeps nothing", async (orgId) => {
    const files = everyFile(uploads())
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    expect((await removeTenantFiles(orgId, [])).failed).toBe(1)
    log.mockRestore()
    expect(everyFile(uploads())).toEqual(files)
  })

  it("a table that cannot be read stops the deletion before the rows go", async () => {
    delete tables.mtmPhoto
    await expect(collectTenantNamedFiles(GOES, client)).rejects.toThrow("no table mtmPhoto")
  })
})

describe("no file is forgotten", () => {
  it("every location where a row knows the owner is named here", () => {
    // The same list the sealing sweep walks: a location with the organization in its path empties itself.
    const source = readFileSync(path.resolve(__dirname, "../lib/crypto/tenant-file-locations.ts"), "utf8")
    const owned = [...source.matchAll(/ownedFileLocation\(\s*"([a-z-]+)"/g)].map((match) => match[1]).filter((name) => !name.endsWith("-thumbnails"))
    expect(owned.length).toBeGreaterThanOrEqual(8)
    expect(owned.filter((name) => !(name in NAMED_FILES))).toEqual([])
    expect(tenantFileLocations().length).toBeGreaterThan(owned.length)
  })

  it("every module that writes straight into a shared directory writes into one of them", () => {
    // `runtime…UploadDirectory("x")` with no organization beside it: the file stands under a bare name.
    const root = path.resolve(__dirname, "..")
    const bare = everyFile(root).filter((file) => /\.ts$/.test(file) && !file.includes("__tests__") && !file.endsWith("tenant-file-locations.ts")).flatMap((file) => {
      const text = readFileSync(file, "utf8")
      if (!/\bwriteFile\(/.test(text)) return []
      if (/org(?:anization)?Id\b[^\n]*\)|\.organizationId\)/.test(text.split("\n").filter((line) => /path\.(?:posix\.)?join\(/.test(line)).join("\n"))) return []
      return [...text.matchAll(/runtime(?:Public|Private)UploadDirectory\("([a-z-]+)"\)/g)].map((match) => match[1])
    })
    const transient = ["email-attachments"]
    expect([...new Set(bare)].filter((name) => !(name in NAMED_FILES) && !transient.includes(name))).toEqual([])
    expect(new Set(bare).size).toBeGreaterThanOrEqual(3)
  })
})
