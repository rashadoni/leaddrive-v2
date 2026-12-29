/** What «Kabinetim» and Time share of the questionnaire's routes: one reading of the request, one set of answers. */
import type { NextRequest } from "next/server"
import { acquirePublicConcurrencySlot, consumePublicRateLimitBatch, releasePublicConcurrencySlot } from "@/lib/public-abuse-guard"
import { readFormDataRequestWithinLimit, readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { FILE_PHOTO_SIDES, type FilePhotoSide } from "@/lib/mtm/file-questions"
import { keepOwnFilePhoto, openOwnFilePhoto, saveOwnFileAnswer, sendOwnFileAnswers, startOwnFileChange, withdrawOwnFileChange } from "@/lib/mtm/file-requests-store"

/** The browser and the app send a photograph made smaller; more than this never comes from them. */
const PHOTO_MAX_BYTES = 8 * 1024 * 1024
export const readPhotoSide = (value: unknown): FilePhotoSide | null => FILE_PHOTO_SIDES.find((side) => side === value) ?? null
const INVALID = "MTM_ATTENDANCE_FILE_REQUEST_INVALID"

async function json(req: NextRequest): Promise<Record<string, unknown>> {
  const body = await readJsonRequestWithinLimit(req, 16_384)
  if (!body.ok) throw new AttendanceRequestError(INVALID, body.reason === "too_large" ? 413 : 400)
  return body.value && typeof body.value === "object" ? body.value as Record<string, unknown> : {}
}
/** PUT: one answer, `{ question, value }`. */
export const putOwnAnswer = async (self: AttendanceSelf, req: NextRequest) => saveOwnFileAnswer(self, await json(req))
/** POST: `{ action: "send" }`, `{ action: "change", topic }`, `{ action: "withdraw" }`. */
export async function postOwnFile(self: AttendanceSelf, req: NextRequest) {
  const body = await json(req)
  if (body.action === "send") return sendOwnFileAnswers(self)
  if (body.action === "change") return startOwnFileChange(self, body)
  if (body.action === "withdraw") return withdrawOwnFileChange(self)
  throw new AttendanceRequestError(INVALID, 400)
}
/** POST: a form with `side` and the photograph in `file`; bounded before its bytes are read. */
export async function postOwnPhoto(self: AttendanceSelf, req: NextRequest) {
  const rate = await consumePublicRateLimitBatch([
    { scope: "file-photo-agent", identifier: `${self.organizationId}:${self.agentId}`, identifierMode: "exact", redisHashTag: "file-photos", policy: { maxRequests: 20, windowSeconds: 60 } },
    { scope: "file-photo-tenant", identifier: self.organizationId, identifierMode: "exact", redisHashTag: "file-photos", policy: { maxRequests: 120, windowSeconds: 60 } },
  ])
  const slot = rate.allowed ? await acquirePublicConcurrencySlot("file-photo-agent", `${self.organizationId}:${self.agentId}`, { maxConcurrent: 1, leaseSeconds: 60 }) : null
  if (!rate.allowed || !slot?.allowed) throw new AttendanceRequestError("MTM_ATTENDANCE_FILE_BUSY", rate.unavailable || slot?.unavailable ? 503 : 429)
  try {
    const body = await readFormDataRequestWithinLimit(req, PHOTO_MAX_BYTES + 32_768)
    if (!body.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", body.reason === "too_large" ? "TOO_LARGE" : "EMPTY", body.reason === "too_large" ? 413 : 400)
    const side = readPhotoSide(body.value.get("side")), file = body.value.get("file")
    if (!side) throw new AttendanceRequestError(INVALID, 400)
    if (!(file instanceof File)) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_FILE_INVALID", "EMPTY")
    return await keepOwnFilePhoto(self, side, Buffer.from(await file.arrayBuffer()))
  } finally { await releasePublicConcurrencySlot(slot) }
}
export async function getOwnPhoto(self: AttendanceSelf, req: NextRequest) {
  const side = readPhotoSide(req.nextUrl.searchParams.get("side"))
  if (!side) throw new AttendanceRequestError("MTM_ATTENDANCE_FILE_NOT_FOUND", 404)
  return { ...(await openOwnFilePhoto(self, side)), fileName: side }
}
