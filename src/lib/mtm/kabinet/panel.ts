/**
 * What «Kabinetim» shows on the panel, in one answer: who the person is, their day today, their leave balance, what
 * waits for their signature, what they asked for, and how much of their file HR has filled in. Each figure is read
 * by the store HR's own pages use, so the kabinet and the HR page never say two different things.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { addDateKeyDays, currentDateKey } from "@/lib/mtm/mobile-week"
import { requireAttendanceSelf, type AttendanceSelf } from "@/lib/mtm/attendance-self-access"
import { readOwnLeave } from "@/lib/mtm/leave-store"
import type { LeaveBalance } from "@/lib/mtm/leave-year"
import { readOwnDossierView } from "@/lib/mtm/employee-dossier-store"
import type { EmployeeDossierView } from "@/lib/mtm/employee-dossier"
import { mtmAppLanguage } from "@/lib/mtm/agent-language"
import { countOwnCertificates } from "@/lib/mtm/certificates-store"
import { countOwnDocuments } from "@/lib/mtm/kabinet/documents"
import { ATTENDANCE_REQUEST_KINDS } from "@/lib/mtm/attendance-request-contract"
import { readAttendanceDayKinds } from "@/lib/mtm/attendance-day-kind-store"
import { countColleagues, readOwnMonthFigure } from "@/lib/mtm/kabinet/team"
import { readLeadFigures } from "@/lib/mtm/kabinet/lead"
import { readCompanyNews, type CompanyNews } from "@/lib/mtm/announcements-store"
import { ownFileRequestFigure } from "@/lib/mtm/file-requests-store"
import { newestOwnPayslip } from "@/lib/mtm/payroll-store"

type Tx = Prisma.TransactionClient

export type KabinetDayStatus = "NONE" | "STARTED" | "PAUSED" | "COMPLETED"

export interface KabinetDay {
  date: string
  status: KabinetDayStatus
  startedAt: string | null
  completedAt: string | null
  /** Worked so far: from the start to the end (or to now), without the breaks. */
  workedSeconds: number
}

export interface KabinetPanel {
  person: { name: string; position: string | null; department: string | null; team: string | null; phone: string | null; language: "az" | "ru" | "en" | null; role: string }
  company: { name: string; slug: string }
  timezone: string
  today: KabinetDay
  leave: LeaveBalance | null
  documents: { turn: number; signed: number; first: { id: string; title: string } | null }
  requests: { pending: number }
  /** «Arayışlar»: how many HR have not answered, how many became ready this month. */
  certificates: { waiting: number; ready: number }
  file: { percent: number; missing: number } | null
  /** What HR ask for the person's own file, or a change they are reporting (src/lib/mtm/file-requests-store.ts). */
  fileRequest: { state: "asked" | "returned" | "sent"; origin: "hr" | "self"; questions: number; answered: number; dueOn: string | null } | null
  /** «Maaşım»: the newest month whose payslip is ready; the sum is behind the tile. */
  pay: string | null
  /** «Tabelim»: days worked and late arrivals this month, as the timesheet counts them. */
  month: { workedDays: number; lateCount: number } | null
  /** «Əməkdaşlar»: how many people the company directory lists. */
  colleagues: number
  /** «Rəhbərlər üçün», only for a manager the CRM lets review or read their people. */
  lead: { pending: number | null; arrived: number | null; expected: number | null } | null
  /** «Elanlar və ad günləri»: the first announcements for the person today and the coming birthdays. */
  news: Pick<CompanyNews, "announcements" | "total" | "birthdaysShown" | "birthdays"> | null
  /** What the person may ask for, named as the company named it in its catalogue of day kinds. */
  requestKinds: Array<{ key: (typeof ATTENDANCE_REQUEST_KINDS)[number]; unit: "DAYS" | "HOURS"; names: { az: string; ru: string; en: string } | null }>
}

const dateOf = (key: string) => new Date(`${key}T00:00:00.000Z`)

function dayOf(row: { workDate: Date; status: string; startedAt: Date; pausedAt: Date | null; completedAt: Date | null; totalPausedSeconds: number } | null, date: string, now: Date): KabinetDay {
  if (!row) return { date, status: "NONE", startedAt: null, completedAt: null, workedSeconds: 0 }
  // A break still going is not work: it ends the count where it began.
  const end = row.completedAt ?? (row.status === "PAUSED" && row.pausedAt ? row.pausedAt : now)
  const worked = Math.max(0, Math.round((end.getTime() - row.startedAt.getTime()) / 1000) - row.totalPausedSeconds)
  return {
    date,
    status: row.status === "STARTED" || row.status === "PAUSED" || row.status === "COMPLETED" ? row.status : "NONE",
    startedAt: row.startedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    workedSeconds: worked,
  }
}

const DAY_SELECT = { workDate: true, status: true, startedAt: true, pausedAt: true, completedAt: true, totalPausedSeconds: true } as const

