/**
 * CLM Slice 7b — Contracts Repository XLSX Export.
 *
 * GET /api/v1/contracts/export
 *
 * Auth: the right to EXPORT contracts (withRlsAuth, scope «contracts») + org-scoped — a role that only reads
 * contracts does not take the whole list away as a file.
 * Accepts the SAME filters as GET /api/v1/contracts (the repository list):
 *   search, status, type, tagIds (comma-separated), hasDeviations,
 *   valueMin, valueMax, startFrom, startTo, endFrom, endTo
 *
 * Language: the file is written in the language of the person exporting —
 * `?lang=ru|az|en`, else the interface language (the NEXT_LOCALE cookie), else
 * Russian. The sheet name, the headings, the contract type and the status are
 * words, never codes: type and status are the words the list shows
 * (`contracts.type*`, `contracts.status*` of the message catalog).
 *
 * Row cap: 10 000 rows to avoid memory blowup.
 *
 * Money: valueAmount is retrieved from DB as Prisma.Decimal and converted
 * via decimalToNumber() to a JS number for XLSX rendering — NOT summed into
 * a running float total. The cell renders the plain number so spreadsheet
 * software can format it.
 *
 * Columns per row:
 *   contract number, name, company (or the private person), type, status,
 *   amount, currency, start date, end date, tags
 */
import { NextResponse, type NextRequest } from "next/server"
import ExcelJS from "exceljs"
import { prisma } from "@/lib/prisma"
import { decimalToNumber } from "@/lib/prisma-decimal"
import { withRlsAuth } from "@/lib/with-rls"
import { fieldSight } from "@/lib/field-sight"
import { isContractStatus } from "@/lib/contract-lifecycle/state-machine"
import { contractTypeLabel } from "@/lib/clm/contract-type-label"
import ruMessages from "../../../../../../messages/ru.json"
import enMessages from "../../../../../../messages/en.json"
import azMessages from "../../../../../../messages/az.json"

const EXPORT_ROW_CAP = 10_000

const CATALOGS = { ru: ruMessages, az: azMessages, en: enMessages } as const
type Lang = keyof typeof CATALOGS

/** The words only this file has: the sheet, its headings and the note of a capped file. */
const TEXT: Record<Lang, {
  sheet: string; number: string; name: string; company: string; type: string; status: string
  amount: string; currency: string; startDate: string; endDate: string; tags: string
  capped: (rows: number) => string
}> = {
  ru: {
    sheet: "Договоры", number: "Договор №", name: "Название", company: "Компания", type: "Вид договора",
    status: "Статус", amount: "Сумма", currency: "Валюта", startDate: "Дата начала", endDate: "Дата окончания",
    tags: "Теги", capped: (rows) => `[В файле первые ${rows} строк — сузьте отбор]`,
  },
  az: {
    sheet: "Müqavilələr", number: "Müqavilə №", name: "Ad", company: "Şirkət", type: "Müqavilə növü",
    status: "Status", amount: "Məbləğ", currency: "Valyuta", startDate: "Başlanğıc tarixi", endDate: "Bitmə tarixi",
    tags: "Teqlər", capped: (rows) => `[Faylda ilk ${rows} sətir var — filtri daraldın]`,
  },
  en: {
    sheet: "Contracts", number: "Contract #", name: "Name", company: "Company", type: "Contract type",
    status: "Status", amount: "Amount", currency: "Currency", startDate: "Start date", endDate: "End date",
    tags: "Tags", capped: (rows) => `[The file holds the first ${rows} rows — narrow the filters]`,
  },
}

/** Status code → its key in the `contracts` namespace: the word the list and the card show. */
const STATUS_KEYS: Record<string, string> = {
  draft: "statusDraft",
  pending_approval: "statusPendingApproval",
  approved: "statusApproved",
  active: "statusActive",
  renewing: "statusRenewing",
  renewed: "statusRenewed",
  expired: "statusExpired",
  terminated: "statusTerminated",
  rejected: "statusRejected",
  cancelled: "statusCancelled",
}

const isLang = (value: string | null | undefined): value is Lang => value === "ru" || value === "az" || value === "en"

/** `?lang=` wins, then the language the CRM is shown in, then Russian (the default locale). */
function exportLang(req: NextRequest, query: string | null): Lang {
  if (isLang(query)) return query
  const cookie = req.cookies.get("NEXT_LOCALE")?.value
  if (isLang(cookie)) return cookie
  const header = req.headers.get("x-locale")
  return isLang(header) ? header : "ru"
}

/** A word of the `contracts` namespace; a key the catalog does not have gives the key back. */
function contractsWord(lang: Lang) {
  const words = CATALOGS[lang].contracts as unknown as Record<string, unknown>
  return (key: string): string => {
    const word = words[key]
    return typeof word === "string" ? word : key
  }
}

function parseDate(raw: string | null): Date | undefined {
  if (!raw) return undefined
  const d = new Date(raw)
  return isNaN(d.getTime()) ? undefined : d
}

function fmtDate(d: Date | null | undefined): string {
  if (!d) return ""
  return d.toISOString().slice(0, 10)
}

