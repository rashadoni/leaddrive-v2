import { locales, defaultLocale, type Locale } from "@/i18n/routing"
import type { ClientVisitsReport } from "@/lib/mtm/client-visits-report"

type Messages = { [key: string]: string | Messages }
type SheetSpec = { name: string; headers: string[]; rows: unknown[][] }

/**
 * The Excel file of «Müştəri üzrə vizitlər»: the clients as on screen, and
 * every visit on its own row — the whole report, not the page shown. Dates
 * are written as the organization's own clock reads them.
 */
export async function clientVisitsExportSheets(
  report: Pick<ClientVisitsReport, "rows" | "summary" | "hasNorms">,
  lang: string,
  timezone: string,
  protect: (value: unknown) => unknown,
): Promise<SheetSpec[]> {
  const locale: Locale = (locales as readonly string[]).includes(lang) ? lang as Locale : defaultLocale
  const messages = (await import(`../../../messages/${locale}.json`)).default as Messages
  const words = ((messages.mtmReports as Messages | undefined)?.clientVisits ?? {}) as Messages
  const t = (key: string, values: Record<string, string | number> = {}): string => {
    let node: unknown = words
    for (const part of key.split(".")) node = (node as Messages | undefined)?.[part]
    const text = typeof node === "string" ? node : key
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ""))
  }
  const day = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "2-digit", month: "2-digit", year: "numeric" })
  const clock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  const dayText = (iso: string) => day.format(new Date(iso)).replace(/\//g, ".")
  const shortDay = (iso: string) => dayText(iso).slice(0, 5)
  const zone = (value: string) => t(`zone.${value}`)

  const clientHeaders = [t("col.client"), t("xl.specialty"), t("xl.category"), t("xl.district"), t("xl.place"), t("col.agents"), t("col.visits"),
    t("col.dates"), t("col.last"), t("xl.daysSince"), t("col.avg"), t("xl.inZone"), t("xl.measured"), t("col.joint"), t("xl.responsible"),
    ...(report.hasNorms ? [t("col.norm")] : [])]
  const clientRows = report.rows.map((row) => [
    row.name, row.specialty ?? "", row.category ?? "", row.district ?? "", row.place ?? "",
    row.agents.map((agent) => `${agent.name} ×${agent.visits}`).join(", "),
    row.visits,
    row.dates.map(shortDay).join(", "),
    row.lastVisit ? dayText(row.lastVisit) : t("never"),
    row.daysSince ?? "",
    row.avgMinutes ?? "",
    row.measured ? row.inZone : "",
    row.measured || "",
    row.joint || "",
    row.responsible.join(", "),
    ...(report.hasNorms ? [row.norm ? `${row.norm.actual} / ${row.norm.required}` : ""] : []),
  ].map(protect))

  const visitHeaders = [t("line.date"), t("line.time"), t("col.client"), t("line.agent"), t("line.place"), t("line.duration"), t("line.zone"), t("xl.distance"), t("line.with")]
  const visitRows = report.rows.flatMap((row) => [...row.lines].reverse().map((line) => [
    dayText(line.at), clock.format(new Date(line.at)), row.name, line.agent, line.place,
    line.open ? t("open") : line.duration ?? "",
    zone(line.zone), line.distanceMeters ?? "", line.joint.join(", "),
  ].map(protect)))

  const { summary } = report
  return [
    { name: t("sheetClients"), headers: clientHeaders, rows: clientRows },
    { name: t("sheetVisits"), headers: visitHeaders, rows: visitRows },
    { name: t("sheetSummary"), headers: [t("xl.metric"), t("xl.value")], rows: [
      [t("tile.clients"), summary.clients],
      [t("tile.visits"), summary.visits],
      [t("tile.perClient"), summary.perClient],
      [t("tile.notVisited"), summary.notVisited],
      [t("tile.avg"), summary.avgMinutes ?? ""],
      [t("tile.inZone"), summary.inZoneShare === null ? "" : `${summary.inZoneShare}%`],
      [t("tile.joint"), summary.joint],
    ] },
  ]
}
