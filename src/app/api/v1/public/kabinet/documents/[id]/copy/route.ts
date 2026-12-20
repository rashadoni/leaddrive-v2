import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { ownCopyLink } from "@/lib/mtm/kabinet/documents"

type Context = { params: Promise<{ id: string }> }

/** The person's signed copy: the same «download my copy» link the signing page gives. */
export const POST = withKabinet<Context>(async (_req, self, ctx) => {
  const { id } = await ctx.params
  return kabinetJson({ success: true, data: await ownCopyLink(self, id) })
})
