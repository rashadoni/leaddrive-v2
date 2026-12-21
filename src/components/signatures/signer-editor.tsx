"use client"

/** One person who signs, on the prepare screen: who they are, where they sign, what is still missing. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { ArrowDown, ArrowUp, Check, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PhoneInput } from "@/components/ui/phone-input"
import { Hint } from "@/components/hint"
import { OPTION, useLinkSearch } from "@/components/signatures/person-search"
import { Problem, signerColor } from "@/components/signatures/shared"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { formatSignerPhone } from "@/lib/esign/signer-contact"
import type { DraftSigner, SignPlace } from "@/lib/sign-docs/places"
import { cn } from "@/lib/utils"

export interface SignerProblems { name?: string; contact?: string; place?: string }

export function SignerEditor({ number, count, signer, me, places, selected, editing, problems, onSelect, onEdit, onChange, onRemove, onMove, each = false }: {
  number: number
  count: number
  signer: DraftSigner
  me: string | null
  places: SignPlace[]
  selected: boolean
  editing: boolean
  problems: SignerProblems
  onSelect: () => void
  onEdit: (open: boolean) => void
  onChange: (signer: DraftSigner) => void
  onRemove: () => void
  onMove: (by: -1 | 1) => void
  /** One of many who each get a copy: no order and no places of their own. */
  each?: boolean
}) {
  const t = useTranslations("signatures")
  const [typing, setTyping] = useState(false)
  const found = useLinkSearch(signer.fullName, editing && typing)
  const mine = places.filter((p) => p.signer === number)
  const kinds = (["signature", "date", "text"] as const).filter((kind) => mine.some((p) => p.kind === kind)).map((kind) => t(`placeWord_${kind}`))
  const color = signerColor(number)
  const take = (person: Partial<DraftSigner>) => {
    onChange({ ...signer, ...person })
    setTyping(false)
  }
  const options = [
    ...(found?.users ?? []).map((u) => ({ key: `u-${u.id}`, name: u.name || u.email || "", note: t("colleague"), take: { fullName: u.name || u.email || "", phone: u.phone || "", email: u.email || "", userId: u.id } })),
    ...(found?.contacts ?? []).map((c) => ({ key: `c-${c.id}`, name: c.fullName, note: c.company?.name ?? t("contact"), take: { fullName: c.fullName, phone: c.phone || "", email: c.email || "", userId: null } })),
  ]
  const address = [signer.phone && `WhatsApp: ${formatSignerPhone(signer.phone)}`, signer.email].filter(Boolean).join(" · ")
  const wrong = Boolean(problems.name || problems.contact || problems.place)

  return (
    <div
      className={cn("rounded-xl border p-3 transition-colors", selected && "bg-muted/50", wrong && "border-destructive")}
      style={selected && !wrong ? { borderColor: color } : undefined}
      data-testid={`signer-${number}`}
      data-selected={selected}
    >
      <div className={cn("flex items-start gap-3", editing && "flex-wrap")}>
        {!each && <button
          type="button"
          onClick={onSelect}
          aria-pressed={selected}
          aria-label={t("selectSigner", { name: signer.fullName || number })}
          className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 bg-card text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ borderColor: color, color }}
        >
          {number}
        </button>}
        {/* while the person is typed in, the fields take the whole width of the card: beside the number and the buttons a name and a phone did not fit */}
        <div className={cn("min-w-0", editing ? "order-last basis-full" : "flex-1")}>
          {editing ? (
            <div className="space-y-3">
              <div>
                <Label htmlFor={`signer-name-${number}`} className="text-xs">{t("signerName")}</Label>
                <Input
                  id={`signer-name-${number}`}
                  value={signer.fullName}
                  onFocus={() => { onSelect(); setTyping(true) }}
                  onChange={(e) => { setTyping(true); onChange({ ...signer, fullName: e.target.value, userId: null }) }}
                  onKeyDown={(e) => { if (e.key === "Escape") setTyping(false) }}
                  placeholder={t("signerNamePlaceholder")}
                  autoComplete={NO_AUTOFILL}
                  className={cn("h-9", problems.name && "border-destructive")}
                />
                {problems.name && <div className="mt-1"><Problem text={problems.name} /></div>}
                {typing && options.length > 0 && (
                  <ul className="mt-1 rounded-lg border bg-card p-1" data-testid="signer-options">
                    {options.map((option) => (
                      <li key={option.key}>
                        <button type="button" className={OPTION} onClick={() => take(option.take)}>
                          <span className="shrink-0 font-medium">{option.name}</span>
                          <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{option.note}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <Label htmlFor={`signer-phone-${number}`} className="text-xs">{t("signerPhone")}</Label>
                <PhoneInput id={`signer-phone-${number}`} value={signer.phone} onValueChange={(phone) => onChange({ ...signer, phone })} onFocus={() => setTyping(false)} autoComplete={NO_AUTOFILL} className="h-9" />
              </div>
              <div>
                <Label htmlFor={`signer-email-${number}`} className="text-xs">{t("signerEmail")}</Label>
                <Input id={`signer-email-${number}`} type="email" value={signer.email} onFocus={() => setTyping(false)} onChange={(e) => onChange({ ...signer, email: e.target.value })} autoComplete={NO_AUTOFILL} className={cn("h-9", problems.contact && "border-destructive")} />
                {problems.contact && <div className="mt-1"><Problem text={problems.contact} /></div>}
                {!problems.contact && !signer.phone && signer.email && <p className="mt-1 text-xs text-muted-foreground">{t("noPhoneNote")}</p>}
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => { setTyping(false); onEdit(false) }}>{t("done")}</Button>
            </div>
          ) : (
            <button type="button" onClick={onSelect} className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <p className="break-words text-sm font-semibold">
                {signer.fullName || t("noName")} {me && signer.userId === me && <span className="font-normal text-muted-foreground">{t("you")}</span>}
              </p>
              <p className="break-words text-xs text-muted-foreground">{address || t("noAddress")}</p>
            </button>
          )}
          {!each && <div className="mt-1.5 text-xs">
            {problems.place ? (
              <Problem text={problems.place} />
            ) : kinds.length > 0 ? (
              <span className="inline-flex items-center gap-1 font-medium text-green-700 dark:text-green-400"><Check className="h-3.5 w-3.5" aria-hidden />{t("placeShown", { what: kinds.join(", ") })}</span>
            ) : (
              <span className="text-muted-foreground">{selected ? t("pressOnPage") : t("noPlaceYet")}</span>
            )}
          </div>}
          {!editing && (problems.name || problems.contact) && <div className="mt-1"><Problem text={(problems.name || problems.contact)!} /></div>}
        </div>
        <div className={cn("flex shrink-0 items-center", editing && "ml-auto", !each && !editing && "flex-col")}>
          {!editing && (
            <Hint text={t("editSigner")}><Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("editSigner")} onClick={() => onEdit(true)}><Pencil /></Button></Hint>
          )}
          <Hint text={t("removeSigner")}><Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("removeSigner")} onClick={onRemove}><X /></Button></Hint>
          {!each && count > 1 && number > 1 && <Hint text={t("moveUp")}><Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("moveUp")} onClick={() => onMove(-1)}><ArrowUp /></Button></Hint>}
          {!each && count > 1 && number === 1 && <Hint text={t("moveDown")}><Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("moveDown")} onClick={() => onMove(1)}><ArrowDown /></Button></Hint>}
        </div>
      </div>
    </div>
  )
}
