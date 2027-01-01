import { baseRoleOf, workingAs } from "@/lib/role-ids"
import { NextResponse } from "next/server"
import { bookingDb as prisma } from "./db"
import type { AuthResult } from "@/lib/api-auth"
import type { Prisma } from "@prisma/client"
import { BOOKING_MODULE_ID } from "@/lib/modules"

export const BOOKING_ROLES = ["admin", "superadmin", "manager", "sales", "support", "ticketing"] as const

export function isBookingOperator(role: string, principalType = "session"): boolean {
  return principalType === "session" && BOOKING_ROLES.some((allowed) => allowed === baseRoleOf(role))
}

/** Who can take meetings: people Meetings is open to. «Sales» hidden in the user card has no say in it. */
export function bookingHostWhere(orgId: string, ids?: string[]): Prisma.UserWhereInput {
  return { organizationId: orgId, isActive: true, ...(ids ? { id: { in: ids } } : {}), AND: [workingAs(...BOOKING_ROLES)], OR: [{ role: { in: ["admin", "superadmin"] } }, { NOT: { hiddenModules: { has: BOOKING_MODULE_ID } } }] }
}

export interface BookingAccess {
  orgId: string
  userId: string
  administrator: boolean
  hostIds: string[] | null
  writableHostIds: string[] | null
  phoneRestricted: boolean
}

/** RLS is the tenant boundary; this additional predicate is the own/team boundary. */
export function bookingScope(access: BookingAccess, write = false): Prisma.BookingWhereInput {
  const hosts = write ? access.writableHostIds : access.hostIds
  return { organizationId: access.orgId, ...(hosts === null ? {} : { hostUserId: { in: hosts } }) }
}

/** What one person may see and change, whoever asks: their own request, or a job that writes to them. */
export async function bookingAccessOf(person: { orgId: string; userId: string; role: string; hideCustomerPhoneForOperators?: boolean }): Promise<BookingAccess> {
  const administrator = person.role === "admin" || person.role === "superadmin"
  const grants = administrator ? [] : await prisma.bookingCoordinatorGrant.findMany({
    where: { organizationId: person.orgId, coordinatorUserId: person.userId },
    select: { hostUserId: true, canManage: true },
  })
  return {
    orgId: person.orgId,
    userId: person.userId,
    administrator,
    hostIds: administrator ? null : [...new Set([person.userId, ...grants.map((row) => row.hostUserId)])],
    writableHostIds: administrator ? null : [...new Set([person.userId, ...grants.filter((row) => row.canManage).map((row) => row.hostUserId)])],
    phoneRestricted: !administrator && person.hideCustomerPhoneForOperators === true,
  }
}

export async function bookingAccess(auth: AuthResult): Promise<BookingAccess | NextResponse> {
  if (!auth.userId || !isBookingOperator(auth.role, auth.principalType ?? "")) {
    return NextResponse.json({ error: "Forbidden", code: "FORBIDDEN" }, { status: 403 })
  }
  return bookingAccessOf({ orgId: auth.orgId, userId: auth.userId, role: auth.role, hideCustomerPhoneForOperators: auth.hideCustomerPhoneForOperators })
}
