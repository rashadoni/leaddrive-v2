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
  ACCOUNT_KEYS, DEFAULT_ACCOUNTS, groupOf, isAccount, OPERATION, payrollBook, readBooksSetting, slipSums, unitKey, UNIT_KINDS, unknownUnits,
  type BookAccounts, type BookLine, type BookLineKey, type PayrollBook, type PayrollBooksSetting, type UnitKind,
} from "@/lib/mtm/payroll-books"

type Tx = Prisma.TransactionClient
export const PAYROLL_BOOKS_SETTING_KEY = "personnelPayrollBooks"
const UNITS_MAX = 300, UNIT_NAME_MAX = 200
const invalid = (what: string) => new EmployeeDocumentProblemError("MTM_ATTENDANCE_PAYROLL_INVALID", what, 400)
const readSetting = async (tx: Tx, organizationId: string): Promise<PayrollBooksSetting> =>
  readBooksSetting((await tx.mtmSetting.findUnique({ where: { organizationId_key: { organizationId, key: PAYROLL_BOOKS_SETTING_KEY } }, select: { value: true } }))?.value)
export const slipsOf = (run: Pick<ApprovedRun, "slips">) => run.slips.map(({ slip }) => slip)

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
  salary: "Maaş", addition: "Əvəzetmə əlavəsi", leave: "Məzuniyyət haqqı", sick: "Xəstəlik, işəgötürənin payı", other: "Digər ödənişli buraxılış", trip: "Ezamiyyət günləri", overtime: "Artıq iş", offday: "İstirahət və bayram günü iş", night: "Gecə işi", bonus: "Mükafat", extra: "Digər hesablama", adjust: "Əvvəlki ayın düzəlişi",
  socialCompany: "DSMF, işəgötürən", unemploymentCompany: "İşsizlikdən sığorta, işəgötürən", medicalCompany: "İcbari tibbi sığorta, işəgötürən",
  incomeTax: "Gəlir vergisi", socialPeople: "DSMF, işçilərdən", unemploymentPeople: "İşsizlikdən sığorta, işçilərdən", medicalPeople: "İcbari tibbi sığorta, işçilərdən", writ: "İcra sənədləri üzrə tutulma", held: "İşçilərdən digər tutulmalar",
}
const NO_UNIT = "Şöbəsi yazılmayıb", IMPORT = "1C_Import"
export const textOf = (line: BookLine, month: string) => `${WORDS[line.key]}${line.named ? `: ${line.unit || NO_UNIT}` : ""}, ${month}`

/**
 * Lines on the first sheet and nothing else, so a program reads it from the second row down. «Yoxlama» counts them by
 * formulas against the approved slips: a sum changed in Excel shows its difference. The same operation of the same month
 * keeps its id in every file; by itself that does not stop 1C from taking it twice.
 */
