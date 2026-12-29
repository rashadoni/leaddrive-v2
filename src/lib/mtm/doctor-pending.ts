import type { Prisma } from "@prisma/client"
import { splitContactName } from "@/lib/mtm/contact-create-request"
import { normalizeMtmCoordinates } from "@/lib/mtm/geo-coordinates"

/**
 * A new doctor works from the moment the agent asks for him.
 *
 * Zeytun via the owner, 2026-12-29: in their former program a doctor stood
 * «Gözləmədə» until checked, and the agent visited him meanwhile — «чтоб и
 * работа не останавливалась и запросы чтоб были под контролем». Here a request
 * waited, and the agent could not mark a single visit to that doctor: on the
 * day of this change 45 requests had waited, the oldest since 6 December.
 *
 * So the request writes the doctor at once — with his clinic (a new one when
 * the base has none of that name), his workplace there and the agent's
 * assignment — and marks the doctor, and a clinic it had to make, with the
 * request (`pendingRequestId`). A manager then decides it as before:
 *
 * - approval clears the mark, and what the manager corrected in the request
 *   (name, specialty, number, clinic) is written onto the doctor;
 * - «this is a doctor of the base» moves the waiting doctor's visits, stops,
 *   commitments and joint-visit plans onto that doctor and hides the waiting
 *   one as his duplicate;
 * - refusal hides the doctor (and a clinic nobody else uses): he leaves the
 *   agent's lists, and his visits stay in the history, his name marked.
 *
 * An agent who says the doctor is one the base already has
 * (`existingContactId`) gets that doctor at once, beside whoever has him; the
 * assignment is ended if the request is refused.
 */

export const PENDING_SOURCE = "FIELD_PENDING"

type Tx = Prisma.TransactionClient

export type PendingRequest = {
  id: string
  organizationId: string
  requestedByAgentId: string
  displayName: string
  specialtyName: string | null
  phone: string | null
  clinicName: string
  address: string | null
  notes: string | null
  requestedCustomerId: string | null
  placeLatitude: number | null
  placeLongitude: number | null
  existingContactId?: string | null
}

export class PendingDoctorRefusal extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