export async function readKabinetPanel(self: AttendanceSelf, now = new Date()): Promise<KabinetPanel> {
  const base = await prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self)
    const today = currentDateKey(now, timezone)
    const card = await tx.mtmAgent.findFirst({
      where: { organizationId: self.organizationId, id: self.agentId },
      select: { name: true, position: true, phone: true, appLanguage: true, department: { select: { name: true } }, team: { select: { name: true } },
        organization: { select: { name: true, slug: true } } },
    })
    if (!card) throw new Error("kabinet card vanished")
    const day = await tx.mtmAgentWorkday.findFirst({ where: { organizationId: self.organizationId, agentId: self.agentId, workDate: dateOf(today) }, select: DAY_SELECT })
    const pending = await tx.mtmHrmRequest.count({ where: { organizationId: self.organizationId, agentId: self.agentId, status: "PENDING" } })
    const colleagues = await countColleagues(tx, self)
    const certificates = await countOwnCertificates(tx, self, now)
    const documents = await countOwnDocuments(tx, self, now)
    const pay = await newestOwnPayslip(tx, self)
    const fileRequest = await ownFileRequestFigure(tx, self)
    let file: KabinetPanel["file"] = null
    try {
      const view: EmployeeDossierView = await readOwnDossierView(tx, self.organizationId, self.agentId, today)
      file = { percent: view.completeness.percent, missing: view.completeness.missing.length }
    } catch {
      // A file that does not open is HR's to fix; the panel goes on without its figure.
    }
    // The same item the request store checks: a correction is booked as a worked day.
    const catalogue = await readAttendanceDayKinds(self.organizationId, tx)
    const requestKinds = ATTENDANCE_REQUEST_KINDS.flatMap((key) => {
      const item = catalogue.items.find((kind) => kind.key === (key === "TIME_CORRECTION" ? "WORKED" : key) && !kind.archived)
      if (!item) return []
      const unit: "DAYS" | "HOURS" = key === "HOURLY_ABSENCE" || key === "OVERTIME" || key === "TIME_CORRECTION" ? "HOURS" : "DAYS"
      // A correction is not a kind of day: the page names it in its own words.
      return [{ key, unit, names: key === "TIME_CORRECTION" ? null : item.names }]
    })
    return {
      requestKinds,
      person: { name: card.name, position: card.position ?? null, department: card.department?.name ?? null, team: card.team?.name ?? null,
        phone: card.phone ?? null, language: mtmAppLanguage(card.appLanguage), role: self.role },
      company: { name: card.organization.name, slug: card.organization.slug },
      timezone,
      today: dayOf(day, today, now),
      documents,
      requests: { pending },
      certificates,
      colleagues,
      pay,
      file,
      fileRequest,
    }
  })
  const leave = await readOwnLeave(self, {}, now).then((own) => own.balance, () => null)
  // A figure that does not read leaves its tile without it; the panel itself still opens.
  const month = await readOwnMonthFigure(self, now).catch((error: unknown) => { console.error("[kabinet] month figure:", error instanceof Error ? error.message : typeof error); return null })
  const lead = await readLeadFigures(self, now).catch((error: unknown) => { console.error("[kabinet] lead figures:", error instanceof Error ? error.message : typeof error); return null })
  const news = await readCompanyNews(self, now).then(({ announcements, total, birthdaysShown, birthdays }) => ({ announcements, total, birthdaysShown, birthdays }),
    (error: unknown) => { console.error("[kabinet] news:", error instanceof Error ? error.message : typeof error); return null })
  return { ...base, leave, month, lead, news }
}

/** «Giriş-çıxış»: the person's own marks, today and the days before it — as they marked them, not as HR corrected. */
export async function readOwnDays(self: AttendanceSelf, now = new Date(), count = 31): Promise<{ timezone: string; days: KabinetDay[] }> {
  return prisma.$transaction(async (tx: Tx) => {
    const timezone = await requireAttendanceSelf(tx, self)
    const today = currentDateKey(now, timezone), from = addDateKeyDays(today, -(count - 1))
    const rows = await tx.mtmAgentWorkday.findMany({
      where: { organizationId: self.organizationId, agentId: self.agentId, workDate: { gte: dateOf(from), lte: dateOf(today) } },
      orderBy: { workDate: "desc" }, select: DAY_SELECT, take: count,
    })
    return { timezone, days: rows.map((row) => dayOf(row, row.workDate.toISOString().slice(0, 10), now)) }
  })
}

/** The language the person chose: their notices are written in it, as Time's profile does. */
export async function saveOwnLanguage(self: AttendanceSelf, language: "az" | "ru" | "en") {
  const updated = await prisma.mtmAgent.updateMany({ where: { id: self.agentId, organizationId: self.organizationId }, data: { appLanguage: language } })
  return updated.count === 1
}
