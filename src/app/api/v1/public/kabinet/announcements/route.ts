import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readCompanyNews } from "@/lib/mtm/announcements-store"

/** «Elanlar və ad günləri»: every announcement for the person today and the coming birthdays. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readCompanyNews(self, new Date(), { all: true }) }))
