import { withKabinet } from "@/lib/mtm/kabinet/session"
import { fileResponse } from "@/lib/mtm/employee-documents-http"
import { openOwnCertificate } from "@/lib/mtm/certificates-store"

type Context = { params: Promise<{ id: string }> }

/** The person's own certificate with the company's signature and stamp. */
export const GET = withKabinet<Context>(async (_req, self, ctx) => {
  const { id } = await ctx.params, file = await openOwnCertificate(self, id)
  return fileResponse(file.bytes, "application/pdf", file.fileName, false)
})
