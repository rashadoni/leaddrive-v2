import { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { isMtmContactClass } from "@/lib/mtm/contact-classes"
import { withRouteFieldRlsAuth } from "@/lib/with-mtm-rls-auth"
import { isAgentInRouteScope, resolveMtmRouteActor } from "@/lib/mtm/route-permissions"
import { mtmFieldScopeRequiredResponse } from "@/lib/mtm/field-access"
import { ContactCreateSchema, parseBody } from "@/lib/mtm-validators"
import { getMtmSettings } from "@/lib/mtm-settings"
import { agentPermissionEnabled } from "@/lib/mtm/agent-permissions"
import { missingMtmContactRequiredFields } from "@/lib/mtm/contact-required-fields"
import { currentDateKey } from "@/lib/mtm/mobile-week"
import { isValidTimezone } from "@/lib/timezone"
import {
  activeFieldAssignmentWindow,
  canManageFieldMasterData,
  contactDisplayName,
  contactScopeForActor,
} from "@/lib/mtm/field-scope"
import { contactTransferSyncScopeKey } from "@/lib/mtm/contact-transfer"
import { contactCoveragePeriod, contactCoverageState } from "@/lib/mtm/contact-list-coverage"
import { CoverageSnapshotExplanationSchema } from "@/lib/mtm/coverage-policy"
import { readGovernedCoverageMany } from "@/lib/mtm/coverage-read"
import { writeMtmAudit } from "@/lib/mtm-audit"
import {
  ContactDictionaryAssignmentConflict,
  validateContactDictionaryAssignmentSet,
} from "@/lib/mtm/contact-dictionary-assignment"
import { contactCategoryWhere } from "@/lib/mtm/contact-categories"
import { contactSpecialtyFilterValues } from "@/lib/mtm/contact-explorer"
import { contactFieldFilters } from "@/lib/mtm/list-field-filters"
import { readContactBreakdown } from "@/lib/mtm/contact-breakdown"
import { personNameContains } from "@/lib/mtm/person-name"
import {
  mtmClientCategoryCounts,
  mtmClientPendingRoutePoint,
  mtmClientQuickFilter,
  mtmClientVisitInMonth,
  mtmClientVisitMonth,
  type MtmClientQuickCounts,
  type MtmClientQuickFilter,
} from "@/lib/mtm/client-list-quick"

function utcDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`)
}

function forbidden(code = "MTM_CONTACT_SCOPE_DENIED") {
  return NextResponse.json({ error: "Forbidden", code }, { status: 403 })
}

export const GET = withRouteFieldRlsAuth("read", async (req, auth) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  // Not "Forbidden": the caller may read this module, they have no employee
  // card to read it AS. The code is what the screen turns into "ask an
  // administrator to link a card" instead of a bare refusal.
  if (!actor) return mtmFieldScopeRequiredResponse()

  const settings = await getMtmSettings(auth.orgId)
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
  const asOf = utcDate(currentDateKey(new Date(), timezone))

  const params = new URL(req.url).searchParams
  const search = params.get("search")?.trim() ?? ""
  const type = params.get("type")
  const status = params.get("status")
  // `specialtyCode` is the single-choice filter «specialty» replaced.
  const specialties = contactSpecialtyFilterValues([
    ...params.getAll("specialty"),
    ...params.getAll("specialtyCode"),
  ])
  const profile = params.get("profile")
  const qualificationCategory = params.get("qualificationCategory")
  const category = params.get("category")
  const customerId = params.get("customerId")
  const region = params.get("region")
  const administrativeDistrict = params.get("administrativeDistrict")
  const locality = params.get("locality")
  const cityDistrict = params.get("cityDistrict")
  const organizationKind = params.get("organizationKind")
  const objectType = params.get("objectType")
  const ownerAgentId = params.get("ownerAgentId")
  const notAgentId = params.get("notAgentId")
  const assignmentState = params.get("assignmentState")
  const quick = mtmClientQuickFilter(params.get("quick"))
  const withCounts = params.get("withCounts") === "1"
  const coveragePeriod = contactCoveragePeriod(params.get("coveragePeriod"), asOf.toISOString().slice(0, 10))
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1)
  const limit = Math.min(200, Math.max(1, Number.parseInt(params.get("limit") ?? "50", 10) || 50))

  const and: Prisma.MtmContactWhereInput[] = []
  if (actor.role !== "ADMIN") and.push(contactScopeForActor(actor, asOf))
  // A client may be attached to several employees (owner, 2026-10-06), so
  // «whose client» is every employee attached today, not the PRIMARY alone.
  if (ownerAgentId) {
    if (!isAgentInRouteScope(actor, ownerAgentId)) return forbidden()
    and.push({
      agentAssignments: {
        some: { agentId: ownerAgentId, ...activeFieldAssignmentWindow(asOf) },
      },
    })
  }
  // The attach tab of an employee's section: everyone they do not have yet.
  if (notAgentId) {
    if (!isAgentInRouteScope(actor, notAgentId)) return forbidden()
    and.push({
      agentAssignments: {
        none: { agentId: notAgentId, ...activeFieldAssignmentWindow(asOf) },
      },
    })
  }
  if (assignmentState === "UNASSIGNED") {
    and.push({ agentAssignments: { none: activeFieldAssignmentWindow(asOf) } })
  } else if (assignmentState === "ASSIGNED") {
    and.push({ agentAssignments: { some: activeFieldAssignmentWindow(asOf) } })
  }
  if (search) {
    and.push({
      OR: [
        personNameContains(search),
        { externalCode: { contains: search, mode: "insensitive" } },
        { specialtyName: { contains: search, mode: "insensitive" } },
        { phone: { contains: search, mode: "insensitive" } },
        { mobilePhone: { contains: search, mode: "insensitive" } },
        { workPhone: { contains: search, mode: "insensitive" } },
        { whatsappPhone: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        {
          workplaces: {
            some: {
              deletedAt: null,
              endedOn: null,
              customer: {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { code: { contains: search, mode: "insensitive" } },
                  { address: { contains: search, mode: "insensitive" } },
                  { city: { contains: search, mode: "insensitive" } },
                  { district: { contains: search, mode: "insensitive" } },
                ],
              },
            },
          },
        },
      ],
    })
  }
  const workplaceCustomer: Prisma.MtmCustomerWhereInput = {
    ...(region ? { region } : {}),
    ...(administrativeDistrict ? { administrativeDistrict } : {}),
    ...(locality ? { locality } : {}),
    ...(cityDistrict ? { cityDistrict } : {}),
    ...(organizationKind ? { organizationKind } : {}),
    ...(objectType && ["PHARMACY", "CLINIC", "STORE", "OTHER"].includes(objectType)
      ? { objectType: objectType as "PHARMACY" | "CLINIC" | "STORE" | "OTHER" }
      : {}),
  }
  and.push(...contactFieldFilters({
    name: params.get("name"),
    address: params.get("address"),
    area: params.get("area"),
    workplace: params.get("workplace"),
    specialties,
    customerId,
    workplaceCustomer,
  }))

  // `type` is the client category: the three built-in types, or any category
  // the tenant configured in MTM settings.
  const categoryWhere = contactCategoryWhere(type)
  if (categoryWhere) and.push(categoryWhere)

  // The quick views (chips over the list): one at a time, on top of the fields.
  const visitMonth = mtmClientVisitMonth(asOf)
  const quickWhere: Record<MtmClientQuickFilter, Prisma.MtmContactWhereInput> = {
    NOT_VISITED: { visits: { none: mtmClientVisitInMonth(auth.orgId, visitMonth) } },
    NOT_PLANNED: { routePoints: { none: mtmClientPendingRoutePoint(auth.orgId, asOf) } },
    UNASSIGNED: { agentAssignments: { none: activeFieldAssignmentWindow(asOf) } },
    WAITING: { pendingRequestId: { not: null } },
  }
  const contactWhere = (extra: Prisma.MtmContactWhereInput[], withCategory = true): Prisma.MtmContactWhereInput => ({
    organizationId: auth.orgId,
    deletedAt: null,
    ...(status && ["ACTIVE", "INACTIVE", "PROSPECT", "DUPLICATE", "MERGED"].includes(status) ? { status: status as "ACTIVE" | "INACTIVE" | "PROSPECT" | "DUPLICATE" | "MERGED" } : {}),
    ...(profile ? { profile } : {}),
    ...(qualificationCategory ? { qualificationCategory } : {}),
    ...(withCategory && isMtmContactClass(category) ? { category } : {}),
    ...(and.length + extra.length > 0 ? { AND: [...and, ...extra] } : {}),
  })
  const quickExtra = quick ? [quickWhere[quick]] : []
  const where = contactWhere(quickExtra)

  // «Müştərilər» counts by specialty, agent and district, under the filters already chosen (owner 2026-12-28).
  if (params.get("breakdown") === "1") {
    const breakdown = await readContactBreakdown(prisma, auth.orgId, where, asOf)
    return NextResponse.json({ success: true, data: breakdown }, { headers: { "Cache-Control": "no-store" } })
  }

  // How many each chip holds — asked for by the Clients page only, so the
  // route builder and the other readers of this list do not pay for it.
  const quickCountsRead: Promise<MtmClientQuickCounts | null> = withCounts
    ? Promise.all([
        prisma.mtmContact.count({ where: contactWhere([]) }),
        prisma.mtmContact.count({ where: contactWhere([quickWhere.NOT_VISITED]) }),
        prisma.mtmContact.count({ where: contactWhere([quickWhere.NOT_PLANNED]) }),
        prisma.mtmContact.count({ where: contactWhere([quickWhere.UNASSIGNED]) }),
        prisma.mtmContact.count({ where: contactWhere([quickWhere.WAITING]) }),
        prisma.mtmContact.groupBy({ by: ["category"], where: contactWhere(quickExtra, false), _count: { _all: true } }),
      ]).then(([all, notVisited, notPlanned, unassigned, waiting, categories]) => ({
        all,
        NOT_VISITED: notVisited,
        NOT_PLANNED: notPlanned,
        UNASSIGNED: unassigned,
        WAITING: waiting,
        categories: mtmClientCategoryCounts(categories),
      }))
    : Promise.resolve(null)

  const [contacts, total, availableAgents, quickCounts] = await Promise.all([
    prisma.mtmContact.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [{ displayName: "asc" }, { id: "asc" }],
      include: {
        workplaces: {
          where: { deletedAt: null, endedOn: null },
          orderBy: [{ isPrimary: "desc" }, { startedOn: "desc" }],
          include: { customer: { select: {
            id: true,
            code: true,
            name: true,
            objectType: true,
            category: true,
            address: true,
            city: true,
            district: true,
            phone: true,
            latitude: true,
            longitude: true,
          } } },
        },
        agentAssignments: {
          where: activeFieldAssignmentWindow(asOf),
          // `status` is what the list reads to mark a responsible employee
          // inactive; without it every assigned client said «неактивен».
          include: { agent: { select: { id: true, name: true, role: true, status: true } } },
          orderBy: [{ role: "asc" }, { effectiveFrom: "desc" }],
        },
        dictionaryAssignments: {
          where: { kind: "CLIENT_TYPE", effectiveTo: null },
          orderBy: { effectiveFrom: "desc" },
          take: 1,
          select: { entryCode: true },
        },
        visits: {
          where: {
            organizationId: auth.orgId,
            deletedAt: null,
            status: "CHECKED_OUT",
          },
          orderBy: { checkInAt: "desc" },
          take: 1,
          select: {
            id: true,
            status: true,
            checkInAt: true,
            checkOutAt: true,
            outcome: true,
            // «Последний визит · кто»: the list names who was there.
            agent: { select: { id: true, name: true } },
          },
        },
        routePoints: {
          where: {
            deletedAt: null,
            status: "PENDING",
            route: {
              organizationId: auth.orgId,
              deletedAt: null,
              status: { in: ["PLANNED", "IN_PROGRESS"] },
              date: { gte: asOf },
            },
          },
          orderBy: [{ route: { date: "asc" } }, { orderIndex: "asc" }],
          take: 1,
          select: {
            id: true,
            routeId: true,
            plannedTime: true,
            orderIndex: true,
            route: {
              select: {
                date: true,
                status: true,
              },
            },
          },
        },
      },
    }),
    prisma.mtmContact.count({ where }),
    prisma.mtmAgent.findMany({
      where: {
        organizationId: auth.orgId,
        role: "AGENT",
        ...(actor.scopedAgentIds === null ? {} : { id: { in: [...actor.scopedAgentIds] } }),
      },
      select: { id: true, name: true, role: true, status: true },
      orderBy: [{ status: "asc" }, { name: "asc" }],
    }),
    quickCountsRead,
  ])


  const coverageAgentIds = [...new Set(contacts.flatMap((contact) => {
    if (contact.type !== "DOCTOR") return []
    const owner = contact.agentAssignments.find((assignment) => assignment.role === "PRIMARY")
    return owner ? [owner.agentId] : []
  }))]
  const governedCoverageByAgent = await readGovernedCoverageMany(prisma, {
    organizationId: auth.orgId,
    agentIds: coverageAgentIds,
    periodStart: coveragePeriod.start,
    periodEnd: coveragePeriod.end,
    periodStartKey: coveragePeriod.startKey,
    periodEndKey: coveragePeriod.endKey,
  })
  const snapshotIds = [...new Set([...governedCoverageByAgent.values()]
    .filter((coverage) => coverage.available && coverage.snapshot)
    .map((coverage) => coverage.snapshot!.id))]
  const coverageRows = snapshotIds.length > 0 && contacts.length > 0
    ? await prisma.mtmCoverageSnapshotRow.findMany({
        where: {
          organizationId: auth.orgId,
          snapshotId: { in: snapshotIds },
          subjectType: "DOCTOR",
          subjectId: { in: contacts.map((contact) => contact.id) },
        },
        select: {
          snapshotId: true,
          subjectId: true,
          groupKey: true,
          groupLabel: true,
          requiredCoverage: true,
          actualMoi: true,
          target: true,
          actualCoverage: true,
          uncoveredMoi: true,
          explanation: true,
        },
      })
    : []
  const coverageRowBySnapshotAndContact = new Map(
    coverageRows.map((row) => [`${row.snapshotId}:${row.subjectId}`, row] as const),
  )
  const contactsWithCoverage = contacts.map((contact) => {
    const period = { key: coveragePeriod.key, start: coveragePeriod.startKey, end: coveragePeriod.endKey }
    if (contact.type !== "DOCTOR") {
      return { ...contact, coverage: { available: false, state: "NOT_APPLICABLE", period } }
    }
    const owner = contact.agentAssignments.find((assignment) => assignment.role === "PRIMARY")
    if (!owner) return { ...contact, coverage: { available: false, state: "NO_OWNER", period } }
    const governed = governedCoverageByAgent.get(owner.agentId)
    if (!governed || !governed.available || !governed.snapshot || !governed.policy) {
      return {
        ...contact,
        coverage: {
          available: false,
          state: governed?.state ?? "NO_COVERAGE_SNAPSHOT",
          period,
          policy: governed?.policy ? {
            version: governed.policy.version,
            approvalReference: governed.policy.approvalReference,
          } : null,
        },
      }
    }
    const row = coverageRowBySnapshotAndContact.get(`${governed.snapshot.id}:${contact.id}`)
    if (!row) {
      return {
        ...contact,
        coverage: {
          available: false,
          state: "NOT_IN_SNAPSHOT",
          period,
          policy: { version: governed.policy.version, approvalReference: governed.policy.approvalReference },
          snapshot: { id: governed.snapshot.id, frozenAt: governed.snapshot.frozenAt },
        },
      }
    }
    const explanation = CoverageSnapshotExplanationSchema.safeParse(row.explanation)
    const uncoveredMoi = row.uncoveredMoi.toString()
    const state = explanation.success
      ? contactCoverageState(uncoveredMoi)
      : "COVERAGE_ROW_EXPLANATION_INVALID"
    if (state === "COVERAGE_ROW_INVALID" || state === "COVERAGE_ROW_EXPLANATION_INVALID") {
      return { ...contact, coverage: { available: false, state, period } }
    }
    return {
      ...contact,
      coverage: {
        available: true,
        state,
        period,
        groupKey: row.groupKey,
        groupLabel: row.groupLabel,
        requiredCoverage: row.requiredCoverage.toString(),
        actualMoi: row.actualMoi.toString(),
        target: row.target.toString(),
        actualCoverage: row.actualCoverage.toString(),
        uncoveredMoi,
        explanation: explanation.data,
        policy: { version: governed.policy.version, approvalReference: governed.policy.approvalReference },
        snapshot: { id: governed.snapshot.id, frozenAt: governed.snapshot.frozenAt },
      },
    }
  })

  return NextResponse.json({
    success: true,
    data: {
      contacts: contactsWithCoverage.map(({ dictionaryAssignments, ...contact }) => ({
        ...contact,
        // The assigned category; null means "shown under its built-in type".
        categoryCode: dictionaryAssignments[0]?.entryCode ?? null,
      })),
      total,
      page,
      limit,
      asOf: asOf.toISOString().slice(0, 10),
      timezone,
      coveragePeriod: {
        key: coveragePeriod.key,
        start: coveragePeriod.startKey,
        end: coveragePeriod.endKey,
      },
      quick: { filter: quick, month: visitMonth.key, counts: quickCounts },
      transferSyncScopeKey: contactTransferSyncScopeKey({
        organizationId: auth.orgId,
        userId: auth.userId,
        agentId: actor.agentId,
      }),
      availableAgents,
      capabilities: {
        canManage: canManageFieldMasterData(actor),
        canRequestChanges: actor.role === "AGENT" && actor.agentId !== null
          && agentPermissionEnabled(settings, "contactChangeRequest"),
        canTransfer: canManageFieldMasterData(actor),
        actorAgentId: actor.agentId,
        actorRole: actor.role,
      },
    },
  })
})

export const POST = withRouteFieldRlsAuth("write", async (req, auth) => {
  const actor = await resolveMtmRouteActor(prisma, {
    organizationId: auth.orgId,
    userId: auth.userId,
    webRole: auth.role,
    agentId: auth.agentId,
  })
  if (!actor || !canManageFieldMasterData(actor)) {
    return forbidden("MTM_CONTACT_APPROVAL_REQUIRED")
  }

  const parsed = parseBody(ContactCreateSchema, await req.json().catch(() => null))
  if (!parsed.ok) return parsed.response
  const body = parsed.data
  const settings = await getMtmSettings(auth.orgId)
  const timezone = isValidTimezone(settings.timezone) ? settings.timezone : "UTC"
  const asOf = utcDate(currentDateKey(new Date(), timezone))

  const missingRequiredFields = missingMtmContactRequiredFields(body, settings.contactRequiredFields, settings.contactHiddenFields)
  if (missingRequiredFields.length > 0) {
    return NextResponse.json({
      error: "Required contact fields are missing",
      code: "MTM_CONTACT_REQUIRED_FIELDS",
      data: { fields: missingRequiredFields },
    }, { status: 422 })
  }

  if (body.duplicateOfContactId) {
    const target = await prisma.mtmContact.findFirst({
      where: {
        id: body.duplicateOfContactId,
        organizationId: auth.orgId,
        deletedAt: null,
        ...(actor.role === "ADMIN" ? {} : { AND: [contactScopeForActor(actor, asOf)] }),
      },
      select: { id: true },
    })
    if (!target) return NextResponse.json({ error: "Duplicate target not found", code: "MTM_CONTACT_DUPLICATE_TARGET_INVALID" }, { status: 400 })
  }

  if (body.primaryWorkplace) {
    const workplace = await prisma.mtmCustomer.findFirst({
      where: {
        id: body.primaryWorkplace.customerId,
        organizationId: auth.orgId,
        deletedAt: null,
        status: { not: "INACTIVE" },
      },
      select: { id: true },
    })
    if (!workplace) {
      return NextResponse.json({
        error: "Primary workplace not found",
        code: "MTM_CONTACT_WORKPLACE_INVALID",
      }, { status: 400 })
    }
  }

  try {
    if (body.clientType) {
      await validateContactDictionaryAssignmentSet(prisma, auth.orgId, {
        expectedStateHash: "0".repeat(64),
        reason: "Contact creation",
        clientType: body.clientType,
        psychotype: null,
        productCategories: null,
        brandCategories: null,
      })
    }
    const contact = await prisma.mtmContact.create({
      data: {
        organizationId: auth.orgId,
        externalCode: body.externalCode ?? null,
        firstName: body.firstName,
        lastName: body.lastName,
        middleName: body.middleName ?? null,
        displayName: contactDisplayName(body),
        type: body.type ?? "DOCTOR",
        specialtyCode: body.specialtyCode ?? null,
        specialtyName: body.specialtyName ?? null,
        qualificationCategory: body.qualificationCategory ?? null,
        profile: body.profile ?? null,
        category: body.category ?? "B",
        status: body.status ?? "ACTIVE",
        birthDate: body.birthDate ? utcDate(body.birthDate) : null,
        gender: body.gender ?? null,
        email: body.email ?? null,
        phone: body.phone ?? null,
        messengerPhone: body.messengerPhone ?? null,
        workPhone: body.workPhone ?? null,
        homePhone: body.homePhone ?? null,
        mobilePhone: body.mobilePhone ?? null,
        viberPhone: body.viberPhone ?? null,
        whatsappPhone: body.whatsappPhone ?? null,
        telegramPhone: body.telegramPhone ?? null,
        postalCode: body.postalCode ?? null,
        addressRegion: body.addressRegion ?? null,
        addressLocality: body.addressLocality ?? null,
        addressDistrict: body.addressDistrict ?? null,
        addressStreet: body.addressStreet ?? null,
        productCategory: body.productCategory ?? null,
        categoryData: (body.clientType?.values ?? {}) as Prisma.InputJsonValue,
        verificationStatus: body.verificationStatus ?? "UNVERIFIED",
        consentStatus: body.consentStatus ?? "UNKNOWN",
        contactPreference: body.contactPreference ?? null,
        source: body.source ?? "ADMIN",
        verifiedAt: body.verificationStatus === "VERIFIED" ? new Date() : null,
        verifiedBy: body.verificationStatus === "VERIFIED" ? auth.userId || null : null,
        duplicateOfContactId: body.duplicateOfContactId ?? null,
        notes: body.notes ?? null,
        ...(body.primaryWorkplace ? {
          workplaces: {
            create: {
              organizationId: auth.orgId,
              customerId: body.primaryWorkplace.customerId,
              jobTitle: body.primaryWorkplace.jobTitle ?? null,
              department: body.primaryWorkplace.department ?? null,
              room: body.primaryWorkplace.room ?? null,
              phone: body.primaryWorkplace.phone ?? null,
              isPrimary: true,
              source: "ADMIN",
              createdBy: auth.userId || null,
              updatedBy: auth.userId || null,
            },
          },
        } : {}),
        ...(body.clientType ? {
          dictionaryAssignments: {
            create: {
              organizationId: auth.orgId,
              dictionaryId: body.clientType.dictionaryId,
              kind: "CLIENT_TYPE",
              entryCode: body.clientType.code,
              source: "CONTACT_CREATE",
              createdByUserId: auth.userId || null,
              approvedByUserId: auth.userId || null,
            },
          },
        } : {}),
      },
    })

    await writeMtmAudit({
      organizationId: auth.orgId,
      agentId: actor.agentId,
      action: "CONTACT_CREATE",
      entity: "contact",
      entityId: contact.id,
      metadataKind: "contact_create",
      newData: contact,
      req,
    }).catch((error) => console.warn("[MTM/contacts POST] audit failed", error))

    return NextResponse.json({ success: true, data: contact }, { status: 201 })
  } catch (error) {
    if (error instanceof ContactDictionaryAssignmentConflict) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status })
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json({ error: "A contact with this external code already exists", code: "MTM_CONTACT_DUPLICATE" }, { status: 409 })
    }
    console.error("[MTM/contacts POST]", error)
    return NextResponse.json({ error: "Failed to create contact" }, { status: 500 })
  }
})
