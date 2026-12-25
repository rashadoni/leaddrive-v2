import { readOwnPayslips } from "@/lib/mtm/payroll-store"
import { withKabinet, kabinetJson } from "@/lib/mtm/kabinet/session"

/** «Maaşım»: the person's own approved slips. */
export const GET = withKabinet(async (_req, self) => kabinetJson({ success: true, data: await readOwnPayslips(self) }))
