import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { withdrawCertificate } from "@/lib/mtm/certificates-store"

type Context = { params: Promise<{ id: string }> }

/** Not needed after all: the person takes their request back while HR have not decided. */
export const DELETE = withKabinet<Context>(async (_req, self, ctx) => {
  const { id } = await ctx.params
  return kabinetJson({ success: true, data: await withdrawCertificate(self, id) })
})