export async function buildBooksFile(run: ApprovedRun, setting: PayrollBooksSetting, names: boolean): Promise<{ bytes: Buffer; fileName: string }> {
  const slips = slipsOf(run)
  if (unknownUnits(slips, setting).length) throw new AttendanceRequestError("MTM_ATTENDANCE_PAYROLL_BOOKS_UNITS", 409)
  const { buildXlsxWorkbook } = await import("@/lib/export/tabular")
  const { lines, totals } = payrollBook(slips, setting), month = `${payMonthName(run.month, "az").toLocaleLowerCase("az")} ${run.month.slice(0, 4)}`, pack = `EH-${run.month}`, last = lines.length + 1
  const unitOf = (line: BookLine) => (line.named ? line.unit || NO_UNIT : ""), units = [...new Set(lines.flatMap((line) => (line.named ? [`${line.currency}|${line.unit}`] : [])))]
  const book = buildXlsxWorkbook([
    { name: IMPORT, headers: ["Tarix", "Dövr", "Debet", "Kredit", "Məbləğ", "Valyuta", "Şöbə", "Əməliyyat kodu", "Qrup", "Açıqlama", "Paket ID", "Sətir ID"],
      rows: lines.map((line) => ["", run.month, line.debit, line.credit, line.cents / 100, line.currency, protectMtmExcelText(unitOf(line)), OPERATION[line.key], groupOf(line.key), protectMtmExcelText(textOf(line, month)), pack, protectMtmExcelText(`${pack}/${line.currency}/${OPERATION[line.key]}${line.named ? `/${unitOf(line)}` : ""}`)]) },
    { name: "Yoxlama", headers: ["Göstərici", "Sətirlərdən", "Təsdiqlənmiş vərəqələrdən", "Fərq", "Valyuta"], rows: [] },
    { name: "Şöbələr", headers: ["Şöbə", "Hesablanıb", "Şirkətin DSMF payı", "İşsizlik", "Tibbi sığorta", "Şirkətin xərci", "Valyuta"],
      rows: units.map((id) => { const [currency, ...rest] = id.split("|"), unit = rest.join("|"), own = lines.filter((line) => line.named && line.currency === currency && line.unit === unit), sum = (pick: (line: BookLine) => boolean) => own.reduce((all, line) => all + (pick(line) ? line.cents : 0), 0) / 100
        return [protectMtmExcelText(unit || NO_UNIT), sum((line) => groupOf(line.key) === "PAY"), sum((line) => line.key === "socialCompany"), sum((line) => line.key === "unemploymentCompany"), sum((line) => line.key === "medicalCompany"), sum(() => true), currency] }) },
    ...(names ? [{
      name: "Əməkdaşlar", headers: ["Ad, soyad", "Şöbə", "Hesablanıb", "Gəlir vergisi", "DSMF", "İşsizlik", "Tibbi sığorta", "Tutulmalar", "Əvvəl verilib", "Ödəniləcək", "Valyuta"],
      rows: slips.map((slip) => { const one = slipSums(slip); return [protectMtmExcelText(slip.person.name), protectMtmExcelText(slip.person.unit ?? ""), ...[one.gross, one.incomeTax, one.socialPeople, one.unemploymentPeople, one.medicalPeople, one.held, one.given, one.pay].map((cents) => cents / 100), slip.currency] }),
    }] : []),
  ])
  const [load, check, byUnit, people] = book.worksheets, on = new Date(`${payMonthEnd(run.month)}T00:00:00.000Z`), of = (column: string) => `'${IMPORT}'!$${column}$2:$${column}$${last}`
  for (let row = 2; row <= last; row += 1) load.getCell(row, 1).value = on
  load.getColumn(1).numFmt = "dd.mm.yyyy"; load.getColumn(5).numFmt = "0.00"
  // From the slips themselves, not from the lines they are compared with.
  for (const one of totals) {
    const own = slips.filter((slip) => slip.currency === one.currency).map(slipSums), all = (pick: (sums: ReturnType<typeof slipSums>) => number) => own.reduce((sum, slip) => sum + pick(slip), 0)
    const company = all((sums) => sums.socialCompany + sums.unemploymentCompany + sums.medicalCompany), taken = all((sums) => sums.incomeTax + sums.socialPeople + sums.unemploymentPeople + sums.medicalPeople), gross = all((sums) => sums.gross), held = all((sums) => sums.held)
    const sum = (group: string) => `SUMIFS(${of("E")},${of("I")},"${group}",${of("F")},"${one.currency}")`
    for (const [name, formula, cents] of [
      ["Bütün sətirlərin cəmi", `SUMIFS(${of("E")},${of("F")},"${one.currency}")`, gross + company + taken + held], ["Hesablanıb", sum("PAY"), gross], ["Şirkətin sığorta payı", sum("EMPLOYER"), company], ["Şirkətin xərci", `${sum("PAY")}+${sum("EMPLOYER")}`, gross + company],
      ["Büdcəyə və fondlara", `${sum("STATE")}+${sum("EMPLOYER")}`, taken + company], ["İşçilərdən digər tutulmalar", sum("DEDUCTION"), held], ["Əməkdaşlara, əvvəl verilən daxil", `${sum("PAY")}-${sum("STATE")}-${sum("DEDUCTION")}`, gross - taken - held],
    ] as const) { const row = check.rowCount + 1; check.addRow([name, { formula: `ROUND(${formula},2)`, result: cents / 100 }, cents / 100, { formula: `ROUND(B${row}-C${row},2)`, result: 0 }, one.currency]) }
  }
  const sums = check.rowCount
  check.addRow(["Boş məcburi xana", { formula: `SUMPRODUCT(--(${of("A")}=""))+SUMPRODUCT(--(${of("C")}=""))+SUMPRODUCT(--(${of("D")}=""))+SUMPRODUCT(--(${of("E")}=""))+SUMPRODUCT(--(${of("H")}=""))`, result: 0 }, 0, { formula: `B${sums + 1}-C${sums + 1}`, result: 0 }, ""])
  check.addRow(["Təkrarlanan sətir ID", { formula: `SUMPRODUCT(--(COUNTIF(${of("L")},${of("L")})>1))`, result: 0 }, 0, { formula: `B${sums + 2}-C${sums + 2}`, result: 0 }, ""])
  check.addRow(["Nəticə", { formula: `IF(SUMPRODUCT(--(D2:D${sums + 2}<>0))=0,"Düz gəlir","Fərq var, yükləməyin")`, result: "Düz gəlir" }, "", "", ""])
  for (const [sheet, from, to] of [[check, 2, 4], [byUnit, 2, 6], ...(people ? [[people, 3, 10] as const] : [])] as const) for (let column = from; column <= to; column += 1) sheet.getColumn(column).numFmt = "0.00"
  for (const sheet of book.worksheets) sheet.columns.forEach((column, index) => { column.width = sheet === load ? [12, 10, 10, 10, 12, 9, 20, 24, 12, 52, 14, 46][index] : index ? 20 : 34 })
  return { bytes: Buffer.from(await book.xlsx.writeBuffer()), fileName: `Əmək haqqı mühasibat ${run.month}${names ? " adlarla" : ""}.xlsx` }
}
export const readPayrollBooksSetting = (organizationId: string): Promise<PayrollBooksSetting> => prisma.$transaction((tx: Tx) => readSetting(tx, organizationId)) as Promise<PayrollBooksSetting>
