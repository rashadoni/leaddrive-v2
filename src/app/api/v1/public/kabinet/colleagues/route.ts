import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"
import { readColleagues } from "@/lib/mtm/kabinet/team"

/** «Əməkdaşlar»: the company's employees, their departments and the work phones HR wrote on their cards. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readColleagues(self) }))
