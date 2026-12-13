import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { buildXlsxWorkbook, contentDispositionAttachment } from "@/lib/export/tabular"
import { readTimeReport } from "@/lib/tasks/time-report-request"
import type { TimeGroup } from "@/lib/tasks/time-entries"

/**
 * «Excel-ə yüklə» on «Vaxt hesabatı»: the summary as on the screen, and every
 * entry behind it on a second sheet. Hours are numbers (1.5), so they add up
 * in Excel. `?lang=` is the screen's language.
 */
const WORDS = {
  az: {
    summary: "Yekun", entries: "Qeydlər", hours: "Saat", tasks: "Tapşırıq", over: "Təxmindən artıq", total: "Cəmi", file: "vaxt-hesabati",
    group: { person: "İşçi", board: "Lövhə", type: "Tapşırıq növü", client: "Müştəri" },
    none: { person: "Silinmiş istifadəçi", board: "Lövhəsiz", type: "Növsüz", client: "Müştərisiz" },
    columns: ["Gün", "İşçi", "Lövhə", "Açar", "Tapşırıq", "Növ", "Müştəri", "Saat", "Qeyd"],
  },
  ru: {
    summary: "Итог", entries: "Записи", hours: "Часы", tasks: "Задач", over: "Больше оценки", total: "Всего", file: "otchet-po-vremeni",
    group: { person: "Сотрудник", board: "Доска", type: "Тип задачи", client: "Клиент" },
    none: { person: "Удалённый пользователь", board: "Без доски", type: "Без типа", client: "Без клиента" },
    columns: ["День", "Сотрудник", "Доска", "Ключ", "Задача", "Тип", "Клиент", "Часы", "Заметка"],
  },
  en: {
    summary: "Summary", entries: "Entries", hours: "Hours", tasks: "Tasks", over: "Over estimate", total: "Total", file: "time-report",
    group: { person: "Person", board: "Board", type: "Task type", client: "Client" },
    none: { person: "Deleted user", board: "No board", type: "No type", client: "No client" },
    columns: ["Day", "Person", "Board", "Key", "Task", "Type", "Client", "Hours", "Note"],
  },
} satisfies Record<string, { group: Record<TimeGroup, string>; none: Record<TimeGroup, string> } & Record<string, unknown>>

const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100

export const GET = withRlsAuth("tasks", "read", async (req, auth) => {
  const read = await readTimeReport(req.url, { ...auth, userId: auth.userId ?? "" })
  if ("refusal" in read) return read.refusal
  const { report } = read
  const lang = new URL(req.url).searchParams.get("lang") ?? ""
  const w = WORDS[lang in WORDS ? (lang as keyof typeof WORDS) : "az"]
  const by = report.groupBy
  // A reader who may not see clients gets no client column, rather than an empty one.
  const clientAt = 6
  const columns = w.columns.filter((_, i) => report.mayGroupByClient || i !== clientAt)
  const buffer = await buildXlsxWorkbook([
    {
      name: w.summary,
      headers: [w.group[by], w.hours, w.tasks, w.over],
      rows: [
        ...report.rows.map((row) => [row.label ?? w.none[by], hours(row.minutes), row.taskCount, row.overCount]),
        [w.total, hours(report.totals.minutes), report.totals.tasks, report.totals.over.tasks],
      ],
    },
    {
      name: w.entries,
      headers: columns,
      rows: report.lines.map((line) => [
        line.day, line.person ?? w.none.person, line.board ?? w.none.board, line.taskKey ?? "", line.title, line.type ?? "", line.client ?? "", hours(line.minutes), line.note ?? "",
      ].filter((_, i) => report.mayGroupByClient || i !== clientAt)),
    },
  ]).xlsx.writeBuffer()
  return new NextResponse(buffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": contentDispositionAttachment(`${w.file}-${report.period.from}_${report.period.to}.xlsx`),
    },
  })
})
