/**
 * Who sees salaries, and the salary in force — for whatever names one: a certificate, a labour contract, a bonus. The
 * changes themselves are written and shown by employment-changes-store.ts; this reads what is in force and no more, so the
 * documents may ask without knowing how a change is made.
 *
 * Called inside the tenant's context: the table is under FORCE RLS.
 */
import { Prisma } from "@prisma/client"
import { decryptForTenantBound } from "@/lib/crypto/tenant-pii-encryption"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import { payOn, readChangeDetails, type StoredChangeKind } from "@/lib/mtm/employment-changes"
import type { Pay } from "@/lib/mtm/positions"

type Tx = Prisma.TransactionClient
export const PAY_ADMIN_ONLY_SETTING_KEY = "personnelPayAdminOnly"

/** Whether the reader sees salaries: an administrator always, HR unless the company keeps them to administrators. */
export async function payAccess(tx: Tx, organizationId: string, access: { isAdmin: boolean }): Promise<{ seesPay: boolean; adminOnly: boolean }> {
  const row = await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: PAY_ADMIN_ONLY_SETTING_KEY } }, select: { value: true } })
  const adminOnly = row?.value === true
  return { seesPay: access.isAdmin || !adminOnly, adminOnly }
}
export async function requirePayAccess(tx: Tx, organizationId: string, access: { isAdmin: boolean }) {
  if (!(await payAccess(tx, organizationId, access)).seesPay) throw new AttendanceRequestError("MTM_ATTENDANCE_PAY_FORBIDDEN", 403)
}

/** The person's salary on a day; null — none is written. A row that does not open is refused, never read as «no salary». */
export async function payInForce(tx: Tx, organizationId: string, agentId: string, day: string): Promise<Pay | null> {
  const rows = await tx.mtmEmploymentChange.findMany({
    where: { organizationId, agentId, cancelledAt: null }, take: 500,
    select: { id: true, kind: true, effectiveFrom: true, effectiveTo: true, signedAt: true, details: true, createdAt: true },
  })
  return payOn(rows.map((row) => {
    let details: ReturnType<typeof readChangeDetails> = null
    try { details = readChangeDetails(JSON.parse(decryptForTenantBound(organizationId, "mtm_employment_changes", "details", row.details))) } catch { details = null }
    if (!details) throw new AttendanceRequestError("MTM_ATTENDANCE_CHANGE_UNREADABLE", 409)
    return { id: row.id, createdAt: row.createdAt.toISOString(), kind: row.kind as StoredChangeKind, effectiveFrom: row.effectiveFrom.toISOString().slice(0, 10), effectiveTo: row.effectiveTo?.toISOString().slice(0, 10) ?? null, signed: row.signedAt !== null, cancelled: false, details }
  }), day).pay
}
