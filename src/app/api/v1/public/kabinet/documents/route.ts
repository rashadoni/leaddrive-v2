import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readOwnDocuments } from "@/lib/mtm/kabinet/documents"

/** What waits for the person's signature, and what they have. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readOwnDocuments(self) }))
