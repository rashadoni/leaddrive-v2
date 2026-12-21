import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readKabinetPanel } from "@/lib/mtm/kabinet/panel"

/** Everything the panel draws, in one answer. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readKabinetPanel(self) }))
