"use client"

/**
 * «Ad günləri» over the client list — owner 2026-12-13 («завтра, если, например, поздравить»), mockup
 * «Давай». Who has a birthday within a week, and «Təbrik et»: WhatsApp opens with the organisation's own
 * text and the client's name in it; a person presses send. The press is kept, so two colleagues do not
 * wish the same client twice. Nothing is drawn until somebody's birthday is known.
 */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { Cake, Check, MessageCircle, PencilLine } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CrmSection } from "@/components/ui/crm-section"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { birthdayText } from "@/lib/contacts/birthday"
import { GREETING_MAX, GREETING_NAME, birthdayGreeting, greetingLink } from "@/lib/booking/birthday-greeting"
import type { BookingBirthday } from "@/lib/booking/birthdays"
import { avatarStyle, initials } from "./booking-client-face"

interface Board {
  items: BookingBirthday[]
  known: boolean
  text: string
  textIsDefault: boolean
  mayEditText: boolean
}

const BOARD_URL = "/api/v1/bookings/clients/birthdays"
export const BIRTHDAYS_KEY = ["booking-birthdays"]
const FIRST_SHOWN = 4

async function boardOf(response: Response): Promise<Board> {
  const body = await response.json().catch(() => null) as { data?: Board } | null
  if (!response.ok || !body?.data) throw new Error(String(response.status))
  return body.data
}

