import { fileResponse } from "@/lib/mtm/employee-documents-http"
import { kabinetJson, withKabinet } from "@/lib/mtm/kabinet/session"
import { getOwnPhoto, postOwnPhoto } from "@/lib/mtm/file-requests-http"

/** The photograph of the document the person is asked for: put, and looked at again by its owner. */
export const GET = withKabinet(async (req, self) => { const photo = await getOwnPhoto(self, req); return fileResponse(photo.bytes, photo.mimeType, photo.fileName, true) })
export const POST = withKabinet(async (req, self) => kabinetJson({ success: true, data: await postOwnPhoto(self, req) }))
