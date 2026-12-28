"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Link2, Plus, Search, UserMinus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PANEL } from "@/components/invoices/board/kit"
import { cn } from "@/lib/utils"
import { ContactForm } from "@/components/contact-form"
import { useDebouncedValue } from "@/lib/client/use-debounced-value"

export interface CompanyPerson {
  id: string
  fullName: string
  position: string | null
  email: string | null
  phone: string | null
}

interface FoundContact extends CompanyPerson {
  companyId: string | null
  company: { id: string; name: string } | null
}

/** How many matches the «link an existing contact» search shows. */
const SEARCH_LIMIT = 8

/**
 * The people of a company, on the company's own page: add a new contact that
 * is in the company from the start, link one that already exists, take one out.
 *
 * Taking a contact out only clears its company — the contact stays in the CRM.
 * (The old company window drew a bin here that deleted the contact itself.)
 */
export function CompanyPeople({
  company,
  contacts,
  orgId,
  onChanged,
  mayEdit = true,
  adding,
  onAdding,
}: {
  company: { id: string; name: string }
  contacts: CompanyPerson[]
  orgId?: string
  /** The company's contacts changed on the server: read the company again. */
  onChanged: () => void | Promise<void>
  mayEdit?: boolean
  /** Kept by the page: «Add a contact» of the band opens the same form. */
  adding?: boolean
  onAdding?: (open: boolean) => void
}) {
  const t = useTranslations("companyPeople")
  const router = useRouter()
  const [ownAdding, setOwnAdding] = useState(false)
  const addOpen = adding ?? ownAdding, setAddOpen = onAdding ?? setOwnAdding
  const [linking, setLinking] = useState(false)
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<FoundContact[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const debounced = useDebouncedValue(query.trim())
  // Only the newest search may write the results: «Al» must not land after «Aliyev».
  const searchSeq = useRef(0)

  const headers = (): Record<string, string> => ({
    "Content-Type": "application/json",
    ...(orgId ? { "x-organization-id": String(orgId) } : {}),
  })

  useEffect(() => {
    if (!linking || debounced.length < 2) {
      searchSeq.current++
      setFound(null)
      setSearching(false)
      return
    }
    const seq = ++searchSeq.current
    setSearching(true)
    const q = new URLSearchParams({ view: "list", search: debounced, limit: String(SEARCH_LIMIT + contacts.length) })
    fetch(`/api/v1/contacts?${q.toString()}`, { headers: orgId ? { "x-organization-id": String(orgId) } : {} })
      .then((res) => res.json())
      .then((json) => {
        if (seq !== searchSeq.current) return
        const rows: FoundContact[] = json?.success ? json.data.contacts : []
        setFound(rows.filter((row) => row.companyId !== company.id).slice(0, SEARCH_LIMIT))
      })
      .catch(() => { if (seq === searchSeq.current) setFound([]) })
      .finally(() => { if (seq === searchSeq.current) setSearching(false) })
    // `contacts.length` only sizes the request; a new search is a new text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced, linking, company.id, orgId])

  /** Sets the contact's company; the server's own words when it refuses. */
  const setCompany = async (contactId: string, companyId: string | null): Promise<boolean> => {
    setBusyId(contactId)
    try {
      const res = await fetch(`/api/v1/contacts/${contactId}`, {
        method: "PUT",
        headers: headers(),
        body: JSON.stringify({ companyId }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        toast.error(typeof body?.message === "string" ? body.message : typeof body?.error === "string" ? body.error : t("failed"))
        return false
      }
      await onChanged()
      return true
    } catch {
      toast.error(t("failed"))
      return false
    } finally {
      setBusyId(null)
    }
  }

  const link = async (contact: FoundContact) => {
    const from = contact.company?.name
    if (!(await setCompany(contact.id, company.id))) return
    setFound((rows) => rows?.filter((row) => row.id !== contact.id) ?? null)
    toast.success(from ? t("moved", { name: contact.fullName, from }) : t("linked", { name: contact.fullName }))
  }

  const remove = async (contact: CompanyPerson) => {
    if (!(await setCompany(contact.id, null))) return
    toast.success(t("removed", { name: contact.fullName }), {
      action: { label: t("undo"), onClick: () => { void setCompany(contact.id, company.id) } },
    })
  }

  const closeLinking = () => {
    setLinking(false)
    setQuery("")
    setFound(null)
  }

  // The form is a sibling of the card, not inside it: a card has `backdrop-blur`, which makes it
  // the containing block of a fixed element — the dialog drew inside the card, cut by its edges
  // (seen on production 2026-12-07; jsdom lays nothing out and could not show it).
  return (
    <>
    <Card className={cn(PANEL, "border-0")} data-testid="company-people">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-[17px] font-bold">
            {t("title")} ({contacts.length})
          </CardTitle>
          {mayEdit && <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => (linking ? closeLinking() : setLinking(true))} data-testid="company-people-link">
              <Link2 className="h-3.5 w-3.5 mr-1.5" /> {t("linkExisting")}
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)} data-testid="company-people-add">
              <Plus className="h-3.5 w-3.5 mr-1.5" /> {t("add")}
            </Button>
          </div>}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {linking && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-2" data-testid="company-people-search">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("searchPlaceholder")}
                  aria-label={t("searchPlaceholder")}
                  className="pl-9"
                />
              </div>
              <Button variant="ghost" size="sm" onClick={closeLinking}>
                <X className="h-3.5 w-3.5 mr-1" /> {t("close")}
              </Button>
            </div>
            {found === null ? (
              <p className="text-xs text-muted-foreground">{searching ? t("searching") : t("searchHint")}</p>
            ) : found.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t("noneFound")}</p>
            ) : (
              <div className="space-y-1.5">
                {found.map((contact) => (
                  <div key={contact.id} data-testid="company-people-found" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card p-2.5">
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{contact.fullName}</div>
                      <div className="text-xs text-muted-foreground truncate">
                        {[contact.position, contact.phone, contact.email].filter(Boolean).join(" · ")}
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {contact.company ? t("inCompany", { name: contact.company.name }) : t("noCompany")}
                      </div>
                    </div>
                    <Button variant="outline" size="sm" disabled={busyId === contact.id} onClick={() => { void link(contact) }}>
                      {contact.company ? t("move") : t("link")}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {contacts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <div className="space-y-2">
            {contacts.map((contact) => (
              <div key={contact.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-3 text-left hover:opacity-80"
                  onClick={() => router.push(`/contacts/${contact.id}`)}
                >
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-primary text-sm font-semibold flex-shrink-0">
                    {contact.fullName.split(" ").map((n) => n[0]).join("").slice(0, 2)}
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-sm truncate">{contact.fullName}</div>
                    <div className="text-xs text-muted-foreground truncate">
                      {[contact.position, contact.phone, contact.email].filter(Boolean).join(" · ") || "—"}
                    </div>
                  </div>
                </button>
                {mayEdit && <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  disabled={busyId === contact.id}
                  onClick={() => { void remove(contact) }}
                >
                  <UserMinus className="h-3.5 w-3.5 mr-1.5" /> {t("remove")}
                </Button>}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>

    <ContactForm
      open={addOpen}
      onOpenChange={setAddOpen}
      onSaved={() => { void onChanged() }}
      orgId={orgId}
      lockedCompany={company}
    />
    </>
  )
}
