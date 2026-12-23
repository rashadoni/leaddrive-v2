/** What the documents routes share: the reviewer from the session, the refusals in the screen's words. */
import { NextResponse, type NextRequest } from "next/server"
import { readJsonRequestWithinLimit } from "@/lib/request-body-limit"
import { SIGN_FILE_MAX_BYTES } from "@/lib/sign-docs/pdf-file"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendancePrivateHeaders, attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import type { AttendanceAuth } from "@/lib/mtm/with-attendance-auth"

/** Signed in people only: a key of the API does not open a person's papers. */
export function documentsReviewer(auth: AttendanceAuth) {
  if (auth.principalType !== "session") throw new AttendanceRequestError("MTM_ATTENDANCE_EMPLOYEE_ADMIN_REQUIRED", 403)
  return { organizationId: auth.orgId, userId: auth.userId, principalType: auth.principalType }
}

export async function paramOf(context: unknown, name: string, notFound: string): Promise<string> {
  const value = (await (context as { params: Promise<Record<string, string>> }).params)?.[name]
  if (typeof value !== "string" || !value || value.length > 191) throw new AttendanceRequestError(notFound, 404)
  return value
}

export const documentsFailure = (error: unknown) => error instanceof EmployeeDocumentProblemError
  ? NextResponse.json({ error: error.code, code: error.code, problem: error.problem, ...(error.detail ? { detail: error.detail } : {}) }, { status: error.status, headers: attendancePrivateHeaders })
  : attendanceRequestFailure(error)

/** A file the browser shows or saves; never cached, never sniffed. */
export function fileResponse(bytes: Buffer, mimeType: string, fileName: string, inline: boolean) {
  const ascii = fileName.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "_")
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      ...attendancePrivateHeaders,
      "Content-Type": mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    },
  })
}

/** A form with one file: refused before it is read when the request says it is too large. */
export async function readUpload(req: Request, maxBytes: number): Promise<{ form: FormData; file: File | null } | { tooLarge: true } | null> {
  const declared = Number(req.headers.get("content-length") ?? "0")
  if (declared > maxBytes + 64 * 1024) return { tooLarge: true }
  const form = await req.formData().catch(() => null)
  if (!form) return null
  const file = form.get("file")
  return { form, file: file instanceof File ? file : null }
}

/** What a send asks: JSON, or a form with the PDF in `file` and the rest as JSON in `input`. */
export async function readDocumentSend(req: NextRequest, maxJson = 16_384): Promise<{ input: unknown; file: { bytes: Buffer; fileName: string } | null }> {
  if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    const upload = await readUpload(req, SIGN_FILE_MAX_BYTES)
    if (upload && "tooLarge" in upload) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_FILE", "TOO_LARGE", 413)
    if (!upload) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID")
    const raw = upload.form.get("input")
    let input: unknown = null
    try { input = typeof raw === "string" ? JSON.parse(raw) : null } catch { input = null }
    return { input, file: upload.file ? { bytes: Buffer.from(await upload.file.arrayBuffer()), fileName: upload.file.name } : null }
  }
  return { input: await readSmallJson(req, maxJson), file: null }
}

export async function readSmallJson(req: NextRequest, maxBytes = 16_384): Promise<unknown> {
  const body = await readJsonRequestWithinLimit(req, maxBytes)
  if (!body.ok) throw new EmployeeDocumentProblemError("MTM_ATTENDANCE_DOCUMENT_INVALID", null, body.reason === "too_large" ? 413 : 400)
  return body.value
}
