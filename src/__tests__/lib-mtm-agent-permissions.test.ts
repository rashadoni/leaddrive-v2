import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  AGENT_PERMISSION_ADMIN_ONLY_KEYS,
  AGENT_PERMISSION_GROUPS,
  AGENT_PERMISSION_ROWS,
  AGENT_PERMISSION_SETTING_KEYS,
  AGENT_SWITCH_ROWS,
  agentCardFlagCount,
  agentPermissionDeniedBody,
  agentPermissionEnabled,
  agentPermissionStates,
  type AgentPermissionId,
} from "@/lib/mtm/agent-permissions"
import { MTM_SETTING_DEFAULTS } from "@/lib/mtm-settings"
import { mayUseAttendanceSelf } from "@/lib/mtm/attendance-employee-contract"
import { canManageFieldMasterData } from "@/lib/mtm/field-scope"
import { mobileCapabilities } from "@/lib/mtm/mobile-capabilities"
import {
  canCreateMtmRouteFor,
  canEditMtmRoute,
  canReviewMtmRouteRequest,
  canViewMtmRoute,
  type MtmRouteActor,
} from "@/lib/mtm/route-permissions"
import { canMutateMtmVisit } from "@/lib/mtm/visit-scope"

/**
 * The matrix "what an agent may do" is only worth having while it is true.
 * /settings/roles shows a matrix no permission check reads; this one must not
 * become its twin. So: a switch row is a real tenant setting, and every row a
 * tenant cannot switch is pinned below to the rule the server applies.
 */
const source = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8")

const agent: MtmRouteActor = {
  agentId: "agent-1",
  role: "AGENT",
  canPlanOwnRoutes: true,
  canSelfPublishRoutes: false,
  scopedAgentIds: ["agent-1"],
}

describe("agent permission registry", () => {
  it("names every function once and uses every group", () => {
    const ids = AGENT_PERMISSION_ROWS.map((row) => row.id)
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([])
    expect([...new Set(AGENT_PERMISSION_ROWS.map((row) => row.group))]).toEqual([...AGENT_PERMISSION_GROUPS])
  })

  it("backs every switch with a boolean MTM setting, and lists no setting without a switch", () => {
    const defaults = MTM_SETTING_DEFAULTS as Record<string, unknown>
    expect(AGENT_SWITCH_ROWS.filter((row) => typeof defaults[row.setting] !== "boolean").map((row) => row.id)).toEqual([])
    expect([...new Set(AGENT_SWITCH_ROWS.map((row) => row.setting))].sort())
      .toEqual([...AGENT_PERMISSION_SETTING_KEYS].sort())
    expect(AGENT_PERMISSION_ADMIN_ONLY_KEYS.filter((key) => !AGENT_PERMISSION_SETTING_KEYS.includes(key))).toEqual([])
  })

  it("changes nothing for an organization that never opened the matrix", () => {
    expect(agentPermissionStates(MTM_SETTING_DEFAULTS)).toEqual({
      teamSchedule: false,
      // The zone stays a hard rule until the organization lifts it.
      checkInOutsideZone: false,
      contactCreateRequest: true,
      contactChangeRequest: true,
      customerCreateRequest: true,
      // «Клиент здесь» (2026-10-12): new, and on — it changes nothing until a manager accepts.
      customerLocationRequest: true,
      taskSelfCreate: true,
      taskSelfRecurring: true,
    })
  })

  it("reads a switch from its setting and fails closed on a missing or odd value", () => {
    expect(agentPermissionEnabled({ agentContactCreateRequests: true }, "contactCreateRequest")).toBe(true)
    expect(agentPermissionEnabled({ agentContactCreateRequests: false }, "contactCreateRequest")).toBe(false)
    expect(agentPermissionEnabled({}, "contactCreateRequest")).toBe(false)
    expect(agentPermissionEnabled({ agentContactCreateRequests: "true" as never }, "contactCreateRequest")).toBe(false)
  })

  it("keeps a dependent switch off while the one it needs is off", () => {
    expect(agentPermissionEnabled({ taskSelfCreate: true, taskSelfRecurring: true }, "taskSelfRecurring")).toBe(true)
    expect(agentPermissionEnabled({ taskSelfCreate: false, taskSelfRecurring: true }, "taskSelfRecurring")).toBe(false)
    expect(agentPermissionEnabled({ taskSelfCreate: true, taskSelfRecurring: false }, "taskSelfRecurring")).toBe(false)
  })

  it("names the function in the refusal", () => {
    expect(agentPermissionDeniedBody("customerCreateRequest")).toMatchObject({
      code: "MTM_AGENT_PERMISSION_DISABLED",
      permission: "customerCreateRequest",
    })
  })

  it("counts per-agent grants over active agent cards only", () => {
    const cards = [
      { role: "AGENT", status: "ACTIVE", canPlanOwnRoutes: true, canSelfPublishRoutes: true },
      { role: "AGENT", status: "ACTIVE", canPlanOwnRoutes: null, canSelfPublishRoutes: null },
      { role: "AGENT", status: "ACTIVE", canPlanOwnRoutes: false, canSelfPublishRoutes: false },
      { role: "AGENT", status: "INACTIVE", canPlanOwnRoutes: true, canSelfPublishRoutes: true },
      { role: "MANAGER", status: "ACTIVE", canPlanOwnRoutes: true, canSelfPublishRoutes: true },
    ]
    // Planning is on unless taken away; self-publishing is off unless given.
    expect(agentCardFlagCount(cards, "canPlanOwnRoutes")).toEqual({ granted: 2, total: 3 })
    expect(agentCardFlagCount(cards, "canSelfPublishRoutes")).toEqual({ granted: 1, total: 3 })
    // So are planograms (everyone who had them keeps them) and orders (nobody has them yet).
    expect(agentCardFlagCount([...cards, { role: "AGENT", status: "ACTIVE", canUsePlanograms: false, canTakeOrders: true }], "canUsePlanograms")).toEqual({ granted: 3, total: 4 })
    expect(agentCardFlagCount([...cards, { role: "AGENT", status: "ACTIVE", canUsePlanograms: false, canTakeOrders: true }], "canTakeOrders")).toEqual({ granted: 1, total: 4 })
  })

  it("has a title and an explanation for every row in the interface", () => {
    const texts = (JSON.parse(source("messages/en.json")) as { mtmAccess: Record<string, string> }).mtmAccess
    const missing = AGENT_PERMISSION_ROWS.flatMap((row) => (
      [`perm_${row.id}`, `perm_${row.id}_hint`].filter((key) => !texts[key])
    ))
    expect(missing).toEqual([])
    expect(AGENT_PERMISSION_GROUPS.filter((group) => !texts[`permGroup_${group}`])).toEqual([])
  })
})

