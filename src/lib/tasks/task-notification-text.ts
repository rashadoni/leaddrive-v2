import { defaultLocale, locales, type Locale } from "@/i18n/routing"

// What the bell (and its push) says about a task. Until 2026-11-09 these were
// fixed strings — «New Task» / «Task created: …» and «Task Completed» in
// English, «Вам назначена задача» in Russian — so an Azerbaijani screen showed
// English pop-ups (found while recording the Boards video guide).
//
// The language is the recipient's own (User.preferredLanguage); most people
// never set one (46 of 51 in the two live tenants on 2026-11-09), so next comes
// the language of the person who acted — the screen they acted in, which in a
// tenant is its working language — and only then the app default.

export type TaskNotificationKind = "created" | "assigned" | "completed" | "reminder"

const TEXT: Record<Locale, {
  title: Record<TaskNotificationKind, string>
  created: (title: string) => string
  completed: (title: string) => string
  urgent: Record<"urgent" | "critical", string>
}> = {
  az: {
    title: { created: "Yeni tapşırıq", assigned: "Sizə tapşırıq təyin olundu", completed: "Tapşırıq tamamlandı", reminder: "Xatırlatma" },
    created: (title) => `Tapşırıq yaradıldı: «${title}»`,
    completed: (title) => `Tamamlandı: «${title}»`,
    urgent: { urgent: "Təcili", critical: "Kritik" },
  },
  ru: {
    title: { created: "Новая задача", assigned: "Вам назначена задача", completed: "Задача выполнена", reminder: "Напоминание" },
    created: (title) => `Создана задача: «${title}»`,
    completed: (title) => `Выполнена: «${title}»`,
    urgent: { urgent: "Срочно", critical: "Критично" },
  },
  en: {
    title: { created: "New task", assigned: "A task was assigned to you", completed: "Task completed", reminder: "Reminder" },
    created: (title) => `Task created: "${title}"`,
    completed: (title) => `Completed: "${title}"`,
    urgent: { urgent: "Urgent", critical: "Critical" },
  },
}

const known = (value: string | null | undefined): value is Locale => locales.includes(value as Locale)

/** Recipient's language, else the actor's screen language, else the app default. */
export function taskNotificationLocale(recipientLanguage?: string | null, actorLocale?: string | null): Locale {
  if (known(recipientLanguage)) return recipientLanguage
  if (known(actorLocale)) return actorLocale
  return defaultLocale
}

export function taskNotificationText(
  kind: TaskNotificationKind,
  locale: Locale,
  task: { title: string; priority?: string | null },
): { title: string; message: string } {
  const text = TEXT[locale]
  if (kind === "assigned") return { title: text.title.assigned, message: task.title }
  if (kind === "reminder") return { title: text.title.reminder, message: task.title }
  if (kind === "completed") return { title: text.title.completed, message: text.completed(task.title) }
  const urgency = task.priority === "urgent" || task.priority === "critical" ? text.urgent[task.priority] : null
  return { title: text.title.created, message: `${text.created(task.title)}${urgency ? ` (${urgency})` : ""}` }
}

// A bell row is written once, in one language — for a task finished by someone
// else, the language of the screen THEY finished it in (Zeytun, 2026-12-03: an
// Azerbaijani screen popped «Задача выполнена» three times). The row carries no
// kind, so the screen recognises the four texts above in any of the three
// languages and says them again in the viewer's own. Anything else is shown as
// written.

function unwrap(template: (title: string) => string, message: string): string | null {
  const [prefix, suffix] = template("\u0000").split("\u0000")
  if (message.length < prefix.length + suffix.length) return null
  if (!message.startsWith(prefix) || !message.endsWith(suffix)) return null
  return message.slice(prefix.length, message.length - suffix.length)
}

export type RecognisedTaskNotification = { kind: TaskNotificationKind; taskTitle: string; priority: string | null }

export function recogniseTaskNotification(title: string, message: string | null | undefined): RecognisedTaskNotification | null {
  const body = message ?? ""
  for (const locale of locales) {
    const text = TEXT[locale]
    if (title === text.title.assigned) return { kind: "assigned", taskTitle: body, priority: null }
    if (title === text.title.reminder) return { kind: "reminder", taskTitle: body, priority: null }
    if (title === text.title.completed) {
      const taskTitle = unwrap(text.completed, body)
      if (taskTitle !== null) return { kind: "completed", taskTitle, priority: null }
    }
    if (title === text.title.created) {
      for (const priority of ["urgent", "critical"] as const) {
        const mark = ` (${text.urgent[priority]})`
        if (body.endsWith(mark)) {
          const taskTitle = unwrap(text.created, body.slice(0, -mark.length))
          if (taskTitle !== null) return { kind: "created", taskTitle, priority }
        }
      }
      const taskTitle = unwrap(text.created, body)
      if (taskTitle !== null) return { kind: "created", taskTitle, priority: null }
    }
  }
  return null
}

/** The row's title and message in the viewer's language, when it is one of the task texts. */
export function localizeTaskNotification(
  row: { title: string; message?: string | null; entityType?: string | null },
  locale: string,
): { title: string; message: string } {
  const message = row.message ?? ""
  if (row.entityType !== "task" || !known(locale)) return { title: row.title, message }
  const found = recogniseTaskNotification(row.title, message)
  if (!found) return { title: row.title, message }
  return taskNotificationText(found.kind, locale, { title: found.taskTitle, priority: found.priority })
}
