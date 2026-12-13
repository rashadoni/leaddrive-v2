import { redirect } from "next/navigation"
import { readJournal } from "@/lib/platform-admin/overview"
import { platformPageSession } from "@/lib/superadmin-guard"

export const dynamic = "force-dynamic"

const when = new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Baku", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })

export default async function PlatformJournalPage() {
  if (!await platformPageSession()) redirect("/dashboard")
  const events = await readJournal()
  return (
    <section className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold">Журнал</h1>
      <p className="mt-1 text-sm text-muted-foreground">Последние 200 записей, время по Баку. Записи нельзя изменить или удалить.</p>
      {events.length === 0 ? <p className="mt-6 text-muted-foreground">Пока пусто.</p> : (
        <ul className="mt-5 divide-y divide-border rounded-xl border border-border bg-card">
          {events.map((event) => (
            <li key={event.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3">
              <time dateTime={event.at} className="w-28 shrink-0 text-sm tabular-nums text-muted-foreground">{when.format(new Date(event.at))}</time>
              <span className={`min-w-0 flex-1 basis-56 ${event.alarming ? "font-semibold text-red-700 dark:text-red-300" : "font-medium"}`}>{event.text}</span>
              <span className="text-sm text-muted-foreground">{event.from}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
