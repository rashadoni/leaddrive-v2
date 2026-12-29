import { kabinetJson, withKabinet } from "@/lib/mtm/kabinet/session"
import { postOwnFile, putOwnAnswer } from "@/lib/mtm/file-requests-http"
import { readOwnFileQuestions } from "@/lib/mtm/file-requests-store"

/** What HR ask for the person's own file, one question at a time; and «Nəsə dəyişib?». */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readOwnFileQuestions(self) }))
export const PUT = withKabinet(async (req, self) => kabinetJson({ success: true, data: await putOwnAnswer(self, req) }))
export const POST = withKabinet(async (req, self) => kabinetJson({ success: true, data: await postOwnFile(self, req) }))
