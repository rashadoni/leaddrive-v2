"use client"

/**
 * Preparing a PDF for signature (docs/module-plans/sign-approvals.md, the owner's mock): who signs, in
 * what order, and where on the page. Nothing goes to anybody before «göndər»; what is missing is said
 * at the person it concerns, and the button goes there.
 */
import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { Loader2, Send, ShieldCheck, Trash2, UserPlus, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { Hint } from "@/components/hint"
import { DocumentHistory } from "@/components/signatures/document-history"
import { PdfPage, usePdf } from "@/components/signatures/pdf-pages"
import { OPTION, useLinkSearch } from "@/components/signatures/person-search"
import { PLACE_ICON, PlaceBox } from "@/components/signatures/place-box"
import { Problem, STATUS_CLASS, StatusDot } from "@/components/signatures/shared"
import { EachPeople } from "@/components/signatures/each-people"
import { SaveTemplate } from "@/components/signatures/save-template"
import { SignerEditor, type SignerProblems } from "@/components/signatures/signer-editor"
import { cardHref, cardOf, type Card, type SignDocumentView } from "@/components/signatures/types"
import { NO_AUTOFILL } from "@/lib/client/no-autofill"
import { readSignerContact } from "@/lib/esign/signer-contact"
import { formatDate } from "@/lib/format-date"
import { LINK_DAYS, MAX_EACH, MAX_SIGNERS, placeAt, PLACE_LABEL_MAX, sendProblems, swapSigners, withoutSigner, type DraftSigner, type PlaceKind, type SignPlace } from "@/lib/sign-docs/places"
import { announceSignaturesChanged } from "@/lib/sign-docs/signatures-changed"

const KINDS: PlaceKind[] = ["signature", "date", "text"]
const emails = (text: string) => text.split(/[,;\s]+/).map((v) => v.trim()).filter(Boolean)

export function DocumentPrepare({ doc, onSent }: { doc: SignDocumentView; onSent: () => Promise<void> | void }) {
  const t = useTranslations("signatures")
  const locale = useLocale()
  const router = useRouter()
  const { state: file, retry } = usePdf(`/api/v1/signatures/${doc.id}/file?original=1`)

  const [title, setTitle] = useState(doc.title)
  const [signers, setSigners] = useState<DraftSigner[]>(doc.draft.signers)
  const [each, setEach] = useState(doc.draft.each)
  const [places, setPlaces] = useState<SignPlace[]>(doc.places)
  const [copies, setCopies] = useState(doc.draft.copies.map((c) => c.email).filter(Boolean).join(", "))
  const [days, setDays] = useState(doc.draft.expiresInDays)
  const [message, setMessage] = useState(doc.draft.message)
  const [card, setCard] = useState<Card | null>(cardOf(doc))
  const [active, setActive] = useState(1)
  const [editing, setEditing] = useState<number | null>(() => (!doc.draft.each && doc.draft.signers.some((s) => !s.fullName) ? doc.draft.signers.findIndex((s) => !s.fullName) + 1 : null)) // a template's other side is asked for at once
  const [kind, setKind] = useState<PlaceKind>("signature")
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState<"save" | "send" | null>(null)
  const [checked, setChecked] = useState(false)
  const [refusal, setRefusal] = useState<{ signer?: number; text: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const people = useLinkSearch("", true)
  const me = people?.users.find((u) => u.id === people.me) ?? null
  const aside = useRef<HTMLDivElement>(null)

  const body = useMemo(
    () => ({
      title: title.trim() || doc.title,
      draft: { signers, copies: emails(copies).map((email) => ({ fullName: "", phone: "", email })), expiresInDays: days, message, each },
      places,
      companyId: card?.kind === "company" ? card.id : null,
      contactId: card?.kind === "contact" ? card.id : null,
      dealId: card?.kind === "deal" ? card.id : null,
    }),
    [title, doc.title, signers, copies, days, message, places, card, each],
  )
  const snapshot = JSON.stringify(body)
  const saved = useRef(snapshot)
  const dirty = snapshot !== saved.current
  const guard = useLeaveGuard(dirty && busy !== "send")

  // ── the people ────────────────────────────────────────────────────────────────────────────
  const changed = () => setRefusal(null)
  const addSigner = (person?: Partial<DraftSigner>) => {
    const next = [...signers, { fullName: "", phone: "", email: "", userId: null, ...person }]
    setSigners(next)
    setActive(next.length)
    setEditing(person?.fullName && (person.phone || person.email) ? null : next.length)
    setKind("signature")
    changed()
  }
  const removeSigner = (number: number) => {
    setSigners(signers.filter((_, i) => i !== number - 1))
    if (!each) setPlaces(withoutSigner(places, number))
    setActive(Math.max(1, active > number ? active - 1 : Math.min(active, signers.length - 1)))
    setEditing(null)
    setChosen(null)
    changed()
  }
  const moveSigner = (number: number, by: -1 | 1) => {
    const other = number + by
    if (other < 1 || other > signers.length) return
    const next = [...signers]
    ;[next[number - 1], next[other - 1]] = [next[other - 1], next[number - 1]]
    setSigners(next)
    setPlaces(swapSigners(places, number, other))
    setActive(other)
    setEditing(null)
    changed()
  }

  const switchMode = (many: boolean) => {
    if (many === each) return
    setEach(many)
    // everybody signs at the first one's places; together, ten people at most
    if (many) setPlaces(places.filter((p) => p.signer === 1))
    else setSigners(signers.slice(0, MAX_SIGNERS))
    setActive(1)
    setEditing(null)
    setChosen(null)
    changed()
  }

  // ── the places ────────────────────────────────────────────────────────────────────────────
  const put = (page: number, at: { x: number; y: number }) => {
    if (chosen) return setChosen(null)
    if (signers.length === 0 && !each) {
      addSigner()
      aside.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" })
      return
    }
    const signer = each ? 1 : Math.min(active, signers.length)
    const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    const place: SignPlace = { id, signer, kind, page, ...placeAt(kind, doc.pages[page - 1], at) }
    const next = [...places, place]
    setPlaces(next)
    changed()
    if (kind === "text") return setChosen(id)
    // the next person without a place is usually who comes next
    const later = each ? -1 : signers.findIndex((_, i) => !next.some((p) => p.signer === i + 1 && p.kind === "signature"))
    if (kind === "signature" && later >= 0) setActive(later + 1)
  }
  const change = (place: SignPlace) => { setPlaces((all) => all.map((p) => (p.id === place.id ? place : p))); changed() }
  const drop = (id: string) => { setPlaces((all) => all.filter((p) => p.id !== id)); setChosen(null); changed() }
  const chosenPlace = places.find((p) => p.id === chosen) ?? null

  // ── what is missing ───────────────────────────────────────────────────────────────────────
  const contactText = (problem: string) => t(problem === "bad_phone" ? "badPhone" : problem === "bad_email" ? "badEmail" : "noContact")
  const problems = useMemo<SignerProblems[]>(() => {
    if (!checked && !refusal) return signers.map(() => ({}))
    const list = signers.map<SignerProblems>(() => ({}))
    if (checked) {
      for (const p of sendProblems({ ...doc.draft, each, signers }, places)) {
        if (p.code === "SIGNER_NAME") list[p.signer].name = t("needName")
        if (p.code === "NO_PLACE" && !each) list[p.signer].place = t("needPlace")
      }
      signers.forEach((signer, i) => {
        // the number is written with its country by the field; the server has the last word
        const contact = readSignerContact(signer)
        if (!contact.ok) list[i].contact = contactText(contact.problem)
      })
    }
    if (refusal?.signer !== undefined && list[refusal.signer]) list[refusal.signer].contact = refusal.text
    return list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked, refusal, signers, places, each])
  const wrongAt = problems.findIndex((p) => p.name || p.contact || p.place)

  const save = async (): Promise<boolean> => {
    const sentSnapshot = snapshot
    const res = await fetch(`/api/v1/signatures/${doc.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: snapshot })
    const answer = await res.json().catch(() => null)
    if (res.ok) {
      saved.current = sentSnapshot
      return true
    }
    if (answer?.code === "ALREADY_SENT") await onSent()
    setRefusal({ text: t(answer?.code === "ALREADY_SENT" ? "alreadySent" : "saveFailed") })
    return false
  }
  const saveDraft = async () => {
    setBusy("save")
    setRefusal(null)
    try {
      if (await save()) toast.success(t("draftSaved"))
    } catch {
      setRefusal({ text: t("saveFailed") })
    }
    setBusy(null)
  }
  const showProblem = (index: number, where: SignerProblems) => {
    setActive(index + 1)
    if (where.name || where.contact) setEditing(index + 1)
    requestAnimationFrame(() => {
      const target = where.name ? `signer-name-${index + 1}` : where.contact ? `signer-email-${index + 1}` : null
      const element = target ? document.getElementById(target) : document.querySelector<HTMLElement>(`[data-testid="signer-${index + 1}"]`)
      element?.scrollIntoView?.({ behavior: "smooth", block: "center" })
      if (target) element?.focus({ preventScroll: true })
    })
  }
  const send = async () => {
    setRefusal(null)
    setChecked(true)
    if (signers.length === 0) {
      if (!each) addSigner()
      setRefusal({ text: t(each ? "needPeople" : "needSigner") })
      return
    }
    if (each && !places.some((p) => p.kind === "signature")) return setRefusal({ text: t("needPlaceEach") })
    const missing = sendProblems({ ...doc.draft, each, signers }, places)
    const contactless = signers.findIndex((s) => !readSignerContact(s).ok)
    const first = Math.min(...missing.map((p) => ("signer" in p ? p.signer : 0)), contactless < 0 ? Infinity : contactless)
    if (Number.isFinite(first)) {
      const contact = readSignerContact(signers[first])
      return showProblem(first, {
        name: missing.some((p) => p.code === "SIGNER_NAME" && p.signer === first) ? "x" : undefined,
        contact: contact.ok ? undefined : "x",
        place: "x",
      })
    }
    const badCopy = each ? undefined : emails(copies).find((email) => !readSignerContact({ email }).ok)
    if (badCopy) {
      setRefusal({ text: t("badCopy", { email: badCopy }) })
      document.getElementById("signature-copies")?.focus()
      return
    }
    setBusy("send")
    try {
      if (!(await save())) return setBusy(null)
      const res = await fetch(`/api/v1/signatures/${doc.id}/send`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      const answer = await res.json().catch(() => null)
      if (res.ok && answer?.data) {
        announceSignaturesChanged()
        if (answer.data.batchId) {
          if (answer.data.reached === answer.data.total) toast.success(t("sentToCount", { count: answer.data.total }))
          else toast.error(t("sentToSome", { reached: answer.data.reached, total: answer.data.total }))
          router.push(`/signatures/batch/${answer.data.batchId}`)
          return
        }
        if (answer.data.mine && answer.data.signingPath) {
          window.location.assign(`${answer.data.signingPath}?back=${encodeURIComponent(`/signatures/${doc.id}`)}`)
          return
        }
        const reached = answer.data.delivery && (answer.data.delivery.whatsapp === "sent" || answer.data.delivery.email === "sent")
        if (reached) toast.success(t("sentTo", { name: answer.data.signer.fullName }))
        else toast.error(t("sentNotDelivered", { name: answer.data.signer.fullName }))
        await onSent()
        return
      }
      if (answer?.code === "SIGNER_CONTACT" && typeof answer.signer === "number") {
        const text = contactText(answer.problem)
        setRefusal({ signer: answer.signer, text })
        showProblem(answer.signer, { contact: text })
      } else if (answer?.code === "ALREADY_SENT" || answer?.code === "CHANGED") {
        setRefusal({ text: t("alreadySent") })
        await onSent()
      } else setRefusal({ text: t(answer?.code === "FILE_UNAVAILABLE" ? "fileUnavailable" : answer?.code === "COPY_CONTACT" ? "badCopyAny" : "sendFailed") })
    } catch {
      setRefusal({ text: t("sendFailed") })
    }
    setBusy(null)
  }

  const again = doc.status === "declined" || doc.status === "recalled" || doc.status === "expired"
  const refusedBy = doc.status === "declined" ? doc.envelope?.signers.find((s) => s.state === "declined") : null
  const byWhatsApp = !signers[0] || Boolean(signers[0].phone) || !signers[0].email
  const until = new Date(Date.now() + days * 86_400_000)

  return (
    <div className="flex-1 space-y-5 p-4 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 grow basis-72">
          <h1 className="sr-only">{title}</h1>
          <Label htmlFor="signature-title" className="sr-only">{t("documentTitle")}</Label>
          <Input id="signature-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className="h-auto border-transparent bg-transparent px-0 text-2xl font-bold tracking-tight shadow-none hover:border-input focus-visible:bg-card focus-visible:px-3 md:text-2xl" />
          <p className="text-sm text-muted-foreground">
            <Link href="/signatures" className="text-primary hover:underline">{t("title")}</Link> / {again ? <StatusDot className={STATUS_CLASS[doc.status]}>{t(`status_${doc.status}`)}</StatusDot> : t("newDocument")} · PDF, {t("pagesCount", { count: doc.pages.length })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!doc.envelope && (
            <Hint text={t("deleteDraft")}><Button type="button" variant="ghost" size="icon" aria-label={t("deleteDraft")} onClick={() => setDeleting(true)}><Trash2 /></Button></Hint>
          )}
          <SaveTemplate documentId={doc.id} title={title.trim() || doc.title} before={save} disabled={busy !== null || places.length === 0} />
          <Button type="button" variant="outline" onClick={() => void saveDraft()} disabled={busy !== null || !dirty} data-testid="signature-save">
            {busy === "save" && <Loader2 className="animate-spin" />} {t("saveDraft")}
          </Button>
          <Button type="button" onClick={() => void send()} disabled={busy !== null} data-testid="signature-send">
            {busy === "send" ? <Loader2 className="animate-spin" /> : <Send />} {each ? t("sendEach", { count: signers.length }) : t(byWhatsApp ? "sendWhatsApp" : "sendEmail")}
          </Button>
        </div>
      </div>

      {again && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-testid="signature-again">
          <p className="font-medium">{refusedBy ? t("refusedBy", { name: refusedBy.fullName }) : t(`again_${doc.status}`)}</p>
          {refusedBy?.declineReason && <p className="mt-0.5">«{refusedBy.declineReason}»</p>}
          <p className="mt-0.5">{t("againHint")}</p>
        </div>
      )}
      {refusal && refusal.signer === undefined && <div className="rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3"><Problem text={refusal.text} testId="signature-refusal" /></div>}
      {wrongAt >= 0 && (
        <button type="button" onClick={() => showProblem(wrongAt, problems[wrongAt])} className="text-sm font-medium text-destructive underline" data-testid="signature-jump">
          {t("placesLeft", { count: problems.filter((p) => p.name || p.contact || p.place).length })}
        </button>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="order-2 rounded-xl border bg-card lg:order-1">
          <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-t-xl border-b bg-card px-4 py-3">
            <span className="text-sm text-muted-foreground">{t("put")}</span>
            {KINDS.map((value) => {
              const Icon = PLACE_ICON[value]
              return (
                <Hint key={value} text={t(`put_${value}_hint`)}>
                  <Button type="button" size="sm" variant={kind === value ? "selected" : "outline"} aria-pressed={kind === value} onClick={() => { setKind(value); setChosen(null) }} data-testid={`put-${value}`}><Icon /> {t(`put_${value}`)}</Button>
                </Hint>
              )
            })}
            {chosenPlace?.kind === "text" ? (
              <Input autoFocus value={chosenPlace.label ?? ""} onChange={(e) => change({ ...chosenPlace, label: e.target.value.slice(0, PLACE_LABEL_MAX) })} placeholder={t("textLabelPlaceholder")} aria-label={t("textLabel")} className="h-8 w-56 text-sm" data-testid="place-label" />
            ) : (
              <span className="text-xs text-muted-foreground">{each ? t("putEach") : signers.length > 0 ? t("putFor", { name: signers[Math.min(active, signers.length) - 1].fullName || t("signerN", { number: active }) }) : t("putFirst")}</span>
            )}
          </div>
          <div className="space-y-6 rounded-b-xl bg-slate-200/70 p-3 dark:bg-slate-900/60 sm:p-8">
            {file.status === "failed" ? (
              <div className="rounded-lg bg-card p-8 text-center text-sm" data-testid="pdf-failed">
                <p>{t("pdfFailed")}</p>
                <div className="mt-3 flex justify-center gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={retry}>{t("retry")}</Button>
                  <Button asChild size="sm" variant="outline"><a href={`/api/v1/signatures/${doc.id}/file?original=1`} target="_blank" rel="noreferrer">{t("openFile")}</a></Button>
                </div>
              </div>
            ) : (
              doc.pages.map((size, i) => (
                <div key={i} className="mx-auto max-w-[780px]">
                  <p className="mb-1.5 text-right text-xs text-muted-foreground">{t("pageOf", { page: i + 1, total: doc.pages.length })}</p>
                  <PdfPage pdf={file.status === "ready" ? file.pdf : null} number={i + 1} size={size} label={t("pageOf", { page: i + 1, total: doc.pages.length })} onPress={(at) => put(i + 1, at)}>
                    {places.filter((p) => p.page === i + 1).map((place) => (
                      <PlaceBox key={place.id} place={place} name={each ? t("eachPerson") : signers[place.signer - 1]?.fullName || t("signerN", { number: place.signer })} selected={chosen === place.id} onSelect={() => { setChosen(place.id); setActive(place.signer) }} onChange={change} onRemove={() => drop(place.id)} />
                    ))}
                  </PdfPage>
                </div>
              ))
            )}
          </div>
        </section>

        <div ref={aside} className="order-1 space-y-5 lg:order-2">
          <section className="rounded-xl border bg-card p-5">
            <h2 className="font-semibold">{t("whoSigns")}</h2>
            {doc.history.length === 0 && !doc.batchId && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                {([false, true] as const).map((many) => (
                  <Hint key={String(many)} text={t(many ? "modeEachHint" : "modeTogetherHint")}>
                    <Button type="button" size="sm" variant={each === many ? "selected" : "outline"} aria-pressed={each === many} onClick={() => switchMode(many)} className="h-auto whitespace-normal py-2" data-testid={many ? "mode-each" : "mode-together"}>{t(many ? "modeEach" : "modeTogether")}</Button>
                  </Hint>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-muted-foreground">{t(each ? "eachText" : "inTurn")}</p>
            {each ? (
              <EachPeople signers={signers} me={people?.me ?? null} editing={editing} problems={problems} onEdit={setEditing} onChange={(next) => { setSigners(next.slice(0, MAX_EACH)); changed() }} onRemove={removeSigner} />
            ) : (
            <div className="mt-3 space-y-3">
              {signers.map((signer, i) => (
                <SignerEditor
                  key={i}
                  number={i + 1}
                  count={signers.length}
                  signer={signer}
                  me={people?.me ?? null}
                  places={places}
                  selected={active === i + 1}
                  editing={editing === i + 1}
                  problems={problems[i] ?? {}}
                  onSelect={() => setActive(i + 1)}
                  onEdit={(open) => { setActive(i + 1); setEditing(open ? i + 1 : null) }}
                  onChange={(next) => { setSigners((all) => all.map((s, n) => (n === i ? next : s))); changed() }}
                  onRemove={() => removeSigner(i + 1)}
                  onMove={(by) => moveSigner(i + 1, by)}
                />
              ))}
              {signers.length < MAX_SIGNERS && (
                <Button type="button" variant="outline" className="w-full" onClick={() => addSigner()} data-testid="signer-add"><UserPlus /> {t("addSigner")}</Button>
              )}
              {me && !signers.some((s) => s.userId === me.id) && signers.length < MAX_SIGNERS && (
                <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => addSigner({ fullName: me.name ?? "", phone: me.phone ?? "", email: me.email ?? "", userId: me.id })} data-testid="signer-add-me">{t("addMe")}</Button>
              )}
            </div>
            )}
          </section>

          <section className="rounded-xl border bg-card p-5 text-sm">
            <h2 className="font-semibold">{t("sending")}</h2>
            <div className="mt-3 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="signature-days" className="text-muted-foreground">{t("linkDays")}</Label>
                <div className="w-44">
                  <Select id="signature-days" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} className="h-9">
                    {[...new Set([...LINK_DAYS, days])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{t("daysCount", { count: n })}</option>)}
                  </Select>
                  <p className="mt-1 text-xs text-muted-foreground">{t("until", { day: formatDate(until, locale, { day: "numeric", month: "long" }) })}</p>
                </div>
              </div>
              <div className="flex items-start justify-between gap-3">
                <span className="text-muted-foreground">{t("reminders")}</span>
                <span className="text-right font-medium">{t("remindersText")}</span>
              </div>
              {!each && <div>
                <Label htmlFor="signature-copies" className="text-muted-foreground">{t("copiesTo")}</Label>
                <Input id="signature-copies" value={copies} onChange={(e) => { setCopies(e.target.value); changed() }} placeholder={t("copiesPlaceholder")} autoComplete={NO_AUTOFILL} inputMode="email" className="mt-1 h-9" />
              </div>}
              <div>
                <Label htmlFor="signature-message" className="text-muted-foreground">{t("note")}</Label>
                <Textarea id="signature-message" value={message} onChange={(e) => setMessage(e.target.value)} rows={2} maxLength={1000} placeholder={t("notePlaceholder")} className="mt-1" />
              </div>
              <CardField card={card} onChange={setCard} />
            </div>
          </section>

          <section className="flex gap-3 rounded-xl border border-blue-200 bg-card p-5 text-sm dark:border-blue-900">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden />
            <div>
              <p className="font-semibold text-blue-900 dark:text-blue-200">{t("simpleTitle")}</p>
              <p className="mt-1 text-muted-foreground">{t("simpleNot")}</p>
              <p className="mt-1 text-muted-foreground">{t("simpleSheet")}</p>
            </div>
          </section>
          {doc.history.length > 0 && <DocumentHistory history={doc.history} />}
        </div>
      </div>

      <LeaveGuardDialog guard={guard} title={t("leaveTitle")} description={t("leaveText")} confirmLabel={t("leaveYes")} />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t("deleteTitle")}
        description={t("deleteText")}
        confirmLabel={t("deleteYes")}
        onConfirm={async () => {
          const res = await fetch(`/api/v1/signatures/${doc.id}`, { method: "DELETE" })
          if (!res.ok) throw new Error(t("deleteFailed"))
          saved.current = snapshot
          router.push("/signatures")
        }}
      />
    </div>
  )
}

/** The company, person or deal the document is kept with. */
function CardField({ card, onChange }: { card: Card | null; onChange: (card: Card | null) => void }) {
  const t = useTranslations("signatures")
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const found = useLinkSearch(query, open)
  const options: Card[] = [
    ...(found?.companies ?? []).map((c) => ({ kind: "company" as const, id: c.id, name: c.name })),
    ...(found?.contacts ?? []).map((c) => ({ kind: "contact" as const, id: c.id, name: c.fullName })),
    ...(found?.deals ?? []).map((d) => ({ kind: "deal" as const, id: d.id, name: d.name })),
  ]
  return (
    <div>
      <Label htmlFor="signature-card" className="text-muted-foreground">{t("linkedTo")}</Label>
      {card ? (
        <div className="mt-1 flex items-center justify-between gap-2 rounded-md border px-3 py-1.5">
          <Link href={cardHref(card)} className="min-w-0 truncate font-medium text-primary hover:underline">{card.name}</Link>
          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" aria-label={t("unlink")} onClick={() => onChange(null)}><X /></Button>
        </div>
      ) : (
        <>
          <Input id="signature-card" value={query} onFocus={() => setOpen(true)} onChange={(e) => { setOpen(true); setQuery(e.target.value) }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false) }} placeholder={t("linkedPlaceholder")} autoComplete={NO_AUTOFILL} className="mt-1 h-9" />
          {open && options.length > 0 && (
            <ul className="mt-1 rounded-lg border bg-card p-1" data-testid="card-options">
              {options.slice(0, 8).map((option) => (
                <li key={`${option.kind}-${option.id}`}>
                  <button type="button" className={OPTION} onClick={() => { onChange(option); setOpen(false); setQuery("") }}>
                    <span className="min-w-0 truncate font-medium">{option.name}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t(`card_${option.kind}`)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
