"use client"

import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Plus, UserRound, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"

export interface PickedContact {
  id: string
  name: string
}

interface FoundContact extends PickedContact {
  detail: string | null
}

interface ContactPickerProps {
  id?: string
  orgId?: string | null
  selected: PickedContact | null
  onSelect: (contact: PickedContact | null) => void
  /** The company the contact is picked for: its own people stand first, and a person made here becomes one of them. */
  companyId?: string | null
  disabled?: boolean
  autoFocus?: boolean
}

/**
 * A contact field that finds the person or makes the card on the spot — the pair of `CompanyPicker`
 * (owner 2026-12-14: «чтоб я не бегал между разделами»). The deal's contact used to be a list of the
 * first 200–500 people by name: a new customer's person was not in it, and the way on was through
 * «Контакты». Before a letter is typed the list is the company's own people; typing searches everybody.
 *
 * Making one asks for the name alone (`POST /api/v1/contacts`, the server's own rights): the phone and
 * the e-mail are written on the contact's card, or where the quote is sent.
 */
export function ContactPicker({ id, orgId, selected, onSelect, companyId, disabled, autoFocus }: ContactPickerProps) {
  const t = useTranslations("contactPicker")
  const [text, setText] = useState("")
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<FoundContact[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState("")
  const seq = useRef(0)
  const typed = text.trim()

  // A form that knows only the id of its contact passes an empty name: the card names it.
  const [resolved, setResolved] = useState<PickedContact | null>(null)
  const unnamedId = selected && !selected.name ? selected.id : null
  useEffect(() => {
    if (!unnamedId) return
    let live = true
    fetch(`/api/v1/contacts/${encodeURIComponent(unnamedId)}`, { headers: orgId ? { "x-organization-id": String(orgId) } : {} })
      .then(async (res) => (res.ok ? res.json() : null))
      .then((body) => { if (live && body?.data?.id) setResolved({ id: body.data.id, name: body.data.fullName ?? "" }) })
      .catch(() => {})
    return () => { live = false }
  }, [unnamedId, orgId])

  const choose = (contact: PickedContact) => {
    setText("")
    setOpen(false)
    onSelect({ id: contact.id, name: contact.name })
  }

  const searching = !selected && (open || Boolean(typed))
  useEffect(() => {
    if (!searching) return
    const mine = ++seq.current
    setLoading(true)
    const read = async (params: Record<string, string>): Promise<FoundContact[]> => {
      const query = new URLSearchParams({ view: "list", limit: "8", ...params })
      const res = await fetch(`/api/v1/contacts?${query.toString()}`, { headers: orgId ? { "x-organization-id": String(orgId) } : {} })
      const body = await res.json().catch(() => null)
      const rows: Array<{ id: string; fullName: string; position?: string | null; company?: { name?: string } | null }> = res.ok && Array.isArray(body?.data?.contacts) ? body.data.contacts : []
      return rows.map((row) => ({ id: row.id, name: row.fullName, detail: row.company?.name || row.position || null }))
    }
    const timer = setTimeout(async () => {
      try {
        let rows = typed ? await read({ search: typed }) : companyId ? await read({ companyId }) : []
        // A company with nobody on it yet, or no company: the list is everybody's, not empty.
        if (!typed && rows.length === 0) rows = await read({})
        if (mine === seq.current) setFound(rows)
      } catch {
        if (mine === seq.current) setFound([])
      } finally {
        if (mine === seq.current) setLoading(false)
      }
    }, 250)
    return () => clearTimeout(timer)
  }, [searching, typed, companyId, orgId])

  const create = async () => {
    setCreating(true)
    setError("")
    try {
      const res = await fetch("/api/v1/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {}) },
        body: JSON.stringify({ fullName: typed, ...(companyId ? { companyId } : {}) }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.data?.id) {
        setError(res.status === 403 ? t("createForbidden") : t("createFailed"))
        return
      }
      choose({ id: body.data.id, name: body.data.fullName ?? typed })
    } catch {
      setError(t("createFailed"))
    } finally {
      setCreating(false)
    }
  }

  if (selected) {
    return (
      <div className="flex h-9 items-center gap-2 rounded-md border border-input bg-muted/40 px-3 text-sm" data-testid="contact-picker-selected">
        <UserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{selected.name || (resolved?.id === selected.id && resolved.name) || "…"}</span>
        {!disabled && (
          <button type="button" className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" title={t("change")} aria-label={t("change")} onClick={() => onSelect(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    )
  }

  // Two people may share a name, so «create» stays on offer under a person found by exactly that name.
  const offerCreate = Boolean(typed) && !loading && !disabled
  const createLabel = creating ? t("creating") : t("create", { name: typed })

  return (
    <div>
      <Input
        id={id}
        value={text}
        disabled={disabled}
        autoFocus={autoFocus}
        placeholder={t("placeholder")}
        autoComplete={NO_AUTOFILL}
        onChange={(event) => { setText(event.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          // Enter answers the list; it does not save the form around the field.
          if (event.key !== "Enter" || !typed) return
          event.preventDefault()
          if (offerCreate && found.length === 0 && !creating) void create()
        }}
      />
      {open && (
        <div className="mt-1 max-h-48 overflow-y-auto rounded-md border border-border bg-background shadow-sm" data-testid="contact-picker-list">
          {found.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{loading ? t("searching") : typed ? t("noMatches") : t("nobody")}</p>
          ) : found.map((contact) => (
            <button
              key={contact.id}
              type="button"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
              data-testid="contact-picker-option"
              // mousedown, not click: the field's blur would close the list before the click lands.
              onMouseDown={(event) => { event.preventDefault(); choose(contact) }}
            >
              <UserRound className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{contact.name}</span>
              {contact.detail && <span className="max-w-[45%] shrink-0 truncate text-xs text-muted-foreground">{contact.detail}</span>}
            </button>
          ))}
          {offerCreate ? (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-border px-3 py-1.5 text-left text-sm font-medium text-primary hover:bg-muted"
              data-testid="contact-picker-create"
              disabled={creating}
              onMouseDown={(event) => { event.preventDefault(); void create() }}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{createLabel}</span>
            </button>
          ) : !typed && (
            <p className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground">
              <Plus className="h-3.5 w-3.5 shrink-0" />
              {t("createHint")}
            </p>
          )}
        </div>
      )}
      {error && <p className="mt-1 text-xs text-red-600" role="alert">{error}</p>}
      {!open && typed && <p className="mt-1 text-xs text-muted-foreground">{t("notChosen")}</p>}
      {!open && offerCreate && (
        <Button type="button" size="sm" variant="outline" className="mt-1.5 h-auto min-h-8 max-w-full gap-1.5 whitespace-normal py-1 text-left" data-testid="contact-picker-create" disabled={creating} onClick={() => void create()}>
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">{createLabel}</span>
        </Button>
      )}
    </div>
  )
}