/**
 * Rows a tenant cannot switch. Each names the rule that makes it true: a
 * permission function called as an agent, or the guard in the route itself.
 * A row without an entry fails the last test, so nobody can add a statement to
 * the matrix that nothing enforces.
 */
type Fact = { check?: () => boolean; file?: string; contains?: string }

/** What every HR attendance row stands on: no own attendance for the role
 * AGENT, in the contract and in the one guard of every own door, and no
 * attendance marks on its phone. */
const HR_ACCOUNTING_EXCLUDES_AGENT: Fact[] = [
  { check: () => !mayUseAttendanceSelf("AGENT", true, true) && mayUseAttendanceSelf("EMPLOYEE", true, true) },
  {
    file: "src/lib/mtm/attendance-self-access.ts",
    contains: 'if (self.role === "AGENT") throw new AttendanceRequestError("MTM_ATTENDANCE_SELF_REQUIRED", 403)',
  },
  { file: "src/lib/mtm/attendance-self-access.ts", contains: 'return agent?.attendanceExcluded === true || agent?.role === "AGENT"' },
  { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: 'const attendanceMarks = attendanceSelf && auth.role !== "AGENT"' },
]

const FACTS: Partial<Record<AgentPermissionId, Fact[]>> = {
  workdayOwn: [{
    // The phone moves only the day of whoever is signed in on it, and only for a role that may.
    file: "src/app/api/v1/mtm/mobile/sync/push/route.ts",
    contains: 'if (!attendanceWorkdayOperation && !hasMobilePermission(auth.role, "WORKTIME_SELF_MUTATE")) {',
  }],
  workdayReturn: [
    // Whoever may move a workday in the app may return to it, and to their own day only.
    { check: () => mobileCapabilities("AGENT").includes("FIELD_EXECUTE") },
    {
      file: "src/app/api/v2/mtm/mobile/route-field/workday-return/route.ts",
      // An office employee's own day is Personnel (2026-10-14), not Route & Field.
      contains: 'if (!auth.agentId || (attendanceOnly && auth.tenantCapabilities?.personnel!==true)) {',
    },
    {
      file: "src/app/api/v2/mtm/mobile/route-field/workday-return/route.ts",
      contains: 'await requireAttendanceSelf(prisma,{organizationId:auth.orgId,agentId:auth.agentId,role:auth.role})',
    },
    {
      file: "src/lib/mtm/workday-return.ts",
      contains: 'await requireAttendanceSelf(tx,self)',
    },
    {
      file: "src/lib/mtm/workday-return.ts",
      contains: "where: { id: workdayId, organizationId, agentId },",
    },
  ],
  locationShare: [{ check: () => mobileCapabilities("AGENT").includes("FIELD_TRACK") }],
  locationHistoryOwn: [{
    file: "src/app/api/v1/mtm/mobile/location/route.ts",
    contains: 'const forbidden = requireMobileCapability(auth, "FIELD_TRACK")',
  }],
  locationTeam: [
    { check: () => !mobileCapabilities("AGENT").includes("TEAM_READ") },
    { file: "src/app/api/v1/mtm/locations/route.ts", contains: 'if (!actor || actor.role === "AGENT") {' },
  ],
  // HR attendance is for the employees HR keeps; a field agent is outside HR
  // accounting (owner, 2026-10-14 for the day; 2026-10-20: «у полевого агента
  // всё кадровое убрать совсем»), whatever the Attendance switch says. Each row
  // names the door that refuses the agent, the check its own day skips, and the
  // bootstrap key that tells the phone no — the office shell reads the same key.
  attendanceWorkday: [
    ...HR_ACCOUNTING_EXCLUDES_AGENT,
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "attendanceWorkday: attendanceMarks," },
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "...(attendanceMarks ? { attendanceMarkVersion: 1 } : {})," },
    // An agent's "Start day" is the field session: sync never runs its day as an attendance mark.
    { file: "src/app/api/v1/mtm/mobile/sync/push/route.ts", contains: 'if (auth.role !== "AGENT" && hasSyncCapability(auth, "personnel")' },
    { file: "src/app/api/v1/mtm/mobile/sync/push/route.ts", contains: 'const excludedFieldWorkday = auth.role === "AGENT"' },
  ],
  attendanceLocation: [
    ...HR_ACCOUNTING_EXCLUDES_AGENT,
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "attendanceLocation: attendanceMarks," },
    { file: "src/lib/mtm/attendance-location-store.ts", contains: "await lockAttendanceRequests(tx,self)\n    await requireAttendanceSelf(tx,self)" },
    { file: "src/lib/mtm/attendance-location-store.ts", contains: "if (!await readAttendanceFeature(tx,self.organizationId) || await isAttendanceMarkExempt(tx,self)) return null" },
  ],
  attendanceBranchQr: [
    ...HR_ACCOUNTING_EXCLUDES_AGENT,
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "? { attendanceBranchQr: attendanceMarks } : {}" },
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "...(attendanceMarks && settings.attendanceBranchQrEnabled === true ? { attendanceBranchQrVersion: 1 } : {})," },
    { file: "src/lib/mtm/attendance-qr-store.ts", contains: "if (!await readAttendanceFeature(tx, scope.organizationId) || await isAttendanceMarkExempt(tx, scope)) return" },
  ],
  attendanceInstallation: [
    ...HR_ACCOUNTING_EXCLUDES_AGENT,
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "attendanceInstallation: attendanceMarks," },
    { file: "src/lib/mtm/attendance-installation-store.ts", contains: "await lockAttendanceRequests(tx, self)\n  await requireAttendanceSelf(tx, self)" },
    // Nor does the agent's phone need the approval to start its field day.
    { file: "src/lib/mtm/attendance-installation-policy.ts", contains: "if (!await readAttendanceFeature(tx, scope.organizationId) || await isAttendanceMarkExempt(tx, scope)) return" },
  ],
  // Leave, absence and time correction. One guard in front of every own
  // request, its documents and the list; the phone is not told it may.
  attendanceRequests: [
    ...HR_ACCOUNTING_EXCLUDES_AGENT,
    { file: "src/lib/mtm/attendance-request-store.ts", contains: "const timezone = await requireAttendanceSelf(db, self)" },
    { file: "src/app/api/v2/mtm/mobile/route-field/attendance/requests/route.ts", contains: "await requireAttendanceSelf(prisma, self)" },
    { file: "src/app/api/v2/mtm/mobile/route-field/attendance/attachments/route.ts", contains: "await requireAttendanceSelf(prisma, self)" },
    { file: "src/app/api/v1/mtm/mobile/bootstrap/route.ts", contains: "attendanceRequests: attendanceSelf," },
  ],
  routeViewOwn: [{
    check: () => canViewMtmRoute(agent, { primaryAgentId: "agent-1" })
      && !canViewMtmRoute(agent, { primaryAgentId: "agent-2" }),
  }],
  routeChangeRequest: [{
    // Asking a manager to add or drop a stop of a published route: any card
    // may ask about a route it sees; nothing here is switchable.
    file: "src/app/api/v1/mtm/routes/[id]/change-requests/route.ts",
    contains: 'if (!actor?.agentId && actor?.role !== "ADMIN") return forbidden()',
  }],
  routeManageOthers: [{
    check: () => !canCreateMtmRouteFor(agent, "agent-2")
      && !canEditMtmRoute(agent, { primaryAgentId: "agent-2", status: "DRAFT" })
      && !canEditMtmRoute(agent, { primaryAgentId: "agent-1", status: "PLANNED" }),
  }],
  visitExecute: [{ check: () => mobileCapabilities("AGENT").includes("FIELD_EXECUTE") && canMutateMtmVisit(agent, "agent-1") }],
  visitPhotos: [{ check: () => canMutateMtmVisit(agent, "agent-1") && !canMutateMtmVisit(agent, "agent-2") }],
  merchCheck: [{
    file: "src/app/api/v1/mtm/mobile/merch/reports/route.ts",
    contains: 'requireMobileCapability(auth, "FIELD_EXECUTE")',
  }],
  presentations: [{
    file: "src/app/api/v1/mtm/mobile/presentation-sessions/route.ts",
    contains: 'requireMobileCapability(auth, "FIELD_EXECUTE")',
  }],
  brandPotential: [{
    file: "src/app/api/v1/mtm/contacts/[id]/brand-potentials/route.ts",
    contains: 'canRecord: actor.agentId !== null || actor.role === "ADMIN",',
  }],
  doctorAssessment: [
    { check: () => !canManageFieldMasterData(agent) },
    { file: "src/app/api/v1/mtm/contacts/[id]/assessments/route.ts", contains: "MTM_DOCTOR_ASSESSMENT_READ_ONLY" },
  ],
  photoReview: [{ file: "src/app/api/v1/mtm/photos/[id]/route.ts", contains: "MTM_PHOTO_REVIEW_FORBIDDEN" }],
  clientsViewOwn: [{
    file: "src/lib/mtm/field-scope.ts",
    contains: 'if (actor.role === "AGENT") return actor.agentId ? [actor.agentId] : []',
  }],
  clientsViewOthers: [{
    file: "src/lib/mtm/field-scope.ts",
    contains: 'if (actor.role === "AGENT") return actor.agentId ? [actor.agentId] : []',
  }],
  masterDataEdit: [
    { check: () => !canManageFieldMasterData(agent) },
    { file: "src/app/api/v1/mtm/contacts/[id]/route.ts", contains: "canManageFieldMasterData(actor)" },
    { file: "src/app/api/v1/mtm/customers/[id]/route.ts", contains: "canManageFieldMasterData(actor)" },
  ],
  clientTransfer: [
    { check: () => !canManageFieldMasterData(agent) },
    { file: "src/app/api/v1/mtm/contact-transfers/route.ts", contains: "if (!actor || !canManageFieldMasterData(actor)) {" },
  ],
  customerHoursRequest: [
    // Only the agent himself proposes, about his own place; a manager decides.
    { file: "src/app/api/v2/mtm/mobile/route-field/organizations/[id]/hours-request/route.ts", contains: 'if (!actor || actor.role !== "AGENT" || !actor.agentId || actor.agentId !== auth.agentId) return null' },
    { file: "src/app/api/v2/mtm/mobile/route-field/organizations/[id]/hours-request/route.ts", contains: "AND: [customerScopeForActor(actor, asOf)]" },
    { file: "src/app/api/v1/mtm/customer-hours-requests/[id]/decision/route.ts", contains: "canReviewMtmRouteRequest(actor, request.requestedByAgentId)" },
  ],
  taskExecute: [{
    file: "src/app/api/v1/mtm/mobile/tasks/[id]/progress/route.ts",
    contains: 'requireMobileCapability(auth, "FIELD_EXECUTE")',
  }],
  taskManageOthers: [
    { check: () => !mobileCapabilities("AGENT").includes("TEAM_DECIDE") },
    { file: "src/app/api/v1/mtm/mobile/tasks/bulk-reassign/route.ts", contains: 'requireMobileCapability(auth, "TEAM_DECIDE")' },
  ],
  kpiOwn: [{ file: "src/app/api/v1/mtm/mobile/kpi/route.ts", contains: "agentId: auth.agentId" }],
  kpiTeam: [{ file: "src/app/api/v1/mtm/kpi/route.ts", contains: 'if (!actor || actor.role === "AGENT") {' }],
  messagesRead: [{ file: "src/app/api/v1/mtm/mobile/messages/route.ts", contains: "withMobileRls(" }],
  messagesWrite: [
    {
      file: "src/app/api/v1/mtm/operations/messages/route.ts",
      contains: 'if (!actor || actor.role === "AGENT") return forbidden()',
    },
    // The manager's phone writes to the team since 2026-10-17; an agent's does not.
    { check: () => !mobileCapabilities("AGENT").includes("TEAM_READ") },
    { file: "src/app/api/v1/mtm/mobile/manager/messages/route.ts", contains: 'requireMobileCapability(auth, "TEAM_READ")' },
  ],
  requestsDecide: [
    { check: () => !canReviewMtmRouteRequest(agent, "agent-2") && !canManageFieldMasterData(agent) },
    { file: "src/app/api/v1/mtm/contact-create-requests/[id]/decision/route.ts", contains: "canManageFieldMasterData(actor)" },
    { file: "src/app/api/v1/mtm/contact-change-requests/[id]/decision/route.ts", contains: "canManageFieldMasterData(actor)" },
  ],
}

