"use client"

import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Building2, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { nameQuoted } from "@/lib/name-in-quotes"

export interface PickedCompany {
  id: string
  name: string
}

interface FoundCompany extends PickedCompany {
  city?: string | null
}

/** The chosen company's card as `GET /api/v1/companies/[id]` gives it — fields the reader may not see are left out. */
export type PickedCompanyCard = PickedCompany & { voen?: string | null } & Record<string, unknown>

interface CompanyPickerProps {
  id?: string
  orgId?: string | null
  /** The company card chosen, or null while only a name is typed. */
  selected: PickedCompany | null
  onSelect: (company: PickedCompany | null) => void
  /** The typed text: the company's name when no card is chosen. */
  text: string
  onTextChange: (text: string) => void
  placeholder?: string
  disabled?: boolean
  /** What a typed name with no card chosen will become; default «not linked to a card». */
  unlinkedHint?: string
  /**
   * Offer «Создать компанию «…»» for a typed name that no company has: the company is made
   * (`POST /api/v1/companies`, the server's own rights) and chosen. The offer stays under the field after
   * the person has left it, and the open list says it can be done before a letter is typed (owner
   * 2026-12-14: «если нет компании в списке, чтоб предлагал создавать там же»).
   */
  allowCreate?: boolean
  /**
   * The chosen company's card, read after a pick or a create — for forms that fill from it (the buyer's
   * VÖEN of an invoice or a quote). Not called for the company the form opens with.
   */
  onDetails?: (card: PickedCompanyCard) => void
  /**
   * Another route to search (`?search=` → `{ data: { companies } }`) and to create (`POST { name }` → `{ data }`) with:
   * a screen of a module that works without the CRM one cannot ask `/api/v1/companies`.
   */
  source?: string
}

/**
 * A company field that finds the card instead of guessing it from text (owner 2026-12-06: «нет
 * связок»). Typing searches the organization's companies; choosing one links the card, and «×» goes
 * back to typing. Text left without a choice stays a name only — the screen says so.
 *
 * The list is drawn under the field, not floating over it: the field lives inside dialogs whose body
 * scrolls, and a floating list there is cut by the scroll box.
 */
