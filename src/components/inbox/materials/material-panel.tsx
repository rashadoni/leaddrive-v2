"use client"

/**
 * One material beside the list: a new one, or one that is kept. Everything that decides where it goes is said by
 * the functions the sender asks (lib/inbox/materials/limits), so the panel cannot promise what will not leave.
 * The file is made ready in the browser and travels only with «Yadda saxla».
 */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react"
import Link from "next/link"
import { ArrowLeft, Check, Info, Loader2, Minus, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { PANEL_FRAME, type PanelPlace } from "@/components/side-panel"
import { MaterialPicture } from "@/components/inbox/materials/material-picture"
import { MATERIAL_CHANNEL_NAMES, useMaterialWords, type ShownMaterial } from "@/components/inbox/materials/material-words"
import { nameFromFile, prepareMaterialFile, releasePrepared, type PreparedMaterial } from "@/lib/client/material-file"
import { sendInParts } from "@/lib/client/send-in-parts"
import { MATERIAL_CHANNELS, MATERIAL_LANGUAGES, MATERIAL_NAME_MAX, MATERIAL_WHEN_MAX, materialLink, type MaterialLanguage } from "@/lib/inbox/materials/limits"
import type { MaterialProblem, MaterialView } from "@/lib/inbox/materials/store"
import { cn } from "@/lib/utils"

const ENDPOINT = "/api/v1/inbox/materials"
const UPLOAD = "/api/v1/inbox/upload/parts"
/** What the file dialog offers; the browser's own list of pictures would hide a HEIC on a phone. */
const ACCEPT = ".jpg,.jpeg,.png,.webp,.heic,.heif,.gif,.mp4,.mov,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"

type Body = { as: "file"; prepared: PreparedMaterial } | { as: "link"; url: string }
type Where = "name" | "when" | "link" | "file" | "form"

export function MaterialPanel({ material, mayEdit, place, firstFile, onClose, onSaved, onDeleted, onDirty }: {
  /** null — a new one. */
  material: MaterialView | null
  mayEdit: boolean
  place: PanelPlace
  /** Dropped on the list: the panel opens with it. */
  firstFile: File | null
  onClose: () => void
  onSaved: (id: string) => Promise<void>
  onDeleted: (name: string) => Promise<void>
  onDirty: (dirty: boolean) => void
}) {
  const { t, weight, kindOf, verdict } = useMaterialWords()
  const [body, setBody] = useState<Body | null>(null)
  const [name, setName] = useState(material?.name ?? "")
  const [when, setWhen] = useState(material?.whenToSend ?? "")
  const [language, setLanguage] = useState<MaterialLanguage>(material?.language ?? "any")
  /** The drop zone is shown again over a material that has a file. */
  const [replacing, setReplacing] = useState(false)
  const [linkDraft, setLinkDraft] = useState("")
  const [problems, setProblems] = useState<Partial<Record<Where, string>>>({})
  const [preparing, setPreparing] = useState(false)
  const [over, setOver] = useState(false)
  const [sent, setSent] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [removing, setRemoving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const whenField = useRef<HTMLTextAreaElement>(null)
  const linkField = useRef<HTMLInputElement>(null)
  const panel = useRef<HTMLElement>(null)
  const turn = useRef(0)
  const fileName = useRef<string | null>(null)

  const dirty = mayEdit && (body !== null || name !== (material?.name ?? "") || when !== (material?.whenToSend ?? "") || language !== (material?.language ?? "any"))
  useEffect(() => { onDirty(dirty) }, [dirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  const prepared = body?.as === "file" ? body.prepared : null
  const shownPrepared = useRef<PreparedMaterial | null>(null)
  useEffect(() => {
    if (shownPrepared.current && shownPrepared.current !== prepared) releasePrepared(shownPrepared.current)
    shownPrepared.current = prepared
  }, [prepared])
  useEffect(() => () => releasePrepared(shownPrepared.current), [])

  const change = (where: Where | null, act: () => void) => {
    act()
    setSaved(false)
    if (where) setProblems((now) => ({ ...now, [where]: undefined, form: undefined }))
  }

  async function take(files: File[]) {
    const file = files[0]
    if (!file || saving) return
    const mine = ++turn.current
    setPreparing(true)
    setSaved(false)
    setProblems({})
    const ready = await prepareMaterialFile(file)
    // Another file was chosen while this one was being read.
    if (mine !== turn.current) { if (!("refused" in ready)) releasePrepared(ready); return }
    setPreparing(false)
    if ("refused" in ready) {
      setProblems({ file: ready.refused === "too_big" ? t("fileTooBig", { size: weight(ready.sizeBytes, true) }) : t(ready.refused === "type" ? "fileType" : "fileUnreadable") })
      return
    }
    setBody({ as: "file", prepared: ready })
    setReplacing(false)
    // A name taken from the last file follows the file; one the person wrote stays.
    if (!name.trim() || name === fileName.current) {
      fileName.current = nameFromFile(file.name)
      setName(fileName.current)
    }
    if (files.length > 1) setProblems({ form: t("oneByOne") })
  }
  const takeFirst = useRef(take)
  useEffect(() => { takeFirst.current = take })
  useEffect(() => { if (firstFile) void takeFirst.current([firstFile]) }, [firstFile])

  function takeLink() {
    const url = materialLink(linkDraft)
    if (!url) {
      setProblems({ link: t("linkBad") })
      linkField.current?.focus()
      return
    }
    change("link", () => { setBody({ as: "link", url }); setReplacing(false); setLinkDraft("") })
    window.setTimeout(() => (name.trim() ? whenField : nameField).current?.focus(), 0)
  }

  const shown: ShownMaterial | null = body?.as === "file"
    ? { ...body.prepared, name, linkUrl: null, thumbUrl: body.prepared.preview, fileUrl: null }
    : body?.as === "link" ? { kind: "link", mimeType: null, sizeBytes: null, name, linkUrl: body.url, thumbUrl: null }
      : material
  const choosing = mayEdit && (!shown || replacing)

  function say(problem: MaterialProblem): Partial<Record<Where, string>> {
    switch (`${problem.field}:${problem.problem}`) {
      case "name:empty": return { name: t("nameMissing") }
      case "name:long": return { name: t("tooLong", { max: MATERIAL_NAME_MAX }) }
      case "when:empty": return { when: t("whenMissing") }
      case "when:long": return { when: t("tooLong", { max: MATERIAL_WHEN_MAX }) }
      case "link:invalid": return { link: t("linkBad") }
      case "limit:many": return { form: t("tooMany") }
      default: return problem.field === "file" ? { file: t("fileRefused") } : { form: t("saveFailed") }
    }
  }

  async function uploadFile(ready: PreparedMaterial): Promise<{ fileUrl: string; thumbUrl: string | null } | null> {
    const total = ready.file.size + (ready.thumb?.size ?? 0)
    let done = 0
    const step = (bytes: number) => { done += bytes; setSent(Math.min(99, Math.round((done / total) * 100))) }
    setSent(0)
    const file = await sendInParts<{ url: string }>(UPLOAD, ready.file, ready.file.name, step)
    if (!file.ok || !file.data?.url) {
      setProblems(!file.ok && file.refusal !== "network" && file.refusal !== "server" ? { file: t("fileRefused") } : { form: t("uploadFailed") })
      return null
    }
    const thumb = ready.thumb ? await sendInParts<{ url: string }>(UPLOAD, new File([ready.thumb], "thumb.jpg", { type: "image/jpeg" }), "thumb.jpg", step) : null
    return { fileUrl: file.data.url, thumbUrl: thumb?.ok ? thumb.data?.url ?? null : null }
  }

  async function save() {
    if (saving || preparing) return
    const missing: Partial<Record<Where, string>> = {}
    if (!shown) missing.file = t("fileMissing")
    if (!name.trim()) missing.name = t("nameMissing")
    if (!when.trim()) missing.when = t("whenMissing")
    if (Object.keys(missing).length > 0) {
      setProblems(missing)
      if (!missing.file) (missing.name ? nameField : whenField).current?.focus()
      return
    }
    setSaving(true)
    setProblems({})
    try {
      const payload: Record<string, unknown> = { name: name.trim(), whenToSend: when.trim(), language }
      if (body?.as === "link") payload.linkUrl = body.url
      if (body?.as === "file") {
        const uploaded = await uploadFile(body.prepared)
        if (!uploaded) return
        Object.assign(payload, uploaded, { originalName: body.prepared.originalName })
      }
      const res = await fetch(material ? `${ENDPOINT}/${material.id}` : ENDPOINT, {
        method: material ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const json = (await res.json().catch(() => null)) as { data?: MaterialView } & Partial<MaterialProblem> | null
      if (!res.ok || !json?.data) {
        setProblems(json?.field && json.problem ? say({ field: json.field, problem: json.problem }) : { form: t(res.status === 403 ? "forbidden" : res.status === 404 ? "gone" : "saveFailed") })
        return
      }
      setName(json.data.name)
      setWhen(json.data.whenToSend)
      setBody(null)
      setSaved(true)
      await onSaved(json.data.id)
    } catch {
      setProblems({ form: t("saveFailed") })
    } finally {
      setSaving(false)
      setSent(null)
    }
  }

  const drop = {
    onDragOver: (event: DragEvent) => { event.preventDefault(); setOver(true) },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); void take(Array.from(event.dataTransfer.files)) },
  }
  const full = place === "full"
  // On a phone the panel is the whole screen: whoever reads with a screen reader is taken to it.
  useEffect(() => { if (full) panel.current?.focus({ preventScroll: true }) }, [full])
  const linkKey = (event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); takeLink() } }

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={material?.name ?? t("panelNew")}
      data-testid="material-panel"
      data-place={place}
      className={cn("flex min-w-0 flex-col border-l border-border bg-card text-sm text-card-foreground shadow-[-8px_0_24px_rgba(15,27,45,0.06)] outline-none animate-in fade-in slide-in-from-right-4 duration-200 motion-reduce:animate-none", PANEL_FRAME[place])}
    >
      <header className="flex flex-none items-center gap-2 border-b border-border px-4 py-2.5">
        {full && <Button variant="outline" onClick={onClose}><ArrowLeft aria-hidden="true" />{t("title")}</Button>}
        <h2 className={cn("min-w-0 flex-1 truncate text-base font-semibold", full && "text-right")}>{t(material ? "panelEdit" : "panelNew")}</h2>
        {!full && <Button variant="outline" size="icon" aria-label={t("close")} title={t("close")} onClick={onClose}><X aria-hidden="true" /></Button>}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {shown && !choosing && <MaterialPicture kind={shown.kind} src={shown.thumbUrl} className="aspect-[16/8.4] w-full" />}
        <div className="grid gap-4 p-4">
          {choosing && (
            <div className="grid gap-4">
              <button
                type="button"
                disabled={preparing || saving}
                onClick={() => input.current?.click()}
                {...drop}
                data-testid="material-drop"
                className={cn("grid w-full justify-items-center gap-1 rounded-xl border-2 border-dashed px-4 py-7 text-center transition-colors hover:border-orange-500 hover:bg-orange-50/60 dark:hover:bg-orange-950/20", over ? "border-orange-500 bg-orange-50/60 dark:bg-orange-950/20" : problems.file ? "border-destructive" : "border-input")}
              >
                {preparing ? <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-orange-600" /> : <Upload aria-hidden="true" className="h-6 w-6 text-orange-600" />}
                <span className="mt-1 font-semibold">{t(preparing ? "preparing" : "dropTitle")}</span>
                <span className="text-xs text-muted-foreground">{t("dropKinds")}</span>
              </button>
              {problems.file && <Problem>{problems.file}</Problem>}
              <div className="grid gap-1.5">
                <Label htmlFor="material-link">{t("orLink")}</Label>
                <div className="flex gap-2">
                  <Input ref={linkField} id="material-link" type="url" inputMode="url" placeholder="https://youtube.com/…" value={linkDraft} aria-invalid={!!problems.link} className={problems.link ? "border-destructive" : ""} onKeyDown={linkKey} onChange={(event) => change("link", () => setLinkDraft(event.target.value))} />
                  <Button variant="outline" onClick={takeLink} disabled={saving}>{t("linkTake")}</Button>
                </div>
                {problems.link && <Problem>{problems.link}</Problem>}
              </div>
              {replacing && <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => { setReplacing(false); setProblems({}) }}>{t("keepFile")}</Button>}
              {!material && <Note>{t("role")}</Note>}
            </div>
          )}

          {shown && !choosing && (
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{shown.kind === "link" ? shown.linkUrl?.replace(/^https:\/\/(www\.)?/u, "") : shown.originalName || shown.name}</p>
                <p className="text-xs text-muted-foreground">{kindOf(shown)}{shown.sizeBytes ? ` · ${weight(shown.sizeBytes)}` : ""}</p>
              </div>
              {!body && (material?.fileUrl || material?.linkUrl) && (
                <Button asChild variant="ghost" size="sm"><a href={material.fileUrl ?? material.linkUrl ?? "#"} target="_blank" rel="noopener noreferrer">{t("open")}</a></Button>
              )}
              {mayEdit && <Button variant="outline" size="sm" disabled={saving} onClick={() => setReplacing(true)} data-testid="material-replace">{t("replace")}</Button>}
            </div>
          )}
          {prepared?.shrunkFrom && !choosing && <Note tone="good">{t("shrunk", { before: weight(prepared.shrunkFrom), after: weight(prepared.sizeBytes) })}</Note>}

          {shown && (mayEdit ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="material-name">{t("name")}</Label>
                <Input ref={nameField} id="material-name" value={name} maxLength={MATERIAL_NAME_MAX} aria-invalid={!!problems.name} className={problems.name ? "border-destructive" : ""} onChange={(event) => change("name", () => setName(event.target.value))} />
                {problems.name ? <Problem>{problems.name}</Problem> : <p className="text-xs text-muted-foreground">{t("nameHint")}</p>}
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="material-when">{t("when")}</Label>
                <Textarea ref={whenField} id="material-when" rows={2} value={when} maxLength={MATERIAL_WHEN_MAX} placeholder={t("whenPlaceholder")} aria-invalid={!!problems.when} className={cn("min-h-[64px]", problems.when && "border-destructive")} onChange={(event) => change("when", () => setWhen(event.target.value))} />
                {problems.when ? <Problem>{problems.when}</Problem> : <p className="text-xs text-muted-foreground">{t("whenHint")}</p>}
              </div>
              <div className="grid gap-1.5" role="group" aria-label={t("language")}>
                <p className="font-medium">{t("language")}</p>
                <div className="flex flex-wrap gap-1.5">
                  {MATERIAL_LANGUAGES.map((option) => (
                    <Button key={option} size="sm" variant={language === option ? "selected" : "outline"} aria-pressed={language === option} onClick={() => change(null, () => setLanguage(option))}>{t(`languages.${option}`)}</Button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <dl className="grid gap-3">
              <div><dt className="text-xs text-muted-foreground">{t("name")}</dt><dd className="font-semibold">{shown.name}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("when")}</dt><dd>{material?.whenToSend}</dd></div>
              <div><dt className="text-xs text-muted-foreground">{t("language")}</dt><dd>{t(`languages.${material?.language ?? "any"}`)}</dd></div>
            </dl>
          ))}

          {shown && (
            <div>
              <p className="mb-1 font-medium">{t("where")}</p>
              <ul className="divide-y divide-border" data-testid="material-channels">
                {MATERIAL_CHANNELS.map((channel) => {
                  const said = verdict(shown, channel)
                  return (
                    <li key={channel} className="flex items-start gap-2 py-1.5">
                      {said.goes ? <Check aria-hidden="true" className="mt-0.5 h-4 w-4 flex-none text-emerald-600" /> : <Minus aria-hidden="true" className="mt-0.5 h-4 w-4 flex-none text-amber-700 dark:text-amber-400" />}
                      <span className="w-20 flex-none font-semibold">{MATERIAL_CHANNEL_NAMES[channel]}</span>
                      <span className={said.goes ? "text-muted-foreground" : "text-amber-800 dark:text-amber-300"}>{said.text}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {material?.sent && (
            <p className="text-muted-foreground" data-testid="material-use">
              {material.sent.customers === 0 ? t("useNone") : t("use", { customers: material.sent.customers, rule: material.sent.rule, staff: material.sent.staff, ai: material.sent.ai })}
            </p>
          )}
          {material?.rules && material.rules.length > 0 && (
            <p className="text-muted-foreground">
              {t("usedByRules")} <Link href="/inbox/chatbot-rules" className="font-medium text-foreground underline underline-offset-2">{material.rules.map((rule) => `«${rule}»`).join(", ")}</Link>
            </p>
          )}
          {shown && mayEdit && !material && <Note tone="careful">{t("warning")}</Note>}
          {!mayEdit && <Note>{t("role")}</Note>}
        </div>
      </div>

      {mayEdit && shown && (
        <footer className="flex flex-none flex-wrap items-center gap-2 border-t border-border px-4 py-3">
          {problems.form && <div className="basis-full"><Problem>{problems.form}</Problem></div>}
          <Button onClick={() => void save()} disabled={saving || preparing || (!!material && !dirty)} data-testid="material-save">
            {saving && <Loader2 aria-hidden="true" className="animate-spin" />}
            {saving && sent !== null ? t("uploading", { percent: sent }) : t("save")}
          </Button>
          {saved && !dirty && <span role="status" className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400"><Check aria-hidden="true" className="h-4 w-4" />{t("saved")}</span>}
          {material && <Button variant="ghost" className="ml-auto text-destructive" disabled={saving} onClick={() => setRemoving(true)} data-testid="material-delete">{t("delete")}</Button>}
        </footer>
      )}

      {material && (
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={t("deleteTitle")}
          itemName={material.name}
          description={material.rules && material.rules.length > 0 ? t("deleteTextRules", { rules: material.rules.map((rule) => `«${rule}»`).join(", ") }) : t("deleteText")}
          confirmLabel={t("delete")}
          onConfirm={async () => {
            const res = await fetch(`${ENDPOINT}/${material.id}`, { method: "DELETE" })
            // Somebody has already taken it out: the list is what is stale, not the wish.
            if (!res.ok && res.status !== 404) throw new Error(t("deleteFailed"))
            await onDeleted(material.name)
          }}
        />
      )}
      <input ref={input} type="file" accept={ACCEPT} className="hidden" data-testid="material-file" onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; void take(files) }} />
    </aside>
  )
}

function Problem({ children }: { children: string }) {
  return <p role="alert" className="text-xs text-destructive" data-testid="field-problem">{children}</p>
}

function Note({ children, tone }: { children: string; tone?: "good" | "careful" }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-lg px-3 py-2 text-xs", tone === "good" ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200" : tone === "careful" ? "bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200" : "bg-muted text-muted-foreground")}>
      {tone === "good" ? <Check aria-hidden="true" className="mt-px h-3.5 w-3.5 flex-none" /> : <Info aria-hidden="true" className="mt-px h-3.5 w-3.5 flex-none" />}
      <span>{children}</span>
    </p>
  )
}