export function BookingBirthdays({ onOpen }: { onOpen: (client: { type: "contact"; id: string }) => void }) {
  const t = useTranslations("booking")
  const locale = useLocale()
  const queryClient = useQueryClient()
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState(false)
  const board = useQuery({ queryKey: BIRTHDAYS_KEY, retry: false, queryFn: ({ signal }) => fetch(BOARD_URL, { signal, cache: "no-store" }).then(boardOf) })
  if (!board.data?.known) return null
  const { items, text, mayEditText } = board.data
  const shown = all ? items : items.slice(0, FIRST_SHOWN)

  async function mark(item: BookingBirthday, greeted: boolean) {
    const put = (greetedAt: string | null) => queryClient.setQueryData<Board>(BIRTHDAYS_KEY, (current) => current && { ...current, items: current.items.map((row) => row.id === item.id ? { ...row, greetedAt } : row) })
    put(greeted ? new Date().toISOString() : null)
    const response = await fetch(`/api/v1/bookings/clients/contact/${encodeURIComponent(item.id)}/greet`, { method: greeted ? "POST" : "DELETE" }).catch(() => null)
    if (!response?.ok) { put(item.greetedAt); toast.error(t("birthdaysFailed")) }
  }
  const when = (days: number) => days === 0 ? t("birthdaysToday") : days === 1 ? t("birthdaysTomorrow") : t("birthdaysIn", { count: days })

  return (
    <CrmSection className="p-0 sm:p-0" data-testid="booking-birthdays" aria-label={t("birthdaysTitle")}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Cake aria-hidden="true" className="h-4 w-4 text-primary" />{t("birthdaysTitle")}<span className="font-normal text-muted-foreground">· {t("birthdaysDays")}</span></h2>
        {mayEditText ? <Button variant="ghost" size="sm" onClick={() => setEditing(true)}><PencilLine aria-hidden="true" className="h-4 w-4" />{t("birthdaysText")}</Button> : null}
      </div>
      {items.length === 0 ? <p className="px-4 py-4 text-sm text-muted-foreground">{t("birthdaysNone")}</p> : (
        <ul className="divide-y divide-border">
          {shown.map((item) => {
            const link = greetingLink(item.phone, birthdayGreeting(text, item.name))
            return (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="booking-birthday">
                <button type="button" onClick={() => onOpen({ type: "contact", id: item.id })} className="flex min-w-0 flex-1 basis-52 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${avatarStyle(item.id)}`}>{initials(item.name)}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{item.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{birthdayText({ day: item.day, month: item.month, year: null }, locale)}{item.turns ? ` · ${t("birthdaysTurns", { age: item.turns })}` : ""}</span>
                  </span>
                </button>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${item.inDays <= 1 ? "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300" : "bg-muted text-muted-foreground"}`}>{when(item.inDays)}</span>
                {item.greetedAt ? (
                  <span className="flex items-center gap-2 text-sm">
                    <span className="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"><Check aria-hidden="true" className="h-4 w-4" />{t("birthdaysGreeted")}</span>
                    <Button variant="ghost" size="sm" onClick={() => void mark(item, false)}>{t("birthdaysUndo")}</Button>
                  </span>
                ) : link ? (
                  <Button variant="outline" size="sm" asChild><a href={link} target="_blank" rel="noopener noreferrer" onClick={() => void mark(item, true)}><MessageCircle aria-hidden="true" className="h-4 w-4" />{t("birthdaysGreet")}</a></Button>
                ) : <span className="text-xs text-muted-foreground">{t("birthdaysNoPhone")}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {items.length > FIRST_SHOWN && !all ? <div className="border-t border-border px-4 py-2"><Button variant="ghost" size="sm" onClick={() => setAll(true)}>{t("birthdaysAll", { count: items.length })}</Button></div> : null}
      {editing ? <GreetingDialog board={board.data} onClose={() => setEditing(false)} onSaved={(next) => { queryClient.setQueryData(BIRTHDAYS_KEY, next); setEditing(false); toast.success(t("birthdaysTextSaved")) }} /> : null}
    </CrmSection>
  )
}

function GreetingDialog({ board, onClose, onSaved }: { board: Board; onClose: () => void; onSaved: (next: Board) => void }) {
  const t = useTranslations("booking")
  // In the field the client's name is words in brackets, not the code it is stored as.
  const nameMark = `[${t("birthdaysInsertName")}]`
  const stored = (written: string) => written.split(nameMark).join(GREETING_NAME)
  const [text, setText] = useState(() => board.text.split(GREETING_NAME).join(nameMark))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  /** An unchanged standard text stays the standard one; an empty field brings it back. */
  async function save(written: string) {
    const value = stored(written).trim()
    if (board.textIsDefault && value === board.text) { onClose(); return }
    setBusy(true); setFailed(false)
    try {
      onSaved(await fetch(BOARD_URL, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: value }) }).then(boardOf))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  function insertName() {
    const field = document.getElementById("booking-greeting-text") as HTMLTextAreaElement | null
    const at = field?.selectionStart ?? text.length, to = field?.selectionEnd ?? at
    setText(`${text.slice(0, at)}${nameMark}${text.slice(to)}`)
    field?.focus()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <form onSubmit={(event) => { event.preventDefault(); void save(text) }}>
        <DialogHeader>
          <DialogTitle>{t("birthdaysText")}</DialogTitle>
          <DialogDescription>{t("birthdaysTextHint")}</DialogDescription>
        </DialogHeader>
        <DialogContent>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="booking-greeting-text">{t("birthdaysTextLabel")}</Label>
                <Button type="button" variant="outline" size="sm" onClick={insertName}>+ {t("birthdaysInsertName")}</Button>
              </div>
              <Textarea id="booking-greeting-text" rows={4} maxLength={GREETING_MAX - 60} value={text} onChange={(event) => setText(event.target.value)} />
            </div>
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{t("birthdaysPreview")}</p>
              <p data-testid="booking-greeting-preview" className="whitespace-pre-line break-words rounded-xl rounded-tl-sm bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-950 dark:bg-emerald-950/50 dark:text-emerald-100">{birthdayGreeting(stored(text), board.items[0]?.name ?? t("birthdaysSample")) || "—"}</p>
            </div>
            {failed ? <p role="alert" className="text-sm text-destructive">{t("birthdaysFailed")}</p> : null}
          </div>
        </DialogContent>
        <DialogFooter>
          {board.textIsDefault ? null : <Button type="button" variant="ghost" disabled={busy} onClick={() => void save("")}>{t("birthdaysTextReset")}</Button>}
          <Button type="button" variant="outline" onClick={onClose}>{t("clientsCancel")}</Button>
          <Button type="submit" disabled={busy}>{t("birthdaysTextSave")}</Button>
        </DialogFooter>
      </form>
    </Dialog>
  )
}
