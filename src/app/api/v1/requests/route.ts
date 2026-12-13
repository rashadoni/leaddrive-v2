/**
 * «Sorğular» (docs/module-plans/sign-approvals.md, step 2; owner 2026-12-13).
 *
 * GET  ?tab=waiting|mine|all&type=&limit= — the requests this person sees.
 * POST multipart `data` (JSON) + `files` — a request is sent: its people are found, the first are asked.
 *      `requestKey` — one press is one request, however often it arrives.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { resolveOrgDefaultCurrency } from "@/lib/org-default-currency"
import { inputProblems, type RequestInput } from "@/lib/requests/types"
import { loadRequestType } from "@/lib/requests/type-store"
import { dropRequestFile, fileKind, REQUEST_FILE_MAX_BYTES, REQUEST_FILES_MAX, storeRequestFile } from "@/lib/requests/files"
import { createRequest, type NewRequestFile } from "@/lib/requests/store"
import { notifyStep } from "@/lib/requests/notify"
import { outcomeFor } from "@/lib/requests/outcome"
import { waitingElsewhere } from "@/lib/requests/elsewhere"
import { listRequests, REQUEST_PAGE, REQUEST_TABS, type RequestTab } from "@/lib/requests/view"
import { leaveBelongsToPersonnel, readCustomer, refusal } from "@/lib/requests/server"

const schema = z.strictObject({
  typeKey: z.string().min(1).max(64),
  requestKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  title: z.string().max(200).optional(),
  note: z.string().max(2000).optional(),
  amount: z.number().nullable().optional(),
  date: z.string().max(10).optional(),
  periodStart: z.string().max(10).optional(),
  periodEnd: z.string().max(10).optional(),
  startTime: z.string().max(5).optional(),
  endTime: z.string().max(5).optional(),
  items: z.array(z.strictObject({ name: z.string().max(200), quantity: z.number() })).max(30).optional(),
  companyId: z.string().max(64).nullable().optional(),
  contactId: z.string().max(64).nullable().optional(),
})

export const GET = withRlsAuth("requests", "read", async (req, auth) => {
  const query = new URL(req.url).searchParams
  const asked = query.get("tab") as RequestTab
  const tab = REQUEST_TABS.includes(asked) ? asked : "waiting"
  try {
    const [data, elsewhere] = await Promise.all([
      listRequests({ orgId: auth.orgId, userId: auth.userId, role: auth.role }, { tab, typeKey: query.get("type"), limit: Number.parseInt(query.get("limit") ?? "", 10) || REQUEST_PAGE }),
      waitingElsewhere(auth),
    ])
    const counts = { ...data.counts, waiting: data.counts.waiting + elsewhere.length }
    return NextResponse.json({ success: true, data: { ...data, counts, elsewhere: tab === "waiting" && !query.get("type") ? elsewhere : [] } })
  } catch (error) {
    console.error("[requests GET]", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

export const POST = withRlsAuth("requests", "write", async (req, auth) => {
  const { orgId, userId } = auth
  const form = await req.formData().catch(() => null)
  const raw = form?.get("data")
  let json: unknown = null
  try {
    json = typeof raw === "string" ? JSON.parse(raw) : null
  } catch {
    // answered below
  }
  const parsed = schema.safeParse(json)
  if (!form || !parsed.success) return NextResponse.json({ error: "Invalid request", code: "INVALID" }, { status: 400 })
  const { typeKey, requestKey, ...data } = parsed.data
  const uploads = form.getAll("files").filter((file): file is File => file instanceof File && file.size > 0)
  if (uploads.length > REQUEST_FILES_MAX) return NextResponse.json({ error: "Too many files", code: "TOO_MANY_FILES" }, { status: 400 })
  if (uploads.some((file) => file.size > REQUEST_FILE_MAX_BYTES)) return NextResponse.json({ error: "The file is too large", code: "FILE_TOO_LARGE" }, { status: 400 })

  const stored: NewRequestFile[] = []
  let written = false
  try {
    const type = await loadRequestType(orgId, typeKey)
    if (!type?.isActive) return NextResponse.json({ error: "This kind of request is not offered", code: "TYPE_NOT_FOUND" }, { status: 404 })
    if (type.key === "leave" && (await leaveBelongsToPersonnel(orgId, userId))) return NextResponse.json({ error: "Leave is asked for in the attendance module", code: "LEAVE_IN_PERSONNEL" }, { status: 409 })
    const problems = inputProblems(type.fields, data as RequestInput, uploads.length)
    if (problems.length > 0) return NextResponse.json({ error: "The form is not complete", code: "FIELDS", problems }, { status: 400 })
    if (type.fields.customer !== "off" && !(await readCustomer(auth, data))) return NextResponse.json({ error: "Customer not found", code: "CUSTOMER_NOT_FOUND" }, { status: 400 })
    if (type.fields.file !== "off") {
      const read = await Promise.all(uploads.map(async (file) => ({ file, bytes: Buffer.from(await file.arrayBuffer()) })))
      const kinds = read.map(({ bytes }) => fileKind(bytes))
      if (kinds.some((kind) => !kind)) return NextResponse.json({ error: "Only a PDF or a picture", code: "FILE_KIND" }, { status: 400 })
      for (const [index, { file, bytes }] of read.entries()) {
        const kind = kinds[index]!
        stored.push({ fileName: (file.name || `file.${kind.ext}`).slice(0, 255), fileKey: await storeRequestFile(orgId, bytes, kind.ext), fileSize: bytes.length, mimeType: kind.mime })
      }
    }
    const created = await createRequest({ orgId, userId, type, data: data as RequestInput, currency: await resolveOrgDefaultCurrency(orgId), files: stored, requestKey, after: await outcomeFor(orgId, type.after) })
    written = !created.repeated
    if (written) {
      logAudit(orgId, "create", "approval_request", created.id, `№ ${created.number}`, { newValue: { typeKey }, userId })
      await notifyStep(orgId, created.id)
    }
    return NextResponse.json({ success: true, data: { id: created.id, number: created.number } }, { status: written ? 201 : 200 })
  } catch (error) {
    return refusal(error, "requests POST")
  } finally {
    if (!written) await Promise.all(stored.map((file) => dropRequestFile(orgId, file.fileKey)))
  }
})
