import { Prisma } from "@prisma/client"
import { z } from "zod"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { canManageFieldMasterData } from "@/lib/mtm/field-scope"
import {
  describeDoctorMatches,
  loadContactPool,
  rankContactDuplicates,
  splitContactName,
} from "@/lib/mtm/contact-create-request"
import { normalizeMtmCoordinates } from "@/lib/mtm/geo-coordinates"
import { composePersonName } from "@/lib/mtm/person-name"

type RouteContext = { params: Promise<{ id: string }> }
const decisionSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().trim().max(1000).nullable().optional(),
  // The doctor of the base this request is about: the agent is attached to
  // them and the clinic becomes their workplace; no second doctor is made.
  existingContactId: z.string().trim().min(1).max(64).optional(),
  // A namesake: the manager says the doctor of the base is someone else.
  newDoctor: z.boolean().optional(),
  // The new doctor's patronymic. Owner 2026-12-24: «если есть 2 врача с одним
  // и тем же именем и фамилией, мы будем туда добавлять отчество» — a second
  // doctor of the same name is told apart by it, so it is asked for then.
  middleName: z.string().trim().max(80).optional(),
})

class DecisionConflict extends Error {
  constructor(readonly code: string, message: string, readonly candidates?: unknown) { super(message) }
}

export const POST = withRouteFieldRlsAuth<RouteContext>("write", async (req, auth, { params }) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor || !canManageFieldMasterData(actor)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const parsed = decisionSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid decision" }, { status: 400 })
  const { id } = await params
  const requestRecord = await prisma.mtmContactCreateRequest.findFirst({
    where: { id, organizationId: auth.orgId },
    include: { approvedContact: { select: { id: true, displayName: true } } },
  })
  if (!requestRecord) return NextResponse.json({ error: "Not found" }, { status: 404 })
  if (actor.scopedAgentIds !== null && !actor.scopedAgentIds.includes(requestRecord.requestedByAgentId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  if (actor.agentId === requestRecord.requestedByAgentId) {
    return NextResponse.json({ error: "A requester cannot review their own request", code: "MTM_SELF_REVIEW_DENIED" }, { status: 403 })
  }
  if (["APPROVED", "REJECTED", "CANCELLED"].includes(requestRecord.status)) {
    if (requestRecord.status === parsed.data.decision) return NextResponse.json({ success: true, data: requestRecord, idempotent: true })
    return NextResponse.json({ error: "Request already decided", code: "MTM_CONTACT_CREATE_ALREADY_DECIDED" }, { status: 409 })
  }

  try {
    const assignmentDate = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`)
    const result = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const claimed = await tx.mtmContactCreateRequest.updateMany({
        where: { id, organizationId: auth.orgId, status: { in: ["SUBMITTED", "IN_REVIEW", "NEEDS_INFO"] } },
        data: { status: "IN_REVIEW", reviewedBy: auth.userId || null, decisionComment: parsed.data.comment || null },
      })
      if (claimed.count !== 1) throw new DecisionConflict("MTM_CONTACT_CREATE_CONFLICT", "Request changed concurrently")

      if (parsed.data.decision === "REJECTED") {
        return tx.mtmContactCreateRequest.update({
          where: { id },
          data: { status: "REJECTED", reviewedAt: new Date() },
        })
      }

      const ranked = rankContactDuplicates(requestRecord, await loadContactPool(tx as never, auth.orgId))
      const existingContactId = parsed.data.existingContactId ?? null
      if (existingContactId && !ranked.some((match) => match.id === existingContactId)) {
        throw new DecisionConflict("MTM_CONTACT_CREATE_MATCH_GONE", "The doctor named is not a match of this request")
      }
      if (!existingContactId && !parsed.data.newDoctor && ranked.some((match) => match.exact)) {
        throw new DecisionConflict(
          "MTM_CONTACT_CREATE_DUPLICATE",
          "A matching contact already exists",
          await describeDoctorMatches(tx as never, auth.orgId, ranked),
        )
      }
      const names = splitContactName(requestRecord.displayName)
      const middleName = parsed.data.middleName || null
      const fullName = composePersonName({ ...names, middleName })
      if (!existingContactId && ranked.some((match) => match.exact)) {
        if (!middleName) throw new DecisionConflict("MTM_CONTACT_CREATE_MIDDLE_NAME_REQUIRED", "A doctor of the same name exists: give the patronymic")
        const sameFull = rankContactDuplicates({ ...requestRecord, displayName: fullName }, await loadContactPool(tx as never, auth.orgId))
          .filter((match) => match.exact)
        if (sameFull.length) {
          throw new DecisionConflict(
            "MTM_CONTACT_CREATE_SAME_FULL_NAME",
            "A doctor of the same full name exists",
            await describeDoctorMatches(tx as never, auth.orgId, sameFull),
          )
        }
      }

      // The clinic the agent picked from the base (2026-12-02); otherwise the
      // one named so, and failing that a new clinic — at the agent's point
      // when he stood there.
      let customer = requestRecord.requestedCustomerId
        ? await tx.mtmCustomer.findFirst({
            where: { id: requestRecord.requestedCustomerId, organizationId: auth.orgId, deletedAt: null, objectType: { not: "DOCTOR" } },
            select: { id: true },
          })
        : null
      if (requestRecord.requestedCustomerId && !customer) {
        throw new DecisionConflict("MTM_WORKPLACE_REFERENCE_INVALID", "The clinic picked by the agent no longer exists")
      }
      customer ??= await tx.mtmCustomer.findFirst({
        where: { organizationId: auth.orgId, deletedAt: null, name: { equals: requestRecord.clinicName, mode: "insensitive" } },
        select: { id: true },
      })
      let customerWasCreated = false
      if (!customer) {
        customer = await tx.mtmCustomer.create({
          data: {
            organizationId: auth.orgId,
            name: requestRecord.clinicName,
            objectType: "CLINIC",
            category: "B",
            status: "ACTIVE",
            address: requestRecord.address,
            ...normalizeMtmCoordinates({ latitude: requestRecord.placeLatitude, longitude: requestRecord.placeLongitude }),
            notes: `Created from approved doctor request ${requestRecord.id}`,
          },
          select: { id: true },
        })
        customerWasCreated = true
      }

      const activeCustomerAssignment = await tx.mtmCustomerAgentAssignment.findFirst({
        where: {
          organizationId: auth.orgId,
          customerId: customer.id,
          agentId: requestRecord.requestedByAgentId,
          deletedAt: null,
          effectiveFrom: { lte: assignmentDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: assignmentDate } }],
        },
        select: { id: true },
      })
      if (!activeCustomerAssignment) {
        await tx.mtmCustomerAgentAssignment.create({
          data: {
            organizationId: auth.orgId,
            customerId: customer.id,
            agentId: requestRecord.requestedByAgentId,
            // A new clinic has no owner. An existing clinic may already have a
            // different PRIMARY owner, so approval grants workplace visibility
            // without silently transferring that clinic away from them.
            role: customerWasCreated ? "PRIMARY" : "SECONDARY",
            effectiveFrom: assignmentDate,
            source: "CONTACT_CREATE_APPROVAL",
            assignedBy: auth.userId || null,
            reason: "Approved new doctor workplace",
          },
        })
      }
      if (existingContactId) {
        const activeWorkplace = await tx.mtmContactWorkplace.findFirst({
          where: { organizationId: auth.orgId, contactId: existingContactId, customerId: customer.id, deletedAt: null, endedOn: null },
          select: { id: true },
        })
        if (!activeWorkplace) {
          const anyWorkplace = await tx.mtmContactWorkplace.findFirst({
            where: { organizationId: auth.orgId, contactId: existingContactId, deletedAt: null, endedOn: null },
            select: { id: true },
          })
          await tx.mtmContactWorkplace.create({
            data: {
              organizationId: auth.orgId,
              contactId: existingContactId,
              customerId: customer.id,
              isPrimary: !anyWorkplace,
              phone: requestRecord.phone,
              source: "FIELD_APPROVED",
              createdBy: auth.userId || null,
            },
          })
        }
        const contactAssignments = await tx.mtmContactAgentAssignment.findMany({
          where: {
            organizationId: auth.orgId,
            contactId: existingContactId,
            deletedAt: null,
            effectiveFrom: { lte: assignmentDate },
            OR: [{ effectiveTo: null }, { effectiveTo: { gt: assignmentDate } }],
          },
          select: { agentId: true },
        })
        if (!contactAssignments.some((row: { agentId: string }) => row.agentId === requestRecord.requestedByAgentId)) {
          await tx.mtmContactAgentAssignment.create({
            data: {
              organizationId: auth.orgId,
              contactId: existingContactId,
              agentId: requestRecord.requestedByAgentId,
              // A doctor another employee already has stays theirs; the agent
              // is added beside them, as with an existing clinic above.
              role: contactAssignments.length ? "SECONDARY" : "PRIMARY",
              effectiveFrom: assignmentDate,
              source: "CONTACT_CREATE_APPROVAL",
              assignedBy: auth.userId || null,
              reason: "Approved doctor request for a doctor of the base",
            },
          })
        }
        const contact = await tx.mtmContact.findFirst({
          where: { id: existingContactId, organizationId: auth.orgId },
          select: { id: true, displayName: true },
        })
        await tx.mtmContactCreateRequest.update({
          where: { id },
          data: {
            status: "APPROVED",
            approvedContactId: existingContactId,
            approvedCustomerId: customer.id,
            reviewedAt: new Date(),
          },
        })
        return { ...requestRecord, status: "APPROVED", approvedContact: contact, approvedCustomerId: customer.id, linkedToExisting: true }
      }

      const contact = await tx.mtmContact.create({
        data: {
          organizationId: auth.orgId,
          ...names,
          middleName,
          displayName: fullName,
          type: "DOCTOR",
          specialtyName: requestRecord.specialtyName,
          phone: requestRecord.phone,
          mobilePhone: requestRecord.phone,
          notes: requestRecord.notes,
          source: "FIELD_APPROVED",
          workplaces: {
            create: {
              organizationId: auth.orgId,
              customerId: customer.id,
              isPrimary: true,
              phone: requestRecord.phone,
              source: "FIELD_APPROVED",
              createdBy: auth.userId || null,
            },
          },
          agentAssignments: {
            create: {
              organizationId: auth.orgId,
              agentId: requestRecord.requestedByAgentId,
              role: "PRIMARY",
              source: "CONTACT_CREATE_APPROVAL",
              assignedBy: auth.userId || null,
              reason: "Approved new doctor request",
            },
          },
        },
        select: { id: true, displayName: true },
      })
      await tx.mtmContactCreateRequest.update({
        where: { id },
        data: {
          status: "APPROVED",
          approvedContactId: contact.id,
          approvedCustomerId: customer.id,
          reviewedAt: new Date(),
        },
      })
      return { ...requestRecord, status: "APPROVED", approvedContact: contact, approvedCustomerId: customer.id }
    })
    return NextResponse.json({ success: true, data: result })
  } catch (error) {
    if (error instanceof DecisionConflict) {
      return NextResponse.json({ error: error.message, code: error.code, duplicateCandidates: error.candidates }, { status: 409 })
    }
    console.error("[MTM/contact-create-requests/decision]", error)
    return NextResponse.json({ error: "Failed to decide request" }, { status: 500 })
  }
})