export function CompanyPicker({ id, orgId, selected, onSelect, text, onTextChange, placeholder, disabled, unlinkedHint, allowCreate, onDetails, source }: CompanyPickerProps) {
  const t = useTranslations("companyPicker")
  const [open, setOpen] = useState(false)
  const [found, setFound] = useState<FoundCompany[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState("")
  const seq = useRef(0)
  // A form that knows only the id of its company (a ticket, an invoice) passes an empty name: the card names it.
  const [resolved, setResolved] = useState<PickedCompany | null>(null)
  const headers = (): Record<string, string> => (orgId ? { "x-organization-id": String(orgId) } : {})
  const readCard = async (companyId: string): Promise<PickedCompanyCard | null> => {
    try {
      const res = await fetch(`/api/v1/companies/${encodeURIComponent(companyId)}`, { headers: headers() })
      const body = await res.json().catch(() => null)
      return res.ok && body?.data?.id ? (body.data as PickedCompanyCard) : null
    } catch {
      return null
    }
  }
  const choose = (company: PickedCompany) => {
    onSelect(company)
    onTextChange(company.name)
    setOpen(false)
    if (onDetails) void readCard(company.id).then((card) => { if (card) onDetails(card) })
  }

  const unnamedId = selected && !selected.name ? selected.id : null
  useEffect(() => {
    if (!unnamedId || resolved?.id === unnamedId) return
    let live = true
    void readCard(unnamedId).then((card) => { if (live && card) setResolved({ id: card.id, name: card.name }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unnamedId, orgId])

  const create = async (name: string) => {
    setCreating(true)
    setCreateError("")
    try {
      const res = await fetch(source ?? "/api/v1/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(orgId ? { "x-organization-id": String(orgId) } : {}) },
        body: JSON.stringify({ name }),
      })
      const body = await res.json().catch(() => null)
      if (!res.ok || !body?.data?.id) {
        setCreateError(res.status === 403 ? t("createForbidden") : t("createFailed"))
        return
      }
      choose({ id: body.data.id, name: body.data.name ?? name })
    } catch {
      setCreateError(t("createFailed"))
    } finally {
      setCreating(false)
    }
  }

  // With «create» the search runs to its end after the field is left too: whether to offer a new company
  // is known only once the typed name has been looked for.
  const searching = !selected && (open || Boolean(allowCreate && text.trim()))
  useEffect(() => {
    if (!searching) return
    const mine = ++seq.current
    setLoading(true)
    const timer = setTimeout(() => {
      // Every category: the list endpoint without one hides partners and suppliers (they have their own
      // screens), and a contact or deal at a partner is ordinary.
      const q = new URLSearchParams({ view: "list", limit: "8", category: "all" })
      if (text.trim()) q.set("search", text.trim())
      fetch(`${source ?? "/api/v1/companies"}?${q.toString()}`, { headers: orgId ? { "x-organization-id": String(orgId) } : {} })
        .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
        .then(({ ok, body }) => {
          if (mine !== seq.current) return
          const rows: FoundCompany[] = ok && Array.isArray(body?.data?.companies) ? body.data.companies : []
          setFound(rows.map((row) => ({ id: row.id, name: row.name, city: row.city ?? null })))
        })
        .catch(() => { if (mine === seq.current) setFound([]) })
        .finally(() => { if (mine === seq.current) setLoading(false) })
    }, 250)
    return () => clearTimeout(timer)
  }, [searching, text, orgId, source])

  if (selected) {
    const shownName = selected.name || (resolved?.id === selected.id ? resolved.name : "…")
    return (
      <div
        className="flex h-9 items-center gap-2 rounded-md border border-input bg-muted/40 px-3 text-sm"
        data-testid="company-picker-selected"
      >
        <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium">{shownName}</span>
        {!disabled && (
          <button
            type="button"
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            title={t("change")}
            aria-label={t("change")}
            onClick={() => { onTextChange(selected.name || (resolved?.id === selected.id ? resolved.name : "")); onSelect(null); setOpen(true) }}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    )
  }

  const typed = text.trim()
  const exact = found.find((company) => company.name.trim().toLowerCase() === typed.toLowerCase())
  const offerCreate = Boolean(allowCreate && typed && !exact && !loading && !disabled)
  const createLabel = creating ? t("creating") : t("create", { name: typed, quoted: nameQuoted(typed) })

  return (
    <div>
      <Input
        id={id}
        value={text}
        disabled={disabled}
        placeholder={placeholder ?? t("placeholder")}
        // «off» is not enough here: Chrome lays its saved addresses over the list.
        autoComplete={NO_AUTOFILL}
        onChange={(event) => { onTextChange(event.target.value); setOpen(true) }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          // Enter answers the list; it does not save the form with the company half chosen.
          if (event.key !== "Enter" || !open || !typed || (!allowCreate && !exact)) return
          event.preventDefault()
          if (exact && !loading) choose({ id: exact.id, name: exact.name })
          else if (offerCreate && found.length === 0 && !creating) void create(typed)
        }}
      />
      {open && (
        <div className="mt-1 max-h-48 overflow-y-auto rounded-md border border-border bg-background shadow-sm" data-testid="company-picker-list">
          {loading && found.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{t("searching")}</p>
          ) : found.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">{typed ? (allowCreate ? t("noMatchesCreate") : t("noMatches")) : t("noCompanies")}</p>
          ) : (
            found.map((company) => (
              <button
                key={company.id}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                data-testid="company-picker-option"
                // mousedown, not click: the field's blur would close the list before the click lands.
                onMouseDown={(event) => {
                  event.preventDefault()
                  choose({ id: company.id, name: company.name })
                }}
              >
                <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{company.name}</span>
                {company.city && <span className="shrink-0 text-xs text-muted-foreground">{company.city}</span>}
              </button>
            ))
          )}
          {offerCreate && (
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-border px-3 py-1.5 text-left text-sm font-medium text-primary hover:bg-muted"
              data-testid="company-picker-create"
              disabled={creating}
              onMouseDown={(event) => { event.preventDefault(); void create(typed) }}
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{createLabel}</span>
            </button>
          )}
          {allowCreate && !typed && (
            <p className="flex items-center gap-2 border-t border-border px-3 py-2 text-xs text-muted-foreground" data-testid="company-picker-create-hint">
              <Plus className="h-3.5 w-3.5 shrink-0" />
              {t("createHint")}
            </p>
          )}
        </div>
      )}
      {createError && <p className="mt-1 text-xs text-red-600" role="alert">{createError}</p>}
      {typed && !open && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="company-picker-unlinked">
          {exact ? t("sameNameExists", { name: exact.name, quoted: nameQuoted(exact.name) }) : unlinkedHint ?? (allowCreate ? t("notChosen") : t("notLinked"))}
        </p>
      )}
      {!open && offerCreate && (
        <Button type="button" size="sm" variant="outline" className="mt-1.5 h-auto min-h-8 max-w-full gap-1.5 whitespace-normal py-1 text-left" data-testid="company-picker-create" disabled={creating} onClick={() => void create(typed)}>
          <Plus className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">{createLabel}</span>
        </Button>
      )}
    </div>
  )
}
