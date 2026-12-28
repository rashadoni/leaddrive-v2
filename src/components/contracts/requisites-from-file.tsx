"use client"

/**
 * «Реквизиты из файла» (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): a sheet over the form that
 * holds a company's requisites — the contract wizard's second party, a counterparty's card, «Наши реквизиты».
 *
 * The person drops the client's file (PDF, Word, a photo) or pastes the letter's text; the server reads it
 * (/api/v1/contracts/requisites/read) and the sheet lays it over the form: «сейчас → станет» per field, a tick to take
 * it. An account whose check digits fail, or a value not found in the text, is shown under «Не сходится» and cannot be
 * taken. «Взять N полей» puts the ticked values into the host's form — the host's own «Сохранить» (or the contract)
 * saves them, with its rights and its journal. Nothing is saved by the sheet itself.
 */
import { useRef, useState, type DragEvent, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { AlertTriangle, ArrowRight, Check, ChevronDown, ClipboardPaste, FileText, Info, Loader2, Lock, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  compareRequisites,
  takenValues,
  type Comparison,
  type ReadField,
  type ReadProblem,
  type ReadSource,
  type ReadValues,
  type RegisterCard,
  type RowWhy,
} from "@/lib/clm/requisites-read"

type Translate = ((key: string, values?: Record<string, string | number>) => string) & { has?: (key: string) => boolean }

const MONO: readonly ReadField[] = ["voen", "bankCode", "bankSwift", "bankAccount", "bankVoen", "bankCorrAccount"]
const ACCEPT = ".pdf,.docx,image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"

type RegisterState = "ok" | "notFound" | "unavailable" | "none"

type State =
  | { step: "pick"; error?: string }
  | { step: "paste"; text: string; error?: string }
  | { step: "reading"; label: string; detail: string }
  | {
      step: "result"
      label: string
      detail: string
      source: ReadSource
      comparison: Comparison
      ticked: Set<ReadField>
      /** Fields the tax register writes otherwise, taken as the file writes them: the person's pick. */
      asInFile: Set<ReadField>
      registerState: RegisterState
      sameOpen: boolean
    }

function sizeText(bytes: number, t: Translate): string {
  return bytes >= 1024 * 1024 ? t("sizeMb", { n: (bytes / 1024 / 1024).toFixed(1) }) : t("sizeKb", { n: Math.max(1, Math.round(bytes / 1024)) })
}

export function RequisitesFromFileSheet({
  open,
  onOpenChange,
  subject,
  whose,
  fields,
  current,
  onTake,
  endpoint = "/api/v1/contracts/requisites/read",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Whose requisites these are, as the subtitle names them. */
  subject: string
  /** A counterparty's file, or our own («Наши реквизиты»). */
  whose: "theirs" | "ours"
  /** The host's fields, in its order. */
  fields: readonly ReadField[]
  /** What the host's form holds now. */
  current: Partial<Record<ReadField, string | null>>
  /** The ticked values go into the host's form. */
  onTake: (values: ReadValues) => void
  /** Who reads the file: the contracts module, or the settings of «Finance» for a company without it. */
  endpoint?: string
}) {
  const t = useTranslations("requisitesFile") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const [state, setState] = useState<State>({ step: "pick" })
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const close = (next: boolean) => {
    onOpenChange(next)
    if (!next) setState({ step: "pick" })
  }
  const label = (field: ReadField) => t(`field_${field}`)

  const send = async (body: FormData, label: string, detail: string, back: State) => {
    setState({ step: "reading", label, detail })
    body.set("whose", whose)
    const voen = (current.voen ?? "").replace(/\D/g, "")
    if (voen.length === 10) body.set("voen", voen)
    const res = await fetch(endpoint, { method: "POST", body }).catch(() => null)
    const json = res ? await res.json().catch(() => null) : null
    if (!res?.ok || !json?.success) {
      const code = json?.code as string | undefined
      const message =
        code === "AI_UNAVAILABLE" ? t(json?.reason === "budget_exceeded" ? "errBudget" : "errNoAi")
          : code === "FILE_TOO_LARGE" || code === "DOCX_TOO_LARGE" ? t("errTooLarge")
            : code === "IMAGE_TOO_LARGE" ? t("errImageTooLarge")
              : code === "UNSUPPORTED_FILE" ? t("errType")
                : code === "TEXT_TOO_LONG" ? t("errTextTooLong")
                  : code === "RATE_LIMITED" ? t("errRate")
                    : code === "DOCX_UNREADABLE" || code === "EMPTY" ? t("errEmpty")
                      : t("errFailed")
      setState(back.step === "paste" ? { ...back, error: message } : { step: "pick", error: message })
      return
    }
    const data = json.data as { source: ReadSource; values: ReadValues; checks: Partial<Record<ReadField, ReadProblem | "ok">>; register: RegisterCard | null; registerState: RegisterState }
    const comparison = compareRequisites(fields, current, data.values, data.checks, data.source, data.register)
    setState({
      step: "result",
      label,
      detail,
      source: data.source,
      comparison,
      ticked: new Set(comparison.change.filter((row) => row.take).map((row) => row.field)),
      asInFile: new Set(),
      registerState: data.registerState,
      sameOpen: false,
    })
  }

  const readFile = (file: File | undefined) => {
    if (!file) return
    const body = new FormData()
    body.set("file", file)
    void send(body, file.name, sizeText(file.size, t), { step: "pick" })
  }
  const readText = (text: string) => {
    if (!text.trim()) return setState({ step: "paste", text, error: t("errNoText") })
    const body = new FormData()
    body.set("text", text)
    void send(body, t("pastedText"), t("pastedChars", { n: text.length }), { step: "paste", text })
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    readFile(event.dataTransfer.files?.[0])
  }

  const result = state.step === "result" ? state : null
  const found = result ? result.comparison.change.length + result.comparison.broken.length + result.comparison.same.length : 0
  const ticked = result ? result.ticked.size : 0

  const toggle = (field: ReadField) =>
    setState((s) => {
      if (s.step !== "result") return s
      const next = new Set(s.ticked)
      if (next.has(field)) next.delete(field)
      else next.add(field)
      return { ...s, ticked: next }
    })

  // Picking a spelling is wanting the value: the row is ticked with it.
  const pick = (field: ReadField, which: "register" | "file") =>
    setState((s) => {
      if (s.step !== "result") return s
      const asInFile = new Set(s.asInFile)
      if (which === "file") asInFile.add(field)
      else asInFile.delete(field)
      return { ...s, asInFile, ticked: new Set([...s.ticked, field]) }
    })

  const take = () => {
    if (!result) return
    onTake(takenValues(result.comparison.change, result.ticked, result.asInFile))
    close(false)
  }

  // «В налоговой иначе» is not a line: such a row offers both spellings to pick from.
  const whyLine = (why: RowWhy) => {
    if (!why || why === "registerDiffers") return null
    const tone = why === "noRegister" || why === "picture" ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-400"
    const Icon = why === "noRegister" || why === "picture" ? Info : Check
    return (
      <p className={cn("flex items-start gap-1.5 text-xs", tone)}>
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        {t(`why_${why}`)}
      </p>
    )
  }

  const fileChip = (title: string, detail: string, action?: ReactNode) => (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><FileText className="h-4 w-4" aria-hidden /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{title}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
      {action}
    </div>
  )

  return (
    <Sheet open={open} onOpenChange={close}>
      <SheetContent side="right" closeLabel={tc("close")} className="flex w-full flex-col gap-0 p-0 sm:max-w-xl" data-testid="requisites-file-sheet">
        <SheetHeader className="border-b px-5 py-4 pr-12 text-left">
          <SheetTitle>{t("title")}</SheetTitle>
          <p className="text-sm text-muted-foreground">{t("subtitle", { name: subject || "—" })}</p>
        </SheetHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {(state.step === "pick" || state.step === "paste") && (
            <>
              {state.error && (
                <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert" data-testid="requisites-file-error">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {state.error}
                </p>
              )}
              {state.step === "pick" ? (
                <>
                  <div
                    onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    className={cn(
                      "flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-5 py-8 text-center transition-colors",
                      dragging ? "border-primary bg-primary/10" : "border-primary/40 bg-primary/5",
                    )}
                    data-testid="requisites-file-drop"
                  >
                    <span className="grid h-12 w-12 place-items-center rounded-full bg-card text-primary"><Upload className="h-5 w-5" aria-hidden /></span>
                    <p className="text-base font-semibold">{t("dropTitle")}</p>
                    <p className="max-w-sm text-sm text-muted-foreground">{t("dropText")}</p>
                    <input
                      ref={input}
                      type="file"
                      accept={ACCEPT}
                      className="hidden"
                      onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = "" }}
                      data-testid="requisites-file-input"
                    />
                    <Button type="button" className="mt-1" onClick={() => input.current?.click()} data-testid="requisites-file-pick">
                      <FileText className="mr-1.5 h-4 w-4" aria-hidden /> {t("pick")}
                    </Button>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">{t("or")}</div>
                  <Button type="button" variant="outline" className="w-full" onClick={() => setState({ step: "paste", text: "" })} data-testid="requisites-file-paste">
                    <ClipboardPaste className="mr-1.5 h-4 w-4" aria-hidden /> {t("paste")}
                  </Button>
                </>
              ) : (
                <div className="space-y-2">
                  <label htmlFor="requisites-file-text" className="text-sm font-semibold">{t("pasteLabel")}</label>
                  <Textarea
                    id="requisites-file-text"
                    rows={10}
                    value={state.text}
                    onChange={(event) => setState({ step: "paste", text: event.target.value })}
                    placeholder={t("pastePlaceholder")}
                    data-testid="requisites-file-text"
                  />
                  <div className="flex flex-wrap justify-between gap-2">
                    <Button type="button" variant="outline" onClick={() => setState({ step: "pick" })}>{t("backToFile")}</Button>
                    <Button type="button" onClick={() => readText(state.text)} data-testid="requisites-file-read-text">{t("readText")}</Button>
                  </div>
                </div>
              )}
            </>
          )}

          {state.step === "reading" && (
            <div className="space-y-4" aria-busy="true">
              {fileChip(state.label, state.detail)}
              <p className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="requisites-file-reading">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {t("reading")}
              </p>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full w-1/3 animate-pulse rounded-full bg-primary" /></div>
            </div>
          )}

          {result && (
            <div className="space-y-4" data-testid="requisites-file-result">
              {fileChip(result.label, result.detail,
                <Button type="button" size="sm" variant="outline" onClick={() => setState({ step: "pick" })} data-testid="requisites-file-replace">{t("replace")}</Button>)}

              {found === 0 ? (
                <p className="rounded-lg bg-muted px-3 py-3 text-sm" data-testid="requisites-file-nothing">{t("nothing")}</p>
              ) : (
                <>
                  {result.comparison.otherCompany && (
                    <p className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert" data-testid="requisites-file-other-company">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      {t("otherCompany", { file: result.comparison.otherCompany.file, ours: result.comparison.otherCompany.ours })}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
                    {result.comparison.change.length > 0 && <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-primary">{t("countChange", { n: result.comparison.change.length })}</span>}
                    {result.comparison.broken.length > 0 && <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-destructive">{t("countBroken", { n: result.comparison.broken.length })}</span>}
                    {result.comparison.same.length > 0 && <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">{t("countSame", { n: result.comparison.same.length })}</span>}
                    {result.comparison.missing.length > 0 && <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">{t("countMissing", { n: result.comparison.missing.length })}</span>}
                  </div>

                  {result.comparison.change.length > 0 && (
                    <section className="space-y-2" aria-label={t("groupChange")}>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{t("groupChange")}</h3>
                      {result.comparison.change.map((row) => {
                        const on = result.ticked.has(row.field)
                        return (
                          <div key={row.field} className={cn("grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-xl border p-3", on ? "border-primary/40 bg-primary/5" : "bg-card")} data-testid={`requisites-file-change-${row.field}`}>
                            <p className="text-sm font-semibold">{label(row.field)}</p>
                            <label className={cn("row-span-1 flex cursor-pointer items-center gap-2 self-start rounded-lg border bg-card px-2.5 py-1 text-sm font-semibold", on && "border-primary")}>
                              <input type="checkbox" checked={on} onChange={() => toggle(row.field)} className="h-4 w-4 accent-[hsl(var(--primary))]" data-testid={`requisites-file-take-${row.field}`} />
                              {on ? t("take") : t("dontTake")}
                            </label>
                            <p className="col-span-2 min-w-0 break-words text-xs text-muted-foreground">
                              {t("now")}: {row.was ? (on ? <s>{row.was}</s> : row.was) : "—"}
                            </p>
                            {row.why === "registerDiffers" && row.register ? (
                              // The register and the file write it otherwise: both are shown, the register's is taken
                              // unless the person picks the file's.
                              <div role="radiogroup" aria-label={t("pickTitle")} className="col-span-2 space-y-1.5" data-testid={`requisites-file-pick-${row.field}`}>
                                <p className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {t("pickTitle")}
                                </p>
                                {(["register", "file"] as const).map((which) => {
                                  const chosen = (which === "file") === result.asInFile.has(row.field)
                                  return (
                                    <label
                                      key={which}
                                      className={cn("flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-sm", chosen ? "border-primary bg-card" : "bg-card/60 text-muted-foreground")}
                                    >
                                      <input
                                        type="radio"
                                        name={`requisites-pick-${row.field}`}
                                        checked={chosen}
                                        onChange={() => pick(row.field, which)}
                                        className="mt-1 h-3.5 w-3.5 accent-[hsl(var(--primary))]"
                                        data-testid={`requisites-file-pick-${row.field}-${which}`}
                                      />
                                      <span className="min-w-0">
                                        <span className="block text-[11px] font-semibold text-muted-foreground">{t(which === "register" ? "pickRegister" : "pickFile")}</span>
                                        <span className={cn("block break-words", chosen && "font-semibold text-foreground")}>{which === "register" ? row.register : row.now}</span>
                                      </span>
                                    </label>
                                  )
                                })}
                              </div>
                            ) : (
                              <>
                                <p className={cn("col-span-2 flex min-w-0 items-start gap-1.5 break-all text-sm font-semibold", MONO.includes(row.field) && "font-mono")}>
                                  <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {row.now}
                                </p>
                                <div className="col-span-2">{whyLine(row.why)}</div>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </section>
                  )}

                  {result.comparison.broken.length > 0 && (
                    <section className="space-y-2" aria-label={t("groupBroken")}>
                      <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{t("groupBroken")}</h3>
                      {result.comparison.broken.map((row) => (
                        <div key={row.field} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-xl border border-destructive/40 bg-destructive/5 p-3" data-testid={`requisites-file-broken-${row.field}`}>
                          <p className="text-sm font-semibold">{label(row.field)}</p>
                          <span className="flex items-center gap-1.5 self-start rounded-lg border border-destructive/40 bg-card px-2.5 py-1 text-xs font-semibold text-destructive">
                            <Lock className="h-3.5 w-3.5" aria-hidden /> {t("cannotTake")}
                          </span>
                          <p className="col-span-2 min-w-0 break-words text-xs text-muted-foreground">{t("now")}: {row.was || "—"}</p>
                          <p className={cn("col-span-2 flex min-w-0 items-start gap-1.5 break-all text-sm font-semibold", MONO.includes(row.field) && "font-mono")}>
                            <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {row.now}
                          </p>
                          <p className="col-span-2 flex items-start gap-1.5 text-xs font-semibold text-destructive">
                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden /> {t(`problem_${row.problem}`)}
                          </p>
                        </div>
                      ))}
                    </section>
                  )}

                  {result.comparison.same.length > 0 && (
                    <div className="rounded-xl border">
                      <button
                        type="button"
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm font-semibold"
                        aria-expanded={result.sameOpen}
                        onClick={() => setState({ ...result, sameOpen: !result.sameOpen })}
                        data-testid="requisites-file-same"
                      >
                        {t("groupSame", { fields: result.comparison.same.map((row) => label(row.field)).join(", ") })}
                        <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", result.sameOpen && "rotate-180")} aria-hidden />
                      </button>
                      {result.sameOpen && (
                        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 px-3 pb-3 text-sm">
                          {result.comparison.same.map((row) => (
                            <div key={row.field} className="contents">
                              <dt className="text-muted-foreground">{label(row.field)}</dt>
                              <dd className={cn("min-w-0 break-words", MONO.includes(row.field) && "font-mono")}>{row.value}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5 text-xs text-muted-foreground">
                    {result.comparison.missing.length > 0 && (
                      <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t("missing", { fields: result.comparison.missing.map(label).join(", ") })}</p>
                    )}
                    {(result.source === "pdf" || result.source === "image") && (
                      <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t("pictureNote")}</p>
                    )}
                    {result.registerState === "unavailable" && <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t("registerUnavailable")}</p>}
                    {result.registerState === "notFound" && <p className="flex items-start gap-1.5"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t("registerNotFound")}</p>}
                    <p className="flex items-start gap-1.5"><Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{t("notStored")}</p>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-muted/40 px-5 py-3">
          {result && found > 0 ? (
            <>
              <Button type="button" variant="outline" onClick={() => close(false)}>{tc("cancel")}</Button>
              <Button type="button" size="lg" className="flex-1 sm:flex-none" onClick={take} disabled={ticked === 0} data-testid="requisites-file-apply">
                {ticked === 0 ? t("takeNone") : t("takeN", { n: ticked })}
              </Button>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="h-3.5 w-3.5" aria-hidden />{t("nothingChanges")}</span>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                <X className="mr-1 h-4 w-4" aria-hidden /> {tc("cancel")}
              </Button>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