export const GET = withRlsAuth("contracts", "export", async (req, auth) => {
  const orgId = auth.orgId

  const { searchParams } = new URL(req.url)
  const lang = exportLang(req, searchParams.get("lang"))
  const text = TEXT[lang]
  const word = contractsWord(lang)

  const search = searchParams.get("search") || ""
  const status = searchParams.get("status") || undefined
  const type = searchParams.get("type") || undefined

  if (status && !isContractStatus(status)) {
    return NextResponse.json(
      { error: `Invalid contract status: "${status}"`, code: "INVALID_CONTRACT_STATUS" },
      { status: 400 },
    )
  }

  const tagIdsRaw = searchParams.get("tagIds")
  const tagIds = tagIdsRaw ? tagIdsRaw.split(",").filter(Boolean) : []

  const hasDeviationsRaw = searchParams.get("hasDeviations")
  const hasDeviations = hasDeviationsRaw === "true"

  const valueMinRaw = searchParams.get("valueMin")
  const valueMaxRaw = searchParams.get("valueMax")
  const valueMin =
    valueMinRaw && !isNaN(Number(valueMinRaw)) ? Number(valueMinRaw) : undefined
  const valueMax =
    valueMaxRaw && !isNaN(Number(valueMaxRaw)) ? Number(valueMaxRaw) : undefined

  const startFrom = parseDate(searchParams.get("startFrom"))
  const startTo = parseDate(searchParams.get("startTo"))
  const endFrom = parseDate(searchParams.get("endFrom"))
  const endTo = parseDate(searchParams.get("endTo"))

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = {
    organizationId: orgId,
    ...(search
      ? {
          OR: [
            { title: { contains: search, mode: "insensitive" } },
            { contractNumber: { contains: search, mode: "insensitive" } },
            { notes: { contains: search, mode: "insensitive" } },
            { renderedBody: { contains: search, mode: "insensitive" } },
            { company: { name: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
    ...(tagIds.length > 0
      ? { tags: { some: { id: { in: tagIds }, organizationId: orgId } } }
      : {}),
    ...(hasDeviations
      ? { deviationFlags: { some: { status: "flagged", organizationId: orgId } } }
      : {}),
    ...(valueMin !== undefined || valueMax !== undefined
      ? {
          valueAmount: {
            ...(valueMin !== undefined ? { gte: valueMin } : {}),
            ...(valueMax !== undefined ? { lte: valueMax } : {}),
          },
        }
      : {}),
    ...(startFrom !== undefined || startTo !== undefined
      ? {
          startDate: {
            ...(startFrom ? { gte: startFrom } : {}),
            ...(startTo ? { lte: startTo } : {}),
          },
        }
      : {}),
    ...(endFrom !== undefined || endTo !== undefined
      ? {
          endDate: {
            ...(endFrom ? { gte: endFrom } : {}),
            ...(endTo ? { lte: endTo } : {}),
          },
        }
      : {}),
  }

  try {
    const contracts = await prisma.contract.findMany({
      where,
      take: EXPORT_ROW_CAP,
      orderBy: { createdAt: "desc" },
      include: {
        company: { select: { name: true } },
        contact: { select: { fullName: true } },
        tags: {
          where: { organizationId: orgId },
          select: { name: true },
        },
      },
    })

    const sight = await fieldSight(orgId, auth.role)
    const wb = new ExcelJS.Workbook()
    wb.creator = "LeadDrive CLM"
    wb.created = new Date()

    const ws = wb.addWorksheet(text.sheet)
    ws.columns = [
      { header: text.number, key: "contractNumber", width: 20 },
      { header: text.name, key: "title", width: 36 },
      { header: text.company, key: "company", width: 28 },
      { header: text.type, key: "type", width: 28 },
      { header: text.status, key: "status", width: 18 },
      { header: text.amount, key: "value", width: 16 },
      { header: text.currency, key: "currency", width: 10 },
      { header: text.startDate, key: "startDate", width: 16 },
      { header: text.endDate, key: "endDate", width: 16 },
      { header: text.tags, key: "tags", width: 28 },
    ]
    ws.getRow(1).font = { bold: true }

    for (const c of contracts) {
      // valueAmount: Decimal | null — convert via decimalToNumber at boundary
      const value = c.valueAmount != null ? decimalToNumber(c.valueAmount) : ""
      ws.addRow({
        contractNumber: c.contractNumber,
        title: c.title,
        // a contract with a private person names them in the same column
        company: sight.shown("company", c.company)?.name ?? sight.shown("contact", c.contact)?.fullName ?? "",
        // the words the list shows; a type or status the catalog does not know stays as written
        type: c.type ? contractTypeLabel(word, c.type) : "",
        status: STATUS_KEYS[c.status] ? word(STATUS_KEYS[c.status]) : c.status,
        value,
        currency: c.currency ?? "",
        startDate: fmtDate(c.startDate),
        endDate: fmtDate(c.endDate),
        tags: c.tags.map((t: { name: string }) => t.name).join(", "),
      })
    }

    // Note row if row cap was hit
    if (contracts.length === EXPORT_ROW_CAP) {
      const noteRow = ws.addRow({
        contractNumber: text.capped(EXPORT_ROW_CAP),
        title: "", company: "", type: "", status: "",
        value: "", currency: "", startDate: "", endDate: "", tags: "",
      })
      noteRow.font = { italic: true, color: { argb: "FF888888" } }
    }

    const buffer = await wb.xlsx.writeBuffer()
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="contracts-export.xlsx"`,
      },
    })
  } catch (err) {
    console.error("[contracts/export] GET error:", err)
    return NextResponse.json(
      { error: "Failed to generate contracts export" },
      { status: 500 },
    )
  }
})