describe("fixed rows of the matrix state what the server does", () => {
  const fixed = AGENT_PERMISSION_ROWS.filter((row) => row.kind === "always" || row.kind === "never")

  it.each(fixed.map((row) => [row.id, row.kind] as const))("%s (%s) is backed by a rule", (id) => {
    const facts = FACTS[id] ?? []
    expect(facts.length).toBeGreaterThan(0)
    const broken = facts.filter((fact) => (
      (fact.check ? !fact.check() : false)
      || (fact.file && fact.contains ? !source(fact.file).includes(fact.contains) : false)
    ))
    expect(broken).toEqual([])
  })

  it("pins nothing that is not a fixed row", () => {
    const fixedIds = new Set<string>(fixed.map((row) => row.id))
    expect(Object.keys(FACTS).filter((id) => !fixedIds.has(id))).toEqual([])
  })
})

describe("switch rows are enforced where the agent asks", () => {
  it.each([
    ["contactCreateRequest", "src/app/api/v2/mtm/mobile/route-field/contact-create-requests/route.ts"],
    ["contactChangeRequest", "src/app/api/v1/mtm/contacts/[id]/change-requests/route.ts"],
    // The same request from the field app: its own door, the same switch.
    ["contactChangeRequest", "src/app/api/v2/mtm/mobile/route-field/contacts/[id]/change-requests/route.ts"],
    ["customerCreateRequest", "src/app/api/v1/mtm/customer-create-requests/route.ts"],
    ["customerLocationRequest", "src/app/api/v2/mtm/mobile/route-field/organizations/[id]/location-request/route.ts"],
  ])("%s is refused by its endpoint", (id, file) => {
    expect(source(file)).toContain(`agentPermissionDeniedBody("${id}")`)
  })

  it.each([
    ["teamSchedule", "src/app/api/v1/mtm/mobile/team-schedule/route.ts", "settings.teamScheduleVisibilityEnabled"],
    ["taskSelfCreate", "src/app/api/v1/mtm/tasks/route.ts", 'actor.role === "AGENT" && !settings.taskSelfCreate'],
    ["taskSelfRecurring", "src/app/api/v1/mtm/tasks/route.ts", "!settings.taskSelfRecurring"],
  ])("%s keeps the check it had before the matrix", (_id, file, guard) => {
    expect(source(file)).toContain(guard)
  })

  // Owner, 2026-10-07: «нужна возможность отключения из настроек — если агент
  // не на месте, но мог делать чек-ин, и потом проверить». This switch lifts a
  // refusal instead of adding one, so its three readers are the three writers
  // of a check-in: the direct POST, the native engine and the PWA outbox.
  it.each([
    ["src/app/api/v1/mtm/visits/route.ts", 'const outsideAllowed = !force && agentPermissionEnabled(orgSettings, "checkInOutsideZone")', "if (!force && !outsideAllowed) {"],
    ["src/app/api/v1/mtm/mobile/sync/push/route.ts", "const outsideAllowed = !forceAuthorized && await outsideZoneCheckInEnabled(tx)", "} else if (outsideAllowed) {"],
    ["src/app/api/v1/mtm/sync/push/route.ts", "const outsideAllowed = await outsideZoneCheckInEnabled(tx)", "if (!outsideAllowed) {"],
  ])("checkInOutsideZone is read by the check-in writer %s, which refuses without it", (file, read, refusal) => {
    expect(source(file)).toContain(read)
    expect(source(file)).toContain(refusal)
  })

  it("reads checkInOutsideZone for the two sync writers through the matrix, off unless stored as true", () => {
    const reader = source("src/lib/mtm/check-in-geofence.ts")
    expect(reader).toContain('where: { organizationId, key: "agentCheckInOutsideZone" }')
    expect(reader).toContain('{ agentCheckInOutsideZone: coerceMtmBooleanSetting(row?.value, false) },\n      "checkInOutsideZone",')
  })

  it("covers every switch row", () => {
    expect(AGENT_SWITCH_ROWS.map((row) => row.id).sort()).toEqual([
      "checkInOutsideZone",
      "contactChangeRequest", "contactCreateRequest", "customerCreateRequest", "customerLocationRequest",
      "taskSelfCreate", "taskSelfRecurring", "teamSchedule",
    ])
  })

  // The Attendance switch once stood in five rows here, and let agents file
  // leave too (2026-10-14, option «а»). A field agent is outside HR accounting
  // (2026-10-14 for the day, 2026-10-20 for the rest) and the server refuses
  // it whatever the switch says, so a switch in these rows would be decorative.
  it("gives a field agent no HR attendance, and offers no switch that would change nothing", () => {
    const attendanceRows = ["attendanceWorkday", "attendanceLocation", "attendanceBranchQr", "attendanceInstallation", "attendanceRequests"]
    expect(AGENT_PERMISSION_ROWS.filter((row) => attendanceRows.includes(row.id)).map((row) => [row.id, row.kind]))
      .toEqual(attendanceRows.map((id) => [id, "never"]))
    expect(Object.keys(agentPermissionStates({ attendanceEnabled: true, attendanceBranchQrEnabled: true } as never)).filter((id) => id.startsWith("attendance"))).toEqual([])
    expect(AGENT_PERMISSION_SETTING_KEYS as readonly string[]).not.toContain("attendanceEnabled")
    expect(AGENT_PERMISSION_SETTING_KEYS as readonly string[]).not.toContain("attendanceBranchQrEnabled")
    expect(source("src/lib/mtm/attendance-self-access.ts")).not.toContain("agentPermissionEnabled")
  })

  // The switches themselves are not deleted: they turn Attendance and the
  // branch QR on for office employees, from Personnel and the QR screen.
  it("keeps the Attendance switches as stored settings of their own screens", () => {
    expect(MTM_SETTING_DEFAULTS).toMatchObject({ attendanceEnabled: false, attendanceBranchQrEnabled: false })
    expect(source("src/components/mtm/attendance-feature-switch.tsx")).toContain("JSON.stringify({ attendanceEnabled: next })")
    expect(source("src/components/mtm/attendance-qr-display.tsx")).toContain("JSON.stringify({ attendanceBranchQrEnabled: !directory.enabled })")
  })

  // Publishing one's own routes is not a switch: one tick on the agent's card
  // decides it, and no organization setting stands above the tick (owner,
  // 2026-10-06: «что за включение компании, зачем усложняешь»).
  it("decides self-publishing on the agent's card alone, with no organization setting behind it", () => {
    const row = AGENT_PERMISSION_ROWS.find((candidate) => candidate.id === "routeSelfPublish")
    expect(row).toEqual({ id: "routeSelfPublish", group: "routes", kind: "perAgent", cardFlag: "canSelfPublishRoutes" })
    expect(Object.keys(MTM_SETTING_DEFAULTS)).not.toContain("routeSelfPublish")
    const readers = [
      "src/app/api/v1/mtm/routes/[id]/publish/route.ts",
      "src/app/api/v1/mtm/routes/route.ts",
      "src/app/api/v1/mtm/mobile/bootstrap/route.ts",
      "src/app/api/v1/mtm/mobile/week/route.ts",
      "src/lib/mtm/mobile-route-command.ts",
      "src/app/(dashboard)/mtm/settings/page.tsx",
    ]
    expect(readers.filter((file) => source(file).includes("routeSelfPublish"))).toEqual([])
  })
})
