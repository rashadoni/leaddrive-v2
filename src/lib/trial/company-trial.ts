import { prisma } from "@/lib/prisma"
import { buildXlsxWorkbook, type SheetSpec } from "@/lib/export/tabular"
import { runWithRlsBypass } from "@/lib/rls-context"
import { COMPANY_EMAIL } from "@/lib/constants"
import { loginCodeSenderOrganizationId, loginCodeSenderPhoneNumberId } from "@/lib/mtm/whatsapp-login-code"
import { NO_CRM_PASSWORD } from "@/lib/identity/no-crm-password"
import { TRIAL_GRACE_DAYS, readTrialState, trialDay, trialDaysLeft, trialEnded, trialKeptUntil } from "./trial"
import { changeTrial } from "./trial-store"
import { tellOwnerOfPlanAsk } from "./owner-notice"

/**
 * A trial company's own side of its trial: what the header chip and the «choose a plan» page read,
 * the request for a plan, and taking the data out. Every function runs inside the company's tenant
 * scope (the routes under /api/v1/trial are `withRls`); they stay open after the trial ends —
 * the proxy lets exactly these through (./trial-gate.ts).
 */

const DAY_MS = 24 * 60 * 60_000

export const TRIAL_PLANS = ["starter", "professional", "enterprise"] as const
export type TrialPlan = (typeof TRIAL_PLANS)[number]

export function readTrialPlan(value: unknown): TrialPlan | null {
  return (TRIAL_PLANS as readonly string[]).includes(value as string) ? (value as TrialPlan) : null
}

export type CompanyTrial = {
  company: string
  startedAt: string
  endsAt: string
  ended: boolean
  daysLeft: number
  day: number
  of: number
  /** After this day an ended trial's company is marked for deletion. */
  keptUntil: string
  /** The plan the company asked for and when; null until it asks. */
  asked: { plan: string; at: string } | null
  counts: { contacts: number; companies: number; leads: number; deals: number; people: number; employees: number }
}

/** The company's trial as of now, or null for a company that is on no trial. */
export async function readCompanyTrial(organizationId: string, now: Date = new Date()): Promise<CompanyTrial | null> {
  const organization: { name: string; settings: unknown } | null = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { name: true, settings: true },
  })
  const state = readTrialState(organization?.settings)
  if (!organization || !state) return null
  const [contacts, companies, leads, deals, people, employees, request] = await Promise.all([
    prisma.contact.count({ where: { organizationId } }),
    prisma.company.count({ where: { organizationId } }),
    prisma.lead.count({ where: { organizationId } }),
    prisma.deal.count({ where: { organizationId } }),
    prisma.user.count({ where: { organizationId, isActive: true, platformSupport: false } }),
    // Added in Personnel and without a way into the program: the employees, not the people who run it.
    prisma.user.count({ where: { organizationId, isActive: true, passwordHash: NO_CRM_PASSWORD } }),
    prisma.planRequest.findFirst({
      where: { organizationId, status: "pending" },
      orderBy: { createdAt: "desc" },
      select: { requestedPlan: true, createdAt: true },
    }),
  ])
  const at = now.getTime()
  const day = trialDay(state.startedAt, state.endsAt, at) ?? { day: 1, of: 1 }
  return {
    company: organization.name,
    startedAt: state.startedAt,
    endsAt: state.endsAt,
    ended: trialEnded(state.endsAt, at),
    daysLeft: trialDaysLeft(state.endsAt, at) ?? 0,
    day: day.day,
    of: day.of,
    keptUntil: trialKeptUntil(new Date(state.endsAt)).toISOString(),
    asked: request ? { plan: request.requestedPlan, at: request.createdAt.toISOString() } : null,
    counts: { contacts, companies, leads, deals, people, employees },
  }
}

/**
 * Where a trial company writes to LeadDrive: the WhatsApp number its codes came from — the host's
 * `TRIAL_CONTACT_WHATSAPP`, else the number the code sender's channel shows — and the e-mail.
 * The number is public: it is the sender of a message the person already has.
 */
export async function trialContact(env: Record<string, string | undefined> = process.env): Promise<{ whatsapp: string | null; email: string }> {
  const configured = (env.TRIAL_CONTACT_WHATSAPP ?? "").replace(/\D/g, "")
  if (configured.length >= 10) return { whatsapp: configured, email: COMPANY_EMAIL }
  const organizationId = loginCodeSenderOrganizationId(env)
  if (!organizationId) return { whatsapp: null, email: COMPANY_EMAIL }
  const phoneNumberId = loginCodeSenderPhoneNumberId(env)
  const channel: { settings: unknown } | null = await runWithRlsBypass(() => prisma.channelConfig.findFirst({
    where: { organizationId, channelType: "whatsapp", isActive: true, OR: [{ phoneNumberId }, { phoneNumber: phoneNumberId }] },
    orderBy: { updatedAt: "desc" },
    select: { settings: true },
  })).catch(() => null)
  const shown = channel?.settings && typeof channel.settings === "object" ? (channel.settings as Record<string, unknown>).displayPhoneNumber : null
  const digits = typeof shown === "string" ? shown.replace(/\D/g, "") : ""
  return { whatsapp: digits.length >= 10 && digits.length <= 15 ? digits : null, email: COMPANY_EMAIL }
}

