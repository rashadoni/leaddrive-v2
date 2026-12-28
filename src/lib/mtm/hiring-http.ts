/** What the routes of «Vakansiyalar» share: a candidate comes as JSON, or as a form with the resume in `file` and the rest as JSON in `input`. */
import type { NextRequest } from "next/server"
import { readSmallJson, readUpload } from "@/lib/mtm/employee-documents-http"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { RESUME_MAX_BYTES } from "@/lib/mtm/hiring"

export const VACANCY_NOT_FOUND = "MTM_ATTENDANCE_VACANCY_NOT_FOUND"
export const CANDIDATE_NOT_FOUND = "MTM_ATTENDANCE_CANDIDATE_NOT_FOUND"
const problem = (what: string, status = 400) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_CANDIDATE_INVALID", what, status)

export async function readCandidateForm(req: NextRequest): Promise<{ input: unknown; file: { bytes: Buffer; fileName: string } | null }> {
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) return { input: await readSmallJson(req), file: null }
  const upload = await readUpload(req, RESUME_MAX_BYTES)
  if (!upload) throw problem("file:type")
  if ("tooLarge" in upload || (upload.file && upload.file.size > RESUME_MAX_BYTES)) throw problem("file:large", 413)
  const raw = upload.form.get("input")
  let input: unknown = null
  try { input = typeof raw === "string" && raw.length <= 16_384 ? JSON.parse(raw) : null } catch { input = null }
  return { input, file: upload.file && upload.file.size > 0 ? { bytes: Buffer.from(await upload.file.arrayBuffer()), fileName: upload.file.name } : null }
}
