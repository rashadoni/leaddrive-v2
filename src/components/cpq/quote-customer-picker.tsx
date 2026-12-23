"use client"

/**
 * The quote's «Customer» field (owner 2026-12-07: «кп может быть и конкретному человеку и компании так
 * как может запросить физ лицо»): one field that finds companies, people and deals by name, in three
 * named groups. It used to be a deal search under the word «customer» — a person with no deal yet was
 * not in it at all.
 *
 * Under the field stands what was chosen, in words: a company, a person of a company, a private person,
 * a deal. Rules of who a quote may be for — src/lib/cpq/quote-customer.ts; the list —
 * `GET /api/v1/quotes/customers`.
 *
 * Somebody who is not in the CRM yet is made here by name, as a company or as a person (owner 2026-12-14:
 * «чтоб предлагал создавать там же»): the field used to answer «add them in «Contacts» first». The rights
 * are the server's own (`POST /api/v1/companies`, `POST /api/v1/contacts`).
 */
import { useEffect, useRef, useState } from "react"
import { useTranslations } from "next-intl"
import { Building2, Handshake, Plus, User, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { nameQuoted } from "@/lib/name-in-quotes"
import { quoteCustomerRows, type QuoteCustomerChoice, type QuoteCustomerKind, type QuoteCustomerSearch } from "@/lib/cpq/quote-customer"

interface QuoteCustomerPickerProps {
  value: QuoteCustomerChoice | null
  onChange: (choice: QuoteCustomerChoice | null) => void
  disabled?: boolean
  id?: string
}

const ICON: Record<QuoteCustomerKind, typeof User> = { company: Building2, person: User, deal: Handshake }

export function QuoteCustomerPicker({ value, onChange, disabled, id }: QuoteCustomerPickerProps) {
  const t = useTranslations("quoteCustomer")
  const [groups, setGroups] = useState<ReturnType<typeof quoteCustomerRows>>([])
  const [searched, setSearched] = useState(false)
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState("")
  const wrapRef = useRef<HTMLDivElement>(null)
  const seqRef = useRef(0)

  // Asked only while the list is open; a slower answer to an older query is dropped.
  useEffect(() => {
    if (!open) return
    const seq = ++seqRef.current
    const handle = setTimeout(() => {
      fetch(`/api/v1/quotes/customers?q=${encodeURIComponent(query.trim())}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((json: { data?: QuoteCustomerSearch } | null) => {
          if (seq !== seqRef.current) return
          setGroups(json?.data ? quoteCustomerRows(json.data) : [])
          setSearched(true)
        })
        .catch(() => {})
    }, 250)
    return () => clearTimeout(handle)
  }, [query, open])

  useEffect(() => {
    function onDocument(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", onDocument)
    return () => document.removeEventListener("mousedown", onDocument)
  }, [])

  const openList = () => { setQuery(""); setSearched(false); setCreateError(""); setOpen(true) }

  const typed = query.trim()
  const create = async (kind: "company" | "person") => {
    setCreating(true)
    setCreateError("")
    try {
      const response = await fetch(kind === "company" ? "/api/v1/companies" : "/api/v1/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "company" ? { name: typed } : { fullName: typed }),
      })
      const id = (await response.json().catch(() => null))?.data?.id
      if (!response.ok || typeof id !== "string") {
        setCreateError(t(response.status === 403 ? "createForbidden" : "createFailed"))
        return
      }
      onChange({ kind, id, label: typed, detail: null, companyId: kind === "company" ? id : null })
      setQuery("")
      setOpen(false)
    } catch {
      setCreateError(t("createFailed"))
    } finally {
      setCreating(false)
    }
  }
  // A company already called exactly that is chosen, not made twice; two people may share a name.
  const companyExists = groups.some((group) => group.kind === "company" && group.rows.some((row) => row.label.trim().toLowerCase() === typed.toLowerCase()))

  const chosenWords = value
    ? value.kind === "company"
      ? t("chosen.company")
      : value.kind === "deal"
        ? t("chosen.deal", { name: value.detail ?? value.label })
        : value.detail
          ? t("chosen.personOf", { company: value.detail })
          : t("chosen.privatePerson")
    : t("hint")

  return (
    <div ref={wrapRef} className="relative" data-testid="quote-customer">
      <div className="relative">
        <Input
          id={id}
          value={open ? query : value?.label ?? ""}
          disabled={disabled}
          placeholder={t("placeholder")}
          autoComplete={NO_AUTOFILL}
          className={value && !disabled ? "pr-9" : undefined}
          onChange={(event) => { setQuery(event.target.value); setOpen(true) }}
          onFocus={openList}
          // Still focused after a pick: a click on it opens the list again.
          onClick={() => { if (!open) openList() }}
          onKeyDown={(event) => { if (event.key === "Escape") setOpen(false) }}
        />
        {value && !disabled && (
          <button
            type="button"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={t("clear")}
            title={t("clear")}
            data-testid="quote-customer-clear"
            onClick={() => { onChange(null); setQuery(""); setOpen(false) }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground" data-testid="quote-customer-chosen">{chosenWords}</p>
      {open && !disabled && (groups.length > 0 || searched) && (
        <div className="absolute z-50 mt-1 w-full rounded-md border bg-popover text-popover-foreground shadow-md" data-testid="quote-customer-list">
          {groups.length === 0 && (
            <p className="px-3 py-2 text-sm text-muted-foreground">{query.trim() ? t("nothingFound", { query: query.trim() }) : t("nobodyYet")}</p>
          )}
          {groups.map((group) => {
            const Icon = ICON[group.kind]
            return (
              <div key={group.kind}>
                <p className="flex items-center gap-1.5 border-b bg-muted/40 px-3 py-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <Icon className="h-3.5 w-3.5" />
                  {t(`group.${group.kind}`)}
                </p>
                <ul>
                  {group.rows.map((row) => (
                    <li key={`${row.kind}:${row.id}`}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                        data-testid={`quote-customer-${row.kind}-${row.id}`}
                        onClick={() => { onChange(row); setQuery(""); setOpen(false) }}
                      >
                        <span className="truncate">{row.label}</span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {row.kind === "person" ? row.detail ?? t("privatePerson") : row.kind === "deal" ? row.detail : null}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}
          {searched && typed && (
            <div className="border-t py-1">
              {(companyExists ? (["person"] as const) : (["company", "person"] as const)).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  disabled={creating}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm font-medium text-primary hover:bg-muted"
                  data-testid={`quote-customer-create-${kind}`}
                  onClick={() => void create(kind)}
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 break-words">{t(`create.${kind}`, { name: typed, quoted: nameQuoted(typed) })}</span>
                </button>
              ))}
              {createError && <p className="px-3 py-1 text-xs text-destructive" role="alert">{createError}</p>}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