export type PlanAskOutcome =
  | { kind: "not_on_trial" }
  | { kind: "bad_plan" }
  | { kind: "asked"; plan: TrialPlan; endsAt: string; extended: boolean }

/**
 * «I want this plan»: a request to LeadDrive — no card is taken here, a person answers. One pending
 * request per company (asking again changes the plan in it). So that the answer does not find the
 * door shut, the trial gets at least three days from the asking — once.
 */
export async function askForPlan(
  input: { organizationId: string; plan: unknown; person: { name: string; email: string; phone?: string | null } },
  now: Date = new Date(),
): Promise<PlanAskOutcome> {
  const plan = readTrialPlan(input.plan)
  if (!plan) return { kind: "bad_plan" }
  const organization: { name: string; settings: unknown } | null = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { name: true, settings: true },
  })
  const before = readTrialState(organization?.settings)
  if (!organization || !before) return { kind: "not_on_trial" }

  const pending = await prisma.planRequest.findFirst({
    where: { organizationId: input.organizationId, status: "pending" },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  })
  if (pending) {
    await prisma.planRequest.updateMany({ where: { id: pending.id, organizationId: input.organizationId }, data: { requestedPlan: plan } })
  } else {
    await prisma.planRequest.create({
      data: {
        organizationId: input.organizationId,
        requestedPlan: plan,
        contactName: input.person.name,
        contactEmail: input.person.email,
        contactPhone: input.person.phone ?? null,
        message: "trial",
      },
    })
  }

  // Given once (`graceAt`), and only to a trial with less than that left: two presses give the days once.
  const graceEnd = new Date(now.getTime() + TRIAL_GRACE_DAYS * DAY_MS).toISOString()
  const grace = await changeTrial(input.organizationId, (state) =>
    state && !state.graceAt && state.endsAt < graceEnd ? { ...state, endsAt: graceEnd, graceAt: now.toISOString() } : undefined)
  const extended = grace.kind === "changed"
  const endsAt = (grace.kind === "changed" || grace.kind === "kept" ? grace.state?.endsAt : null) ?? before.endsAt

  void tellOwnerOfPlanAsk({ organizationId: input.organizationId, companyName: organization.name, plan, askedBy: input.person.name })
    .catch((error) => console.error("[trial] the owner was not told of a plan request:", error))
  return { kind: "asked", plan, endsAt, extended }
}

const EXPORT_ROWS = 5000

export type TrialExportWords = {
  contacts: string; companies: string; leads: string; deals: string; employees: string; department: string; personnelNumber: string
  name: string; company: string; email: string; phone: string; position: string; source: string; created: string
  voen: string; address: string; city: string; website: string; status: string
  value: string; currency: string; stage: string; closing: string; code: string; notes: string
}

/** The file's sheet names and column heads. In the reader's language: the file is theirs to keep. */
export const TRIAL_EXPORT_WORDS: Record<"az" | "ru" | "en", TrialExportWords> = {
  az: {
    contacts: "Kontaktlar", companies: "Şirkətlər", leads: "Lidlər", deals: "Sövdələşmələr", employees: "Əməkdaşlar", department: "Şöbə", personnelNumber: "Tabel №",
    name: "Ad", company: "Şirkət", email: "E-poçt", phone: "Telefon", position: "Vəzifə", source: "Mənbə", created: "Yaradılıb",
    voen: "VÖEN", address: "Ünvan", city: "Şəhər", website: "Sayt", status: "Status",
    value: "Məbləğ", currency: "Valyuta", stage: "Mərhələ", closing: "Bağlanma tarixi", code: "Kod", notes: "Qeyd",
  },
  ru: {
    contacts: "Контакты", companies: "Компании", leads: "Лиды", deals: "Сделки", employees: "Сотрудники", department: "Отдел", personnelNumber: "Табельный №",
    name: "Имя", company: "Компания", email: "Почта", phone: "Телефон", position: "Должность", source: "Источник", created: "Создано",
    voen: "VÖEN", address: "Адрес", city: "Город", website: "Сайт", status: "Статус",
    value: "Сумма", currency: "Валюта", stage: "Этап", closing: "Дата закрытия", code: "Код", notes: "Заметка",
  },
  en: {
    contacts: "Contacts", companies: "Companies", leads: "Leads", deals: "Deals", employees: "Employees", department: "Department", personnelNumber: "Personnel No.",
    name: "Name", company: "Company", email: "E-mail", phone: "Phone", position: "Position", source: "Source", created: "Created",
    voen: "VÖEN", address: "Address", city: "City", website: "Website", status: "Status",
    value: "Amount", currency: "Currency", stage: "Stage", closing: "Closing date", code: "Code", notes: "Note",
  },
}

