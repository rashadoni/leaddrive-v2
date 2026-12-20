/** What the documents routes share: the reviewer from the session, the refusals in the screen's words. */
import { NextResponse } from "next/server"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { attendancePrivateHeaders, attendanceRequestFailure } from "@/lib/mtm/attendance-request-http"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-store"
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
  ? NextResponse.json({ error: error.code, code: error.code, problem: error.problem }, { status: error.status, headers: attendancePrivateHeaders })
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
