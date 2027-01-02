import { NextResponse } from "next/server"
import { z } from "zod"
import { withMtmAttendanceAuth } from "@/lib/mtm/with-attendance-auth"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendanceRequestFailure, attendanceRequestResponse } from "@/lib/mtm/attendance-request-http"
import { mtmExcelAttachment } from "@/lib/mtm/excel-contract"
import { EMAS_CHUNK, EMAS_QUESTIONS, type EmasQuestionKind } from "@/lib/mtm/emas-check"
import { EMAS_MAX_BYTES } from "@/lib/mtm/emas-check-file"
import { applyEmasCheck, previewEmasCheck, readEmasCheck, undoEmasCheck, type EmasApplyItem } from "@/lib/mtm/emas-check-store"
import { buildEmasTodo } from "@/lib/mtm/emas-check-todo"

/**
 * Personnel → «Əməkdaşlar» → «ƏMAS-dan gətir» (src/lib/mtm/emas-check-store.ts).
 * GET  — the latest check; ?file=todo&check=<id>&locale=az — its list of what to do in ƏMAS, as a file.
 * POST multipart `action`:
 *   preview — `file`, `links` (who is who, as HR answered): the comparison; writes nothing;
 *   apply   — the same and `check`, `items`: at most EMAS_CHUNK cases, each with the key the preview gave it;
 *   undo    — `check`: the cards as they stood, for ten minutes.
 * The file is read and dropped: it is not kept anywhere.
 */
const Links = z.record(z.string().regex(/^\d{1,6}$/), z.string().min(1).max(191))
const Answers = z.object(Object.fromEntries(EMAS_QUESTIONS.map((kind) => [kind, z.enum(["emas", "us", "outside"]).optional()])) as Record<EmasQuestionKind, z.ZodOptional<z.ZodEnum<{ emas: "emas"; us: "us"; outside: "outside" }>>>).strict()
const Items = z.array(z.object({ id: z.string().min(2).max(200), key: z.string().regex(/^[a-f0-9]{32}$/), phone: z.string().max(40).optional(), payFrom: z.string().max(10).optional(), answers: Answers.optional() }).strict()).min(1).max(EMAS_CHUNK)
const Check = z.string().uuid()
const invalid = () => new AttendanceRequestError("MTM_ATTENDANCE_IMPORT_INVALID", 400)

function actorOf(auth: { orgId: string; userId: string; principalType?: "session" | "api_key" }) {
  if (auth.principalType !== "session") throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
  return { organizationId: auth.orgId, userId: auth.userId, principalType: "session" as const }
}
function parsed<T>(schema: z.ZodType<T>, raw: FormDataEntryValue | null, empty?: string): T {
  let value: unknown
  try { value = JSON.parse(typeof raw === "string" && raw ? raw : empty ?? "") } catch { throw invalid() }
  const read = schema.safeParse(value)
  if (!read.success) throw invalid()
  return read.data
}

export const GET = withMtmAttendanceAuth("read", async (req, auth) => {
  try {
    const actor = actorOf(auth), params = new URL(req.url).searchParams
    if (params.get("file") !== "todo") return attendanceRequestResponse(await readEmasCheck(actor))
    const id = Check.safeParse(params.get("check")), check = id.success ? await readEmasCheck(actor, id.data) : null
    if (!check) throw new AttendanceRequestError("MTM_ATTENDANCE_EMAS_NOT_FOUND", 404)
    return new NextResponse(new Uint8Array(await buildEmasTodo(check, params.get("locale") ?? "az")), { status: 200, headers: mtmExcelAttachment("emas-siyahi.xlsx") })
  } catch (error) { return attendanceRequestFailure(error) }
})

export const POST = withMtmAttendanceAuth("write", async (req, auth) => {
  try {
    const actor = actorOf(auth)
    if (Number(req.headers.get("content-length") ?? 0) > EMAS_MAX_BYTES + 512 * 1024) throw new AttendanceRequestError("MTM_ATTENDANCE_IMPORT_TOO_LARGE", 413)
    const form = await req.formData().catch(() => null), action = String(form?.get("action") ?? "")
    if (!form) throw invalid()
    if (action === "undo") {
      const id = Check.safeParse(form.get("check"))
      if (!id.success) throw invalid()
      return attendanceRequestResponse(await undoEmasCheck(actor, id.data))
    }
    const file = form.get("file")
    if (!(file instanceof File) || !file.name.toLowerCase().endsWith(".xlsx")) throw new AttendanceRequestError("MTM_ATTENDANCE_IMPORT_NOT_XLSX", 415)
    if (file.size <= 0 || file.size > EMAS_MAX_BYTES) throw new AttendanceRequestError("MTM_ATTENDANCE_IMPORT_TOO_LARGE", 413)
    const bytes = Buffer.from(await file.arrayBuffer()), links = parsed(Links, form.get("links"), "{}")
    if (action === "preview") return attendanceRequestResponse(await previewEmasCheck(actor, bytes, file.name.slice(0, 255), links))
    const check = Check.safeParse(form.get("check"))
    if (action !== "apply" || !check.success) throw invalid()
    return attendanceRequestResponse({ results: await applyEmasCheck(actor, bytes, { checkId: check.data, links, items: parsed(Items, form.get("items")) as EmasApplyItem[] }) })
  } catch (error) { return attendanceRequestFailure(error) }
})
