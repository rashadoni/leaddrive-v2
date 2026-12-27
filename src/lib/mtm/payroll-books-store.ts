/**
 * An approved month as lines for the company's bookkeeping (rules: payroll-books.ts): what each unit does and the accounts
 * are kept once for the company; the lines are drawn from the frozen slips every time.
 *
 * Who: whoever opens the month's other files — an administrator or HR who sees salaries.
 */
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { protectMtmExcelText } from "@/lib/mtm/excel-contract"
import { AttendanceRequestError } from "@/lib/mtm/attendance-request-contract"
import type { AttendanceReviewer } from "@/lib/mtm/attendance-request-decision"
import { attendanceEmployeeManager } from "@/lib/mtm/attendance-employee-store"
import { EmployeeDocumentProblemError } from "@/lib/mtm/employee-documents-errors"
import { requirePayAccess } from "@/lib/mtm/pay-store"
import { payMonthEnd } from "@/lib/mtm/payroll"
import { lockApprovedRun, payMonthName, type ApprovedRun } from "@/lib/mtm/payroll-store"
import {
  ACCOUNT_KEYS, DEFAULT_ACCOUNTS, isAccount, payrollBook, readBooksSetting, slipSums, unitKey, UNIT_KINDS, unknownUnits,
  type BookAccounts, type BookLine, type BookLineKey, type PayrollBook, type PayrollBooksSetting, type UnitKind,
} from "@/lib/mtm/payroll-books"

type Tx = Prisma.TransactionClient
export const PAYROLL_BOOKS_SETTING_KEY = "personnelPayrollBooks"
const UNITS_MAX = 300, UNIT_NAME_MAX = 200
const invalid = (what: string) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_PAYROLL_INVALID", what, 400)
const readSetting = async (tx: Tx, organizationId: string): Promise<PayrollBooksSetting> =>
  readBooksSetting((await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: PAYROLL_BOOKS_SETTING_KEY } }, select: { value: true } }))?.value)
const slipsOf = (run: Pick<ApprovedRun, "slips">) => run.slips.map(({ slip }) => slip)

export interface PayrollBooksView { month: string; units: Array<{ unit: string; people: number; kind: UnitKind | null }>; accounts: BookAccounts; ownAccounts: boolean; book: PayrollBook | null }

export async function readPayrollBooks(actor: AttendanceReviewer, month: unknown, now = new Date()): Promise<PayrollBooksView> {
  return prisma.$transaction(async (tx: Tx) => {
    const run = await lockApprovedRun(tx, actor, month, now), setting = await readSetting(tx, actor.organizationId), slips = slipsOf(run), people = new Map<string, number>()
    for (const slip of slips) people.set(unitKey(slip.person.unit), (people.get(unitKey(slip.person.unit)) ?? 0) + 1)
    return {
      month: run.month, units: [...people].map(([unit, count]) => ({ unit, people: count, kind: setting.units[unit] ?? null })).sort((a, b) => a.unit.localeCompare(b.unit, "az")),
      accounts: setting.accounts, ownAccounts: ACCOUNT_KEYS.some((key) => setting.accounts[key] !== DEFAULT_ACCOUNTS[key]), book: unknownUnits(slips, setting).length ? null : payrollBook(slips, setting),
    }
  }, { timeout: 20_000 }) as Promise<PayrollBooksView>
}

/** What one unit does, or the accounts; what is not named stays as it was. An empty account is the program's own again. */
export async function savePayrollBooks(actor: AttendanceReviewer, raw: unknown): Promise<{ ok: true }> {
  const r = (raw ?? {}) as { units?: unknown; accounts?: unknown }, given = (value: unknown) => (value === undefined ? [] : value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : null)
  const units = given(r.units), accounts = given(r.accounts)
  if (!units || !accounts || (!units.length && !accounts.length) || units.length > UNITS_MAX) throw invalid("books:empty")
  for (const [unit, kind] of units) if (unit.length > UNIT_NAME_MAX || (kind !== null && !UNIT_KINDS.includes(kind as UnitKind))) throw invalid("books:unit")
  for (const [key, code] of accounts) if (!ACCOUNT_KEYS.includes(key as never) || (code !== "" && !isAccount(code))) throw invalid(`books:${ACCOUNT_KEYS.includes(key as never) ? key : "account"}`)
  return prisma.$transaction(async (tx: Tx) => {
    const { organizationId } = actor
    await requirePayAccess(tx, organizationId, await attendanceEmployeeManager(tx, actor))
    // Two units answered at once: the second is written over what the first has left.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`mtm-payroll-books:${organizationId}`}, 0))`
    const before = await readSetting(tx, organizationId), next = { units: { ...before.units } as Record<string, UnitKind>, accounts: { ...before.accounts } }
    for (const [unit, kind] of units) { if (kind === null) delete next.units[unit]; else next.units[unit] = kind as UnitKind }
    for (const [key, code] of accounts) next.accounts[key as keyof BookAccounts] = (code as string) || DEFAULT_ACCOUNTS[key as keyof BookAccounts]
    if (Object.keys(next.units).length > UNITS_MAX) throw invalid("books:unit")
    await tx.mtmSetting.upsert({ where: { organizationId_key: { organizationId, key: PAYROLL_BOOKS_SETTING_KEY } }, create: { organizationId, key: PAYROLL_BOOKS_SETTING_KEY, value: next }, update: { value: next } })
    await tx.mtmAuditLog.create({ data: { organizationId, actorUserId: actor.userId, entity: "mtm_payroll", entityId: PAYROLL_BOOKS_SETTING_KEY, action: "MTM_ATTENDANCE_PAYROLL_BOOKS_SET", metadataKind: "mtm_attendance_payroll", oldData: before as unknown as Prisma.InputJsonValue, newData: next } })
    return { ok: true as const }
  }, { timeout: 15_000 })
}

