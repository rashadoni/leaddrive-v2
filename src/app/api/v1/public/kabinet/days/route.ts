import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readOwnDays } from "@/lib/mtm/kabinet/panel"

/** «Giriş-çıxış»: today and the month before it, as the person marked them. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readOwnDays(self) }))
