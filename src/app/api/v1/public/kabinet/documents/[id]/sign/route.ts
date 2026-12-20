import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { openOwnSigning } from "@/lib/mtm/kabinet/documents"

type Context = { params: Promise<{ id: string }> }

/** «İmzala»: a fresh link to the signing page for the person's own turn. */
export const POST = withKabinet<Context>(async (req, self, ctx) => {
  const { id } = await ctx.params
  return kabinetJson({ success: true, data: await openOwnSigning(req, self, id) })
})