// ── The file ─────────────────────────────────────────────────────────────────────────────────────────────────

const WORDS: Record<BookLineKey, string> = {
  pay: "Hesablanmış əmək haqqı", socialCompany: "DSMF, işəgötürən", unemploymentCompany: "İşsizlikdən sığorta, işəgötürən", medicalCompany: "İcbari tibbi sığorta, işəgötürən",
  incomeTax: "Gəlir vergisi", socialPeople: "DSMF, işçilərdən", unemploymentPeople: "İşsizlikdən sığorta, işçilərdən", medicalPeople: "İcbari tibbi sığorta, işçilərdən", held: "İşçilərdən digər tutulmalar",
}
const NO_UNIT = "Şöbəsi yazılmayıb"
const textOf = (line: BookLine, month: string) => `${WORDS[line.key]}${line.named ? `: ${line.unit || NO_UNIT}` : ""}, ${month}`

/** Lines on the first sheet — nothing else on it, so a program reads it from the second row down; the check beside it. */
export async function buildBooksFile(run: ApprovedRun, setting: PayrollBooksSetting, names: boolean): Promise<{ bytes: Buffer; fileName: string }> {
  const slips = slipsOf(run)
  if (unknownUnits(slips, setting).length) throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_BOOKS_UNITS", 409)
  const { buildXlsxWorkbook } = await import("@/lib/export/tabular")
  const { lines, totals } = payrollBook(slips, setting), month = `${payMonthName(run.month, "az").toLocaleLowerCase("az")} ${run.month.slice(0, 4)}`, on = payMonthEnd(run.month).split("-").reverse().join(".")
  const book = buildXlsxWorkbook([
    { name: "Müxabirləşmələr", headers: ["Tarix", "Debet", "Kredit", "Məbləğ", "Valyuta", "Şöbə", "Açıqlama"], rows: lines.map((line) => [on, line.debit, line.credit, line.cents / 100, line.currency, protectMtmExcelText(line.named ? line.unit || NO_UNIT : ""), protectMtmExcelText(textOf(line, month))]) },
    { name: "Yoxlama", headers: ["Göstərici", "Məbləğ", "Valyuta"], rows: totals.flatMap((one) => [["Dövriyyə: bütün sətirlərin cəmi", one.turnover / 100, one.currency], ["Şirkətin xərci", one.expense / 100, one.currency], ["Əməkdaşlara borc (avans daxil)", one.people / 100, one.currency], ["Büdcəyə və fondlara borc", one.state / 100, one.currency], ["Digər tutulmalar", one.held / 100, one.currency]]) },
    ...(names ? [{
      name: "Əməkdaşlar", headers: ["Ad, soyad", "Şöbə", "Hesablanıb", "Gəlir vergisi", "DSMF", "İşsizlik", "Tibbi sığorta", "Digər tutulmalar", "Əvvəl verilib", "Əlinə çatır", "Valyuta"],
      rows: slips.map((slip) => { const one = slipSums(slip); return [protectMtmExcelText(slip.person.name), protectMtmExcelText(slip.person.unit ?? ""), ...[one.gross, one.incomeTax, one.socialPeople, one.unemploymentPeople, one.medicalPeople, one.held, one.given, one.pay].map((cents) => cents / 100), slip.currency] }),
    }] : []),
  ])
  book.worksheets[0].getColumn(4).numFmt = "0.00"; book.worksheets[1].getColumn(2).numFmt = "0.00"
  if (names) for (let column = 3; column <= 10; column += 1) book.worksheets[2].getColumn(column).numFmt = "0.00"
  return { bytes: Buffer.from(await book.xlsx.writeBuffer()), fileName: `Əmək haqqı mühasibat ${run.month}${names ? " adlarla" : ""}.xlsx` }
}
export const readPayrollBooksSetting = (organizationId: string): Promise<PayrollBooksSetting> => prisma.$transaction((tx: Tx) => readSetting(tx, organizationId)) as Promise<PayrollBooksSetting>