/** The day an assignment starts or ends: today, at midnight UTC (as the approval always wrote it). */
export function assignmentDay(now = new Date()): Date {
  return new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`)
}

const activeOn = (day: Date) => ({
  deletedAt: null,
  effectiveFrom: { lte: day },
  OR: [{ effectiveTo: null }, { effectiveTo: { gt: day } }],
})

/**
 * The clinic a request names: the one picked from the base, else one of that
 * name, else a new one — at the agent's point when he stood there. A clinic it
 * makes carries `markWith` (the request, while it waits).
 */
export async function requestClinic(
  tx: Tx,
  request: PendingRequest,
  markWith: string | null,
): Promise<{ id: string; created: boolean }> {
  if (request.requestedCustomerId) {
    const picked = await tx.mtmCustomer.findFirst({
      where: { id: request.requestedCustomerId, organizationId: request.organizationId, deletedAt: null, objectType: { not: "DOCTOR" } },
      select: { id: true },
    })
    if (!picked) throw new PendingDoctorRefusal("MTM_WORKPLACE_REFERENCE_INVALID", "The clinic picked by the agent no longer exists")
    return { id: picked.id, created: false }
  }
  const named = await tx.mtmCustomer.findFirst({
    where: {
      organizationId: request.organizationId,
      deletedAt: null,
      objectType: { not: "DOCTOR" },
      name: { equals: request.clinicName, mode: "insensitive" },
    },
    // A clinic of the base before one another waiting request made.
    orderBy: [{ createdAt: "asc" }],
    select: { id: true, pendingRequestId: true },
  })
  if (named) return { id: named.id, created: false }
  const made = await tx.mtmCustomer.create({
    data: {
      organizationId: request.organizationId,
      name: request.clinicName,
      objectType: "CLINIC",
      category: "B",
      status: "ACTIVE",
      address: request.address,
      ...normalizeMtmCoordinates({ latitude: request.placeLatitude, longitude: request.placeLongitude }),
      notes: `Created from doctor request ${request.id}`,
      pendingRequestId: markWith,
    },
    select: { id: true },
  })
  return { id: made.id, created: true }
}

/** The agent sees the clinic: added beside its owner, never taking it from him. */
async function giveClinicToAgent(tx: Tx, input: {
  organizationId: string
  customerId: string
  agentId: string
  created: boolean
  day: Date
  source: string
  assignedBy: string | null
}) {
  const active = await tx.mtmCustomerAgentAssignment.findFirst({
    where: { organizationId: input.organizationId, customerId: input.customerId, agentId: input.agentId, ...activeOn(input.day) },
    select: { id: true },
  })
  if (active) return
  await tx.mtmCustomerAgentAssignment.create({
    data: {
      organizationId: input.organizationId,
      customerId: input.customerId,
      agentId: input.agentId,
      role: input.created ? "PRIMARY" : "SECONDARY",
      effectiveFrom: input.day,
      source: input.source,
      assignedBy: input.assignedBy,
      reason: "New doctor workplace",
    },
  })
}

export type PendingStart =
  | { kind: "doctor"; contactId: string; customerId: string; displayName: string }
  | { kind: "existing"; contactId: string; assignmentId: string | null; displayName: string }

/**
 * Written in the transaction that stores the request: the doctor the agent can
 * visit now. Returns what the phone is told.
 */
export async function startPendingDoctor(tx: Tx, request: PendingRequest, now = new Date()): Promise<PendingStart> {
  const day = assignmentDay(now)
  if (request.existingContactId) {
    const doctor = await tx.mtmContact.findFirst({
      where: { id: request.existingContactId, organizationId: request.organizationId, deletedAt: null },
      select: { id: true, displayName: true },
    })
    if (!doctor) throw new PendingDoctorRefusal("MTM_CONTACT_NOT_FOUND", "The doctor named is not in the base")
    const assignments = await tx.mtmContactAgentAssignment.findMany({
      where: { organizationId: request.organizationId, contactId: doctor.id, ...activeOn(day) },
      select: { agentId: true },
    })
    // Already his: nothing to give, nothing to take back on refusal.
    if (assignments.some((row) => row.agentId === request.requestedByAgentId)) {
      return { kind: "existing", contactId: doctor.id, assignmentId: null, displayName: doctor.displayName }
    }
    const given = await tx.mtmContactAgentAssignment.create({
      data: {
        organizationId: request.organizationId,
        contactId: doctor.id,
        agentId: request.requestedByAgentId,
        role: assignments.length ? "SECONDARY" : "PRIMARY",
        effectiveFrom: day,
        source: PENDING_SOURCE,
        reason: `Doctor request ${request.id}`,
      },
      select: { id: true },
    })
    return { kind: "existing", contactId: doctor.id, assignmentId: given.id, displayName: doctor.displayName }
  }

  const clinic = await requestClinic(tx, request, request.id)
  await giveClinicToAgent(tx, {
    organizationId: request.organizationId,
    customerId: clinic.id,
    agentId: request.requestedByAgentId,
    created: clinic.created,
    day,
    source: PENDING_SOURCE,
    assignedBy: null,
  })
  const names = splitContactName(request.displayName)
  const doctor = await tx.mtmContact.create({
    data: {
      organizationId: request.organizationId,
      ...names,
      displayName: request.displayName,
      type: "DOCTOR",
      specialtyName: request.specialtyName,
      phone: request.phone,
      mobilePhone: request.phone,
      notes: request.notes,
      source: PENDING_SOURCE,
      pendingRequestId: request.id,
      workplaces: {
        create: {
          organizationId: request.organizationId,
          customerId: clinic.id,
          isPrimary: true,
          phone: request.phone,
          source: PENDING_SOURCE,
        },
      },
      agentAssignments: {
        create: {
          organizationId: request.organizationId,
          agentId: request.requestedByAgentId,
          role: "PRIMARY",
          effectiveFrom: day,
          source: PENDING_SOURCE,
          reason: `Doctor request ${request.id}`,
        },
      },
    },
    select: { id: true, displayName: true },
  })
  return { kind: "doctor", contactId: doctor.id, customerId: clinic.id, displayName: doctor.displayName }
}

/** The doctor a waiting request wrote, when it wrote one (requests before 2026-12-29 did not). */
export async function pendingDoctorOf(tx: Tx, organizationId: string, requestId: string) {
  return tx.mtmContact.findFirst({
    where: { organizationId, pendingRequestId: requestId, deletedAt: null },
    select: {
      id: true,
      workplaces: { where: { deletedAt: null, endedOn: null }, select: { id: true, customerId: true } },
    },
  })
}

/** A clinic this request made, nobody else works at and it no longer uses, is hidden. */
async function dropClinicIfOrphan(tx: Tx, organizationId: string, requestId: string, customerId: string, now: Date) {
  const clinic = await tx.mtmCustomer.findFirst({
    where: { id: customerId, organizationId, pendingRequestId: requestId, deletedAt: null },
    select: { id: true },
  })
  if (!clinic) return
  const [workplaces, visits] = await Promise.all([
    tx.mtmContactWorkplace.count({ where: { organizationId, customerId, deletedAt: null, contact: { deletedAt: null } } }),
    tx.mtmVisit.count({ where: { organizationId, customerId, deletedAt: null } }),
  ])
  // Visited: the visits stay readable, the clinic only leaves the lists.
  await tx.mtmCustomer.update({
    where: { id: customerId },
    data: workplaces > 0 ? { pendingRequestId: null } : { deletedAt: now, status: visits > 0 ? "INACTIVE" : undefined },
  })
  if (workplaces === 0) {
    await tx.mtmCustomerAgentAssignment.updateMany({
      where: { organizationId, customerId, deletedAt: null },
      data: { deletedAt: now },
    })
  }
}

/**
 * Approved: the waiting doctor becomes an ordinary one, as the manager left
 * the request (name, patronymic, specialty, number, clinic).
 */
export async function approvePendingDoctor(tx: Tx, input: {
  request: PendingRequest
  pending: { id: string; workplaces: Array<{ id: string; customerId: string }> }
  fullName: string
  middleName: string | null
  reviewerUserId: string | null
  now?: Date
}): Promise<{ contactId: string; customerId: string; displayName: string }> {
  const now = input.now ?? new Date()
  const day = assignmentDay(now)
  const { request, pending } = input
  const clinic = await requestClinic(tx, request, null)
  const workplace = pending.workplaces[0] ?? null
  if (workplace && workplace.customerId !== clinic.id) {
    await tx.mtmContactWorkplace.update({ where: { id: workplace.id }, data: { customerId: clinic.id, updatedBy: input.reviewerUserId } })
  } else if (!workplace) {
    await tx.mtmContactWorkplace.create({
      data: { organizationId: request.organizationId, contactId: pending.id, customerId: clinic.id, isPrimary: true, phone: request.phone, source: "FIELD_APPROVED", createdBy: input.reviewerUserId },
    })
  }
  await giveClinicToAgent(tx, {
    organizationId: request.organizationId,
    customerId: clinic.id,
    agentId: request.requestedByAgentId,
    created: clinic.created,
    day,
    source: "CONTACT_CREATE_APPROVAL",
    assignedBy: input.reviewerUserId,
  })
  // The clinic this request made is now the doctor's real one — or, moved away from, no one's.
  await tx.mtmCustomer.updateMany({
    where: { id: clinic.id, organizationId: request.organizationId, pendingRequestId: request.id },
    data: { pendingRequestId: null },
  })
  if (workplace && workplace.customerId !== clinic.id) {
    await dropClinicIfOrphan(tx, request.organizationId, request.id, workplace.customerId, now)
  }
  await tx.mtmContactWorkplace.updateMany({
    where: { organizationId: request.organizationId, contactId: pending.id, source: PENDING_SOURCE },
    data: { source: "FIELD_APPROVED" },
  })
  await tx.mtmContactAgentAssignment.updateMany({
    where: { organizationId: request.organizationId, contactId: pending.id, source: PENDING_SOURCE },
    data: { source: "CONTACT_CREATE_APPROVAL", assignedBy: input.reviewerUserId, reason: "Approved new doctor request" },
  })
  await tx.mtmCustomerAgentAssignment.updateMany({
    where: { organizationId: request.organizationId, customerId: clinic.id, source: PENDING_SOURCE, deletedAt: null },
    data: { source: "CONTACT_CREATE_APPROVAL", assignedBy: input.reviewerUserId },
  })
  const names = splitContactName(request.displayName)
  const doctor = await tx.mtmContact.update({
    where: { id: pending.id },
    data: {
      ...names,
      middleName: input.middleName,
      displayName: input.fullName,
      specialtyName: request.specialtyName,
      phone: request.phone,
      mobilePhone: request.phone,
      notes: request.notes,
      source: "FIELD_APPROVED",
      pendingRequestId: null,
    },
    select: { id: true, displayName: true },
  })
  return { contactId: doctor.id, customerId: clinic.id, displayName: doctor.displayName }
}

/**
 * «This is a doctor of the base»: what the agent did with the waiting doctor
 * moves onto that doctor, and the waiting one is hidden as his duplicate.
 */
export async function mergePendingDoctor(tx: Tx, input: {
  organizationId: string
  requestId: string
  pendingContactId: string
  intoContactId: string
  now?: Date
}) {
  const now = input.now ?? new Date()
  const where = { organizationId: input.organizationId, contactId: input.pendingContactId }
  const into = { contactId: input.intoContactId }
  await tx.mtmVisit.updateMany({ where, data: into })
  await tx.mtmRoutePoint.updateMany({ where, data: into })
  await tx.mtmCommitment.updateMany({ where, data: into })
  await tx.mtmJointVisitPlan.updateMany({ where, data: into })
  await tx.mtmContactAgentAssignment.updateMany({ where: { ...where, deletedAt: null }, data: { deletedAt: now } })
  const workplaces = await tx.mtmContactWorkplace.findMany({ where: { ...where, deletedAt: null }, select: { customerId: true } })
  await tx.mtmContactWorkplace.updateMany({ where: { ...where, deletedAt: null }, data: { deletedAt: now } })
  await tx.mtmContact.update({
    where: { id: input.pendingContactId },
    data: { status: "MERGED", duplicateOfContactId: input.intoContactId, deletedAt: now },
  })
  for (const workplace of workplaces) {
    await dropClinicIfOrphan(tx, input.organizationId, input.requestId, workplace.customerId, now)
  }
}

/**
 * Refused: the doctor leaves the agent's lists, his visits stay. The doctor of
 * the base the agent named is taken back from him.
 */
export async function refusePendingDoctor(tx: Tx, input: {
  organizationId: string
  requestId: string
  pendingAssignmentId: string | null
  now?: Date
}) {
  const now = input.now ?? new Date()
  if (input.pendingAssignmentId) {
    await tx.mtmContactAgentAssignment.updateMany({
      where: { id: input.pendingAssignmentId, organizationId: input.organizationId, source: PENDING_SOURCE, deletedAt: null },
      data: { deletedAt: now },
    })
  }
  const pending = await pendingDoctorOf(tx, input.organizationId, input.requestId)
  if (!pending) return
  await tx.mtmContactAgentAssignment.updateMany({
    where: { organizationId: input.organizationId, contactId: pending.id, deletedAt: null },
    data: { deletedAt: now },
  })
  // Stops not yet made are taken off the routes; made ones stay with their visits.
  await tx.mtmRoutePoint.updateMany({
    where: { organizationId: input.organizationId, contactId: pending.id, status: "PENDING", deletedAt: null },
    data: { deletedAt: now },
  })
  // `pendingRequestId` stays: the hidden doctor reads «not approved» wherever a visit names him.
  await tx.mtmContact.update({ where: { id: pending.id }, data: { status: "INACTIVE", deletedAt: now } })
  for (const workplace of pending.workplaces) {
    await dropClinicIfOrphan(tx, input.organizationId, input.requestId, workplace.customerId, now)
  }
}
