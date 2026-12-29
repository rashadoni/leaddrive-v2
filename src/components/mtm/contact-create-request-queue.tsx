"use client"

import { useCallback, useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { AlertTriangle, Check, Pencil, RefreshCw, UserPlus, X } from "lucide-react"
import { RequestEditForm, sendRequestEdit } from "@/components/mtm/request-edit-form"
import { toast } from "sonner"
import { Badge } from "@/components/mtm/mtm-badge"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"

type DoctorMatch = {
  id: string
  displayName: string
  specialtyName?: string | null
  phone?: string | null
  exact: boolean
  reasons?: string[]
  clinics?: string[]
  agents?: string[]
}

type RequestRow = {
  id: string
  displayName: string
  specialtyName?: string | null
  phone?: string | null
  clinicName: string
  address?: string | null
  notes?: string | null
  updatedAt?: string
  duplicateSnapshot?: Array<{ id: string; displayName: string; exact: boolean; reasons: string[] }> | null
  /** The doctors of the base as it is now (GET and a refused approval). */
  matches?: DoctorMatch[]
  /** The doctor of the base the agent said this is (2026-12-29). */
  existingContactId?: string | null
  requestedByAgent: { id: string; name: string }
}

const COPY = {
  ru: { waitingOne: "Новый врач от агента ждёт решения", waitingMany: "Новые врачи от агентов ждут решения", andMore: "и ещё {count}", review: "Рассмотреть", collapse: "Свернуть", title: "Заявки на новых врачей", hint: "Врач уже в работе у агента. Проверьте возможные дубли: одобрение снимет пометку «на проверке», отказ уберёт врача из списков (визиты останутся).", agentPicked: "Агент выбрал его из базы", empty: "Новых заявок нет.", refresh: "Обновить", approve: "Одобрить", reject: "Отклонить", comment: "Комментарий к решению", from: "Агент", failed: "Не удалось выполнить действие", approved: "Врач подтверждён", rejected: "Заявка отклонена", inBase: "Этот врач уже есть в базе", inBaseHint: "Если это он — агент получит врача, а клиника станет его местом работы. Второго врача не будет.", similar: "Похожий врач в базе", worksAt: "Работает", hasAgents: "Агенты", noAgent: "нет агента", sameOne: "Это он — привязать к агенту", otherOne: "Другой врач — создать нового", linked: "Агент привязан к врачу из базы", middleName: "Отчество", middleNameHint: "В базе есть врач с тем же именем. Напишите отчество нового врача, чтобы их различать, — например «Али гызы».", create: "Создать врача", refusals: { MTM_CONTACT_CREATE_MIDDLE_NAME_REQUIRED: "Напишите отчество нового врача: врач с тем же именем уже есть.", MTM_CONTACT_CREATE_SAME_FULL_NAME: "Врач с тем же именем и отчеством уже есть в базе.", MTM_CONTACT_CREATE_DUPLICATE: "Этот врач уже есть в базе — выберите ниже, тот ли это врач.", MTM_CONTACT_CREATE_MATCH_GONE: "Врача из базы уже нет среди совпадений. Обновите список.", MTM_CONTACT_CREATE_ALREADY_DECIDED: "По заявке уже решили.", MTM_CONTACT_CREATE_CONFLICT: "Заявку сейчас решает кто-то другой. Обновите список.", MTM_WORKPLACE_REFERENCE_INVALID: "Клиники, которую выбрал агент, больше нет.", MTM_SELF_REVIEW_DENIED: "Свою заявку решать нельзя." } },
  az: { waitingOne: "Agentdən yeni həkim qərar gözləyir", waitingMany: "Agentlərdən yeni həkimlər qərar gözləyir", andMore: "və daha {count}", review: "Nəzərdən keçir", collapse: "Yığ", title: "Yeni həkim sorğuları", hint: "Həkim artıq agentin işindədir. Mümkün dubları yoxlayın: təsdiq «yoxlanılır» qeydini götürəcək, rədd həkimi siyahılardan çıxaracaq (vizitlər qalacaq).", agentPicked: "Agent bunu bazadan seçib", empty: "Yeni sorğu yoxdur.", refresh: "Yenilə", approve: "Təsdiq et", reject: "Rədd et", comment: "Qərar şərhi", from: "Agent", failed: "Əməliyyat alınmadı", approved: "Həkim təsdiqləndi", rejected: "Sorğu rədd edildi", inBase: "Bu həkim bazada artıq var", inBaseHint: "Odursa — həkim agentə bağlanacaq, klinika onun iş yeri olacaq. İkinci həkim yaranmayacaq.", similar: "Bazada oxşar həkim", worksAt: "İşləyir", hasAgents: "Agentlər", noAgent: "agent yoxdur", sameOne: "Bu odur — agentə bağla", otherOne: "Başqa həkimdir — yenisini yarat", linked: "Agent bazadakı həkimə bağlandı", middleName: "Ata adı", middleNameHint: "Bazada eyni adlı həkim var. Fərqlənsin deyə yeni həkimin ata adını yazın — məsələn, «Əli qızı».", create: "Həkimi yarat", refusals: { MTM_CONTACT_CREATE_MIDDLE_NAME_REQUIRED: "Yeni həkimin ata adını yazın: eyni adlı həkim artıq var.", MTM_CONTACT_CREATE_SAME_FULL_NAME: "Eyni ad və ata adı ilə həkim bazada artıq var.", MTM_CONTACT_CREATE_DUPLICATE: "Bu həkim bazada artıq var — aşağıda onun olub-olmadığını seçin.", MTM_CONTACT_CREATE_MATCH_GONE: "Bazadakı həkim artıq uyğun gəlmir. Siyahını yeniləyin.", MTM_CONTACT_CREATE_ALREADY_DECIDED: "Bu sorğu artıq həll olunub.", MTM_CONTACT_CREATE_CONFLICT: "Sorğunu indi başqası həll edir. Siyahını yeniləyin.", MTM_WORKPLACE_REFERENCE_INVALID: "Agentin seçdiyi klinika artıq yoxdur.", MTM_SELF_REVIEW_DENIED: "Öz sorğunuzu həll edə bilməzsiniz." } },
  en: { waitingOne: "A new doctor from an agent awaits a decision", waitingMany: "New doctors from agents await a decision", andMore: "and {count} more", review: "Review", collapse: "Collapse", title: "New doctor requests", hint: "The agent already works with the doctor. Review possible duplicates: approval removes the «being checked» mark, rejection takes the doctor off the lists (the visits stay).", agentPicked: "The agent picked this one from the base", empty: "No new requests.", refresh: "Refresh", approve: "Approve", reject: "Reject", comment: "Decision comment", from: "Agent", failed: "The action failed", approved: "Doctor approved", rejected: "Request rejected", inBase: "This doctor is already in the base", inBaseHint: "If it is them, the agent gets the doctor and the clinic becomes their workplace. No second doctor is made.", similar: "A similar doctor in the base", worksAt: "Works at", hasAgents: "Agents", noAgent: "no agent", sameOne: "It is them — attach to the agent", otherOne: "Another doctor — create a new one", linked: "The agent is attached to the doctor of the base", middleName: "Patronymic", middleNameHint: "A doctor of the same name is in the base. Write the new doctor's patronymic to tell them apart — for example «Əli qızı».", create: "Create the doctor", refusals: { MTM_CONTACT_CREATE_MIDDLE_NAME_REQUIRED: "Write the new doctor's patronymic: a doctor of the same name already exists.", MTM_CONTACT_CREATE_SAME_FULL_NAME: "A doctor of the same name and patronymic is already in the base.", MTM_CONTACT_CREATE_DUPLICATE: "This doctor is already in the base — choose below whether it is them.", MTM_CONTACT_CREATE_MATCH_GONE: "The doctor of the base no longer matches. Refresh the list.", MTM_CONTACT_CREATE_ALREADY_DECIDED: "The request has already been decided.", MTM_CONTACT_CREATE_CONFLICT: "Someone else is deciding the request right now. Refresh the list.", MTM_WORKPLACE_REFERENCE_INVALID: "The clinic the agent picked no longer exists.", MTM_SELF_REVIEW_DENIED: "You cannot decide your own request." } },
} as const

function language(value: string): keyof typeof COPY {
  if (value.startsWith("az")) return "az"
  if (value.startsWith("en")) return "en"
  return "ru"
}

/**
 * `openOnArrival`: the address asked for the requests (the Panel's «Sorğuya
 * bax», see src/lib/mtm/contact-create-request-link.ts), so the cards stand
 * open from the start instead of behind «Nəzərdən keçir».
 */
export function ContactCreateRequestQueue({ openOnArrival = false, only, onDecided, onEdited }: {
  openOnArrival?: boolean
  /** A correction saved — «Sorğular» reads its list again, so the line names the corrected doctor. */
  onEdited?: () => void
  /** One request alone, without the banner — «Sorğular» shows it beside its list (owner 2026-12-28). */
  only?: string
  onDecided?: () => void
} = {}) {
  const copy = COPY[language(useLocale())]
  const te = useTranslations("mtmRequestEdit")
  // «Düzəliş et»: the card whose request the manager is correcting (Zeytun 2026-12-29).
  const [editing, setEditing] = useState<string | null>(null)
  const [rows, setRows] = useState<RequestRow[]>([])
  const [comments, setComments] = useState<Record<string, string>>({})
  // «Başqa həkimdir» opens the patronymic field first (owner 2026-12-24).
  const [patronymics, setPatronymics] = useState<Record<string, string>>({})
  const [askingPatronymic, setAskingPatronymic] = useState<Record<string, boolean>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState(openOnArrival)
  // A link followed while this page is already on screen asks again.
  useEffect(() => { if (openOnArrival) setOpen(true) }, [openOnArrival])

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch("/api/v1/mtm/contact-create-requests", { headers: { Accept: "application/json" } })
      const body = await response.json().catch(() => null)
      // The queue belongs to whoever may decide the requests. A field agent, or
      // a login without an employee card, is refused it — which is not an error
      // on their Clients screen: they simply have no queue. This used to raise a
      // red "Forbidden" toast on every visit.
      if (response.status === 403) {
        setRows([])
        return
      }
      if (!response.ok || !body?.success) throw new Error(body?.error || copy.failed)
      setRows(Array.isArray(body.data?.requests) ? body.data.requests : [])
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.failed)
    } finally {
      setLoading(false)
    }
  }, [copy.failed])

  useEffect(() => { void load() }, [load])

  const refusalText = (code: unknown): string =>
    (typeof code === "string" && (copy.refusals as Record<string, string>)[code]) || copy.failed

  const decide = async (
    id: string,
    decision: "APPROVED" | "REJECTED",
    choice: { existingContactId?: string; newDoctor?: boolean; middleName?: string } = {},
  ) => {
    setBusy(id)
    try {
      const response = await fetch(`/api/v1/mtm/contact-create-requests/${id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, comment: comments[id]?.trim() || null, ...choice }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body?.success) {
        // The base got the doctor after the card was loaded: the card shows
        // them now, with the choice, instead of a refusal and nothing to do.
        if (body?.code === "MTM_CONTACT_CREATE_DUPLICATE" && Array.isArray(body.duplicateCandidates)) {
          setRows((current) => current.map((row) => (row.id === id ? { ...row, matches: body.duplicateCandidates } : row)))
        }
        throw new Error(refusalText(body?.code))
      }
      toast.success(decision === "REJECTED" ? copy.rejected : choice.existingContactId ? copy.linked : copy.approved)
      setRows((current) => current.filter((row) => row.id !== id))
      onDecided?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : copy.failed)
    } finally {
      setBusy(null)
    }
  }

  const card = (row: RequestRow) => {
    const matches = Array.isArray(row.matches) ? row.matches : []
    const inBase = matches.some((match) => match.exact)
    return (
      <article key={row.id} data-testid={`mtm-contact-request-${row.id}`} className="rounded-lg border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 className="font-semibold">{row.displayName}</h3><p className="text-sm text-muted-foreground">{[row.specialtyName, row.phone].filter(Boolean).join(" · ") || "—"}</p></div>
          <Badge variant="outline">{copy.from}: {row.requestedByAgent.name}</Badge>
        </div>
        <div className="mt-3 rounded-md bg-muted/40 p-3 text-sm"><div className="font-medium">{row.clinicName}</div>{row.address ? <div className="text-muted-foreground">{row.address}</div> : null}{row.notes ? <div className="mt-2 text-muted-foreground">{row.notes}</div> : null}</div>
        {editing === row.id ? (
          <RequestEditForm
            testId="mtm-contact-request-edit"
            fields={[
              { key: "displayName", label: te("doctorName"), value: row.displayName, required: true },
              { key: "specialtyName", label: te("specialty"), value: row.specialtyName ?? null },
              { key: "phone", label: te("phone"), value: row.phone ?? null },
              { key: "clinicName", label: te("clinic"), value: row.clinicName, required: true, clinicPicker: true },
              { key: "address", label: te("address"), value: row.address ?? null },
              { key: "notes", label: te("notes"), value: row.notes ?? null, multiline: true },
            ]}
            onCancel={() => setEditing(null)}
            onSave={async (changed) => {
              const result = await sendRequestEdit(`/api/v1/mtm/contact-create-requests/${row.id}/review-edit`, { expectedUpdatedAt: row.updatedAt, ...changed }, te)
              if (result.ok) { setEditing(null); toast.success(te("saved")); await load(); onEdited?.() }
              return result
            }}
          />
        ) : null}
        {matches.length ? (
          <div data-testid="mtm-contact-request-matches" className="mt-3 rounded-md border border-l-4 border-border border-l-amber-500 bg-card p-3 text-sm text-foreground dark:border-l-amber-500">
            <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />{inBase ? copy.inBase : copy.similar}</div>
            {inBase ? <p className="mt-1 text-muted-foreground">{copy.inBaseHint}</p> : null}
            <ul className="mt-2 space-y-2">
              {matches.map((match) => (
                <li key={match.id} className="rounded-md bg-muted/40 p-2">
                  <div className="font-medium">{match.displayName}{match.specialtyName ? <span className="font-normal text-muted-foreground"> · {match.specialtyName}</span> : null}{match.phone ? <span className="font-normal text-muted-foreground"> · {match.phone}</span> : null}</div>
                  {match.id === row.existingContactId ? <div className="font-medium text-primary" data-testid="mtm-contact-request-agent-picked">{copy.agentPicked}</div> : null}
                  {match.clinics?.length ? <div className="text-muted-foreground">{copy.worksAt}: {match.clinics.join(", ")}</div> : null}
                  <div className="text-muted-foreground">{copy.hasAgents}: {match.agents?.length ? match.agents.join(", ") : copy.noAgent}</div>
                  <Button type="button" size="sm" variant="outline" className="mt-2" data-testid="mtm-contact-request-link" onClick={() => void decide(row.id, "APPROVED", { existingContactId: match.id })} disabled={busy === row.id}><Check className="mr-1 h-4 w-4" />{copy.sameOne}</Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <Textarea className="mt-3" rows={2} placeholder={copy.comment} value={comments[row.id] || ""} onChange={(event) => setComments((current) => ({ ...current, [row.id]: event.target.value }))} />
        {inBase && askingPatronymic[row.id] ? (
          <div data-testid="mtm-contact-request-patronymic" className="mt-3 rounded-md border border-border p-3 text-sm">
            <label className="font-medium" htmlFor={`patronymic-${row.id}`}>{copy.middleName}</label>
            <p className="mt-1 text-muted-foreground">{copy.middleNameHint}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                id={`patronymic-${row.id}`}
                data-testid="mtm-contact-request-patronymic-input"
                className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                value={patronymics[row.id] || ""}
                autoFocus
                maxLength={80}
                onChange={(event) => setPatronymics((current) => ({ ...current, [row.id]: event.target.value }))}
              />
              <Button type="button" data-testid="mtm-contact-request-create" disabled={busy === row.id || !(patronymics[row.id] || "").trim()} onClick={() => void decide(row.id, "APPROVED", { newDoctor: true, middleName: (patronymics[row.id] || "").trim() })}><UserPlus className="mr-1 h-4 w-4" />{copy.create}</Button>
            </div>
          </div>
        ) : null}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {editing === row.id || !row.updatedAt ? null : <Button type="button" variant="outline" data-testid="mtm-contact-request-edit-open" onClick={() => setEditing(row.id)} disabled={busy === row.id}><Pencil className="mr-1 h-4 w-4" />{te("open")}</Button>}
          <Button type="button" variant="outline" onClick={() => void decide(row.id, "REJECTED")} disabled={busy === row.id}><X className="mr-1 h-4 w-4" />{copy.reject}</Button>
          {inBase
            ? askingPatronymic[row.id] ? null : <Button type="button" variant="outline" data-testid="mtm-contact-request-new-doctor" onClick={() => setAskingPatronymic((current) => ({ ...current, [row.id]: true }))} disabled={busy === row.id}><UserPlus className="mr-1 h-4 w-4" />{copy.otherOne}</Button>
            : <Button type="button" onClick={() => void decide(row.id, "APPROVED")} disabled={busy === row.id}><Check className="mr-1 h-4 w-4" />{copy.approve}</Button>}
        </div>
      </article>
    )
  }

  if (only) {
    const row = rows.find((item) => item.id === only)
    return row ? <div data-testid="mtm-contact-create-request-only">{card(row)}</div> : null
  }

  // Owner 2026-09-27 («слишком много места занимает»): an empty queue was a
  // whole card saying «Новых запросов нет» above the list. It shows when there
  // is something to decide.
  if (rows.length === 0) return null

  // Owner, 2026-10-16, from a picture: one waiting request was a 400 px card
  // above the list, and the first client stood below the screen. It is one
  // line now — who asks for whom — and «Рассмотреть» opens the cards.
  const first = rows[0]
  const summary = [
    `«${first.displayName}»${first.specialtyName ? `, ${first.specialtyName}` : ""}`,
    first.requestedByAgent.name,
  ].join(" · ")
  return (
    <section data-testid="mtm-contact-create-requests" className="mb-4 space-y-2">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-l-4 border-border border-l-amber-500 bg-card text-foreground dark:border-l-amber-500 px-3 py-2 text-[13px]">
        <span className="flex h-6 min-w-6 items-center justify-center rounded-full border border-zinc-300 px-1.5 text-xs font-bold text-foreground dark:border-zinc-600">{rows.length}</span>
        <span className="min-w-0 flex-1">
          <b className="font-semibold">{rows.length === 1 ? copy.waitingOne : copy.waitingMany}</b>
          {" — "}{summary}{rows.length > 1 ? ` ${copy.andMore.replace("{count}", String(rows.length - 1))}` : ""}
        </span>
        <Button type="button" size="sm" variant="outline" className="min-h-9" aria-expanded={open} data-testid="mtm-contact-create-requests-toggle" onClick={() => setOpen((current) => !current)}>
          {open ? copy.collapse : copy.review}
        </Button>
      </div>
      {open ? (
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-4 sm:p-5">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold"><UserPlus className="h-4 w-4 text-primary" />{copy.title}{rows.length ? <Badge variant="warning">{rows.length}</Badge> : null}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{copy.hint}</p>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={() => void load()} disabled={loading}><RefreshCw className={`mr-1 h-4 w-4 ${loading ? "animate-spin" : ""}`} />{copy.refresh}</Button>
          </div>
          {rows.length === 0 ? <p className="p-5 text-sm text-muted-foreground">{copy.empty}</p> : (
            <div className="grid gap-3 p-4 lg:grid-cols-2 sm:p-5">
              {rows.map(card)}
            </div>
          )}
        </div>
      ) : null}
    </section>
  )
}
