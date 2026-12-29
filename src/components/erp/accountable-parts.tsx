"use client"

/** The pieces the screens of «Деньги у сотрудников» share (ERP card 047i; the owner's drawing docs/mockups/erp-accountable): the addresses, whom the money is given to, the drawing of what it was spent on. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { FieldProblem } from "@/components/contracts/field-problem"
import { chosen } from "@/components/erp/document-steps"
import { GO } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { Badge, Picture } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PERSON_NAME_MAX, type PersonGlance, type SpentOn } from "@/lib/erp/accountable"
import { ACCOUNTABLE_PAGE } from "@/lib/erp/documents"
import { ORGANIZATION_PARAM } from "@/lib/erp/legal-entity"
import { foldForSearch } from "@/lib/products/picker-groups"
import { cn } from "@/lib/utils"

const at = (address: string, organization = "", more: Record<string, string> = {}) => {
  const query = new URLSearchParams({ ...more, ...(organization ? { [ORGANIZATION_PARAM]: organization } : {}) }).toString()
  return query ? `${address}?${query}` : address
}
export const accountableAddress = (organization?: string) => at(ACCOUNTABLE_PAGE, organization)
export const personAddress = (id: string, organization?: string) => at(`${ACCOUNTABLE_PAGE}/person/${encodeURIComponent(id)}`, organization)
/** `back` — he brings the money back; `sum` — how much is known already. */
export const giveAddress = (organization?: string, more: { person?: string; sum?: string; back?: "1" } = {}) => at(`${ACCOUNTABLE_PAGE}/give`, organization, more)
export const newReportAddress = (person: string, organization?: string) => at(`${ACCOUNTABLE_PAGE}/report/new`, organization, { person })
export const reportAddress = (id: string) => `${ACCOUNTABLE_PAGE}/report/${encodeURIComponent(id)}`

/** What the money went for: public/icons/accounting/spent-<what>.svg. */
export const SpentPicture = ({ on, size = "md" }: { on: SpentOn | "goods" | "debt"; size?: "sm" | "md" | "lg" }) => <Picture name={`spent-${on}`} from="accounting" size={size} />
/** «Elçin Məmmədov» → «Elçin»: as he is called inside a sentence. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name

/**
 * Whom the money is given to (rule D-12.2): the people who are here already, then a name — of somebody who works in the program, or a new one. A name is written once; the
 * same one typed again is the same person.
 */
export function PersonPick({ people, users, value, onPick, wrong = "", disabled = false }: { people: readonly PersonGlance[]; users: readonly { id: string; name: string }[]; value: string | null; onPick: (person: PersonGlance) => void; wrong?: string; disabled?: boolean }) {
  const t = useTranslations("erpWork.accountable")
  const problemText = useErpProblem()
  const [added, setAdded] = useState<PersonGlance[]>([])
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState("")
  const known = [...people, ...added.filter((one) => !people.some((own) => own.id === one.id))]
  const typed = name.trim(), words = foldForSearch(typed)
  // Twelve stand here; of more a person types the name.
  const many = known.length > 12
  const shown = words ? known.filter((one) => foldForSearch(one.name).includes(words)) : many ? [...known.filter((one) => one.id === value), ...known.filter((one) => one.id !== value)].slice(0, 12) : known
  const offered = open || !known.length || many ? users.filter((one) => !words || foldForSearch(one.name).includes(words)).slice(0, 6) : []
  const add = async (body: { name: string; userId?: string }) => {
    setBusy(true)
    setFailed("")
    try {
      const { person } = await erpRequest<{ person: PersonGlance }>("/accountable/people", { method: "POST", body })
      setAdded((before) => [...before.filter((one) => one.id !== person.id), person])
      setOpen(false)
      setName("")
      onPick(person)
    } catch (error) { setFailed(problemText(error)) } finally { setBusy(false) }
  }
  return (
    <div data-testid="person-pick">
      {shown.length > 0 && <div className="grid grid-cols-2 gap-2.5 @[38rem]:grid-cols-3">{shown.map((one) => (
        <button key={one.id} type="button" disabled={disabled} aria-pressed={value === one.id} onClick={() => onPick(one)} className={cn(chosen(value === one.id), "max-sm:gap-2")} data-testid={`person-${one.id}`}><Badge name={one.name} round /><b className="min-w-0 break-words font-bold leading-snug">{one.name}</b></button>
      ))}
        {!open && !many && <button type="button" disabled={disabled} onClick={() => setOpen(true)} className={cn(chosen(false), "border-dashed border-border bg-transparent")} data-testid="person-other"><span className="grid size-11 shrink-0 place-items-center rounded-full bg-muted"><Plus className="size-5" aria-hidden /></span><b className="font-bold">{t("someoneElse")}</b></button>}
      </div>}
      {(open || many || !known.length) && (
        <div className={cn("space-y-3 rounded-2xl bg-muted/60 p-3.5", shown.length > 0 && "mt-3")}>
          <label className="block"><span className="mb-1.5 block font-semibold">{t(known.length ? "newPerson" : "firstPerson")}</span>
            <span className="flex flex-wrap gap-2"><Input value={name} maxLength={PERSON_NAME_MAX} autoComplete="off" onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && typed && !busy) { event.preventDefault(); void add({ name: typed }) } }} placeholder={t("personHint")} className="h-12 min-w-0 flex-1 basis-52 rounded-xl bg-card text-base" data-testid="person-name" />
              <Button type="button" variant="outline" disabled={!typed || busy} className="min-h-12 bg-card px-5 text-base font-semibold" onClick={() => void add({ name: typed })} data-testid="person-add">{busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{t("addPerson")}</Button></span></label>
          {offered.length > 0 && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">{t("fromProgram")}{offered.map((one) => <button key={one.id} type="button" disabled={busy} onClick={() => void add({ name: one.name, userId: one.id })} className={cn("min-h-9 font-semibold hover:underline", GO)} data-testid={`person-user-${one.id}`}>{one.name}</button>)}</p>}
          {failed && <p className="text-sm font-semibold text-red-700 dark:text-red-300" role="alert">{failed}</p>}
        </div>
      )}
      {wrong && <FieldProblem text={wrong} testId="problem-personId" />}
    </div>
  )
}
