/** What the routes of «Sorğular» share. */
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import type { AuthResult } from "@/lib/api-auth"
import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { isTenantCapabilityEnabled } from "@/lib/tenant-capabilities"
import { RequestError, type RequestRefusal } from "@/lib/requests/store"
import type { RequestReader } from "@/lib/requests/view"

export const requestReader = (auth: Pick<AuthResult, "orgId" | "userId" | "role">): RequestReader => ({ orgId: auth.orgId, userId: auth.userId, role: auth.role })

const STATUS: Record<RequestRefusal, number> = { NOT_FOUND: 404, ALREADY_DECIDED: 409, STEP_MOVED: 409, OWN_REQUEST: 403, NOT_YOURS: 403, TEXT_REQUIRED: 400, NOBODY_DECIDES: 409 }

export function refusal(error: unknown, where: string): NextResponse {
  if (error instanceof RequestError) return NextResponse.json({ error: error.message, code: error.code }, { status: STATUS[error.code] })
  console.error(`[${where}]`, error)
  return NextResponse.json({ error: "Internal server error" }, { status: 500 })
}

/** The customer named is the organization's own and one this role may read; an id is not a way to learn a name. */
export async function readCustomer(auth: AuthResult, input: { companyId?: string | null; contactId?: string | null }): Promise<boolean> {
  const access = orgRoleAccess(auth.orgId)
  if (input.companyId) {
    if (!checkPermission(auth.role as Role, "companies", "read", access)) return false
    return Boolean(await prisma.company.findFirst({ where: { id: input.companyId, organizationId: auth.orgId }, select: { id: true } }))
  }
  if (input.contactId) {
    if (!checkPermission(auth.role as Role, "contacts", "read", access)) return false
    return Boolean(await prisma.contact.findFirst({ where: { id: input.contactId, organizationId: auth.orgId }, select: { id: true } }))
  }
  return true
}

/**
 * Leave has one home. A person whose days are kept in «Kadr uçotu» asks for
 * them there — with the balance, the timesheet and its own decision; here the
 * kind «leave» is for everybody else (docs/module-plans/sign-approvals.md).
 */
export async function leaveBelongsToPersonnel(orgId: string, userId: string): Promise<boolean> {
  const organization = await prisma.organization.findUnique({ where: { id: orgId }, select: { plan: true, addons: true, modules: true, features: true } })
  if (!organization || !isTenantCapabilityEnabled("personnel", organization)) return false
  const card = await prisma.mtmAgent.findFirst({ where: { organizationId: orgId, userId, status: "ACTIVE", attendanceParticipant: true }, select: { id: true } })
  return Boolean(card)
}