// The exported client is untyped: every read names the rows it returns.
type ContactRow = { fullName: string; email: string | null; phone: string | null; position: string | null; source: string | null; createdAt: Date; company: { name: string } | null }
type CompanyRow = { name: string; voen: string | null; phone: string | null; email: string | null; address: string | null; city: string | null; website: string | null; createdAt: Date }
type LeadRow = { contactName: string; companyName: string | null; email: string | null; phone: string | null; status: string; source: string | null; estimatedValue: number | null; notes: string | null; createdAt: Date }
type DealRow = { code: string | null; name: string; stage: string; valueAmount: unknown; currency: string; expectedClose: Date | null; notes: string | null; createdAt: Date; company: { name: string } | null }
type EmployeeRow = { name: string; position: string | null; personnelNumber: string | null; phone: string | null; email: string | null; department: { name: string } | null; createdAt: Date }

const day = (value: Date | null | undefined) => (value ? value.toISOString().slice(0, 10) : "")

/**
 * Everything the company typed in, as one Excel file: contacts, companies, leads, deals — and the employees, when
 * Personnel has any. What a
 * trial company takes with it when the trial is over — and may take any day before.
 */
export async function trialDataWorkbook(organizationId: string, words: TrialExportWords) {
  const [contacts, companies, leads, deals, employees]: [ContactRow[], CompanyRow[], LeadRow[], DealRow[], EmployeeRow[]] = await Promise.all([
    prisma.contact.findMany({
      where: { organizationId }, orderBy: { createdAt: "asc" }, take: EXPORT_ROWS,
      select: { fullName: true, email: true, phone: true, position: true, source: true, createdAt: true, company: { select: { name: true } } },
    }),
    prisma.company.findMany({
      where: { organizationId }, orderBy: { createdAt: "asc" }, take: EXPORT_ROWS,
      select: { name: true, voen: true, phone: true, email: true, address: true, city: true, website: true, createdAt: true },
    }),
    prisma.lead.findMany({
      where: { organizationId }, orderBy: { createdAt: "asc" }, take: EXPORT_ROWS,
      select: { contactName: true, companyName: true, email: true, phone: true, status: true, source: true, estimatedValue: true, notes: true, createdAt: true },
    }),
    prisma.deal.findMany({
      where: { organizationId }, orderBy: { createdAt: "asc" }, take: EXPORT_ROWS,
      select: { code: true, name: true, stage: true, valueAmount: true, currency: true, expectedClose: true, notes: true, createdAt: true, company: { select: { name: true } } },
    }),
    prisma.mtmAgent.findMany({
      where: { organizationId, attendanceParticipant: true, user: { is: { passwordHash: NO_CRM_PASSWORD } } }, orderBy: { createdAt: "asc" }, take: EXPORT_ROWS,
      select: { name: true, position: true, personnelNumber: true, phone: true, email: true, createdAt: true, department: { select: { name: true } } },
    }),
  ])
  const sheets: SheetSpec[] = [
    {
      name: words.contacts,
      headers: [words.name, words.company, words.email, words.phone, words.position, words.source, words.created],
      rows: contacts.map((row) => [row.fullName, row.company?.name ?? "", row.email ?? "", row.phone ?? "", row.position ?? "", row.source ?? "", day(row.createdAt)]),
    },
    {
      name: words.companies,
      headers: [words.name, words.voen, words.phone, words.email, words.address, words.city, words.website, words.created],
      rows: companies.map((row) => [row.name, row.voen ?? "", row.phone ?? "", row.email ?? "", row.address ?? "", row.city ?? "", row.website ?? "", day(row.createdAt)]),
    },
    {
      name: words.leads,
      headers: [words.name, words.company, words.email, words.phone, words.status, words.source, words.value, words.notes, words.created],
      rows: leads.map((row) => [row.contactName, row.companyName ?? "", row.email ?? "", row.phone ?? "", row.status, row.source ?? "", row.estimatedValue ?? "", row.notes ?? "", day(row.createdAt)]),
    },
    {
      name: words.deals,
      headers: [words.code, words.name, words.company, words.stage, words.value, words.currency, words.closing, words.notes, words.created],
      rows: deals.map((row) => [row.code ?? "", row.name, row.company?.name ?? "", row.stage, Number(row.valueAmount), row.currency, day(row.expectedClose), row.notes ?? "", day(row.createdAt)]),
    },
    ...(employees.length ? [{
      name: words.employees,
      headers: [words.name, words.personnelNumber, words.position, words.department, words.phone, words.email, words.created],
      rows: employees.map((row) => [row.name, row.personnelNumber ?? "", row.position ?? "", row.department?.name ?? "", row.phone ?? "", row.email ?? "", day(row.createdAt)]),
    }] : []),
  ]
  return buildXlsxWorkbook(sheets)
}
