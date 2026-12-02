"use client"

/**
 * The template page (owner 2026-12-02, mock «Шаблон договора», «все нужны»). It replaces the
 * «Yeni şablon» window, where the variables stood above the clauses and nothing said how the two
 * were connected: here the text is written first, a field is inserted into it with «+ Field» and
 * shows as a labelled chip, and the right side lists what the CRM fills, what the wizard asks and
 * what is wrong — and shows the contract the manager would get.
 *
 * The template is stored as before (`{{name}}` in clause bodies, a variables list), so templates made
 * earlier open here unchanged. The model — what the text uses, the variables to save, the preview —
 * is src/lib/clm/template-model.ts; what makes a template unusable — template-check.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { EditorContent, Node, mergeAttributes, useEditor, type Editor, type JSONContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { ArrowDown, ArrowLeft, ArrowUp, Library, Loader2, Plus, Trash2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { HelpButton } from "@/components/help/help-button"
import { cn } from "@/lib/utils"
import { CONTRACT_TYPES, contractTypeLabel } from "@/lib/clm/contract-type-label"
import { isStandardField, OPENING_PART_FIELDS, STANDARD_FIELD_NAMES, TERM_FIELD_NAMES } from "@/lib/clm/standard-fields"
import {
  bodyPieces,
  clauseShow,
  conditionalOf,
  fieldsOf,
  previewClauses,
  questionName,
  templateOutline,
  variablesToSave,
  type ClauseShow,
  type TemplateQuestion,
} from "@/lib/clm/template-model"
import { latinVariableName, templateProblems, type TemplateProblem } from "@/lib/contract-lifecycle/template-check"

type Translate = (key: string, values?: Record<string, string | number>) => string

interface Clause {
  id: string
  title: string
  body: string
  conditional?: { var: string; equals: string | number | boolean }
}

interface LibraryClause {
  id: string
  title: string
  body: string
  status: string
}

type FieldKind = "auto" | "asked" | "missing"
type Describe = (name: string) => { label: string; kind: FieldKind }

const CHIP: Record<FieldKind, string> = {
  auto: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
  asked: "bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  missing: "bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300",
}
const CHIP_BASE = "inline-flex items-center rounded-md px-1.5 text-[13px] font-semibold leading-6 whitespace-nowrap"

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/** One problem of a template in words, and how many more there are. */
export function templateProblemText(t: Translate, problems: readonly TemplateProblem[]): string {
  const [problem] = problems
  const first =
    problem.code === "variable_name"
      ? t("checkVariableName", { name: problem.name, suggest: latinVariableName(problem.name) })
      : problem.code === "bad_reference"
        ? t("checkBadReference", { clause: problem.clause, text: problem.text })
        : problem.code === "undeclared"
          ? t("checkUndeclared", { clause: problem.clause, name: problem.name })
          : t("checkConditionVariable", { clause: problem.clause, name: problem.name })
  return problems.length > 1 ? `${first} ${t("checkMore", { count: problems.length - 1 })}` : first
}

// ─── The clause text: TipTap with a field chip ───────────────────────────────

/** Where the field chips read their words from. */
class LabelSource {
  constructor(private describe: Describe) {}
  set(describe: Describe) {
    this.describe = describe
  }
  of(name: string) {
    return this.describe(name)
  }
}

function fieldNode(labels: LabelSource) {
  return Node.create({
    name: "templateField",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    addAttributes() {
      return {
        name: {
          default: "",
          parseHTML: (element: HTMLElement) => element.getAttribute("data-field") ?? "",
          renderHTML: (attributes: { name: string }) => ({ "data-field": attributes.name }),
        },
        // Which words the chip was drawn with. ProseMirror keeps the DOM of a node that did not
        // change, so a renamed question is redrawn by changing this — it is never stored.
        drawn: { default: "", rendered: false },
      }
    },
    parseHTML() {
      return [{ tag: "span[data-field]" }]
    },
    renderHTML({ node, HTMLAttributes }) {
      const field = labels.of(node.attrs.name as string)
      return ["span", mergeAttributes(HTMLAttributes, { class: cn(CHIP_BASE, CHIP[field.kind], "mx-px align-baseline"), contenteditable: "false", "data-kind": field.kind }), field.label]
    },
    renderText({ node }) {
      return `{{${node.attrs.name as string}}}`
    },
  })
}

/** A clause body as an editor document: a paragraph per line, a chip per field. */
function toDoc(body: string): JSONContent {
  return {
    type: "doc",
    content: body.split("\n").map((line) => {
      const content = bodyPieces(line)
        .filter((piece) => ("field" in piece ? true : piece.text.length > 0))
        .map((piece) => ("field" in piece ? { type: "templateField", attrs: { name: piece.field } } : { type: "text", text: piece.text }))
      return content.length > 0 ? { type: "paragraph", content } : { type: "paragraph" }
    }),
  }
}

function fromDoc(doc: JSONContent): string {
  return (doc.content ?? [])
    .map((block) =>
      (block.content ?? [])
        .map((node) => (node.type === "text" ? node.text ?? "" : node.type === "templateField" ? `{{${String(node.attrs?.name ?? "")}}}` : ""))
        .join(""),
    )
    .join("\n")
}

/** `{{name}}` typed or pasted as plain text — it becomes a chip when the text is left. */
function hasLooseField(doc: JSONContent): boolean {
  return (doc.content ?? []).some((block) => (block.content ?? []).some((node) => node.type === "text" && fieldsOf(node.text ?? "").length > 0))
}

function ClauseText({
  clause,
  describe,
  labelsKey,
  placeholder,
  onBody,
  onFocus,
  register,
}: {
  clause: Clause
  describe: Describe
  labelsKey: string
  placeholder: string
  onBody: (body: string) => void
  onFocus: () => void
  register: (id: string, editor: Editor | null) => void
}) {
  // The words of the chips change while the editor lives (a question renamed): the field node asks
  // this holder, which follows the latest `describe`.
  const [labels] = useState(() => new LabelSource(describe))
  const handlers = useRef({ onBody, onFocus })
  useEffect(() => {
    handlers.current = { onBody, onFocus }
    labels.set(describe)
  })
  const editor = useEditor({
    immediatelyRender: false,
    extensions: [
      StarterKit.configure({
        blockquote: false, bold: false, bulletList: false, code: false, codeBlock: false, dropcursor: false, hardBreak: false,
        heading: false, horizontalRule: false, italic: false, listItem: false, listKeymap: false, link: false,
        orderedList: false, strike: false, underline: false, trailingNode: false,
      }),
      fieldNode(labels),
    ],
    content: toDoc(clause.body),
    editorProps: {
      attributes: {
        class: "min-h-[4.5rem] rounded-lg border bg-muted/30 px-3 py-2 text-sm leading-7 outline-none focus:border-primary/50 [&_p]:min-h-7",
        "aria-label": placeholder,
        "data-testid": `clause-text-${clause.id}`,
      },
    },
    onUpdate: ({ editor: e }) => handlers.current.onBody(fromDoc(e.getJSON())),
    onFocus: () => handlers.current.onFocus(),
    onBlur: ({ editor: e }) => {
      const doc = e.getJSON()
      if (hasLooseField(doc)) e.commands.setContent(toDoc(fromDoc(doc)), { emitUpdate: false })
    },
  })
  useEffect(() => {
    register(clause.id, editor)
    return () => register(clause.id, null)
  }, [clause.id, editor, register])
  // A body changed from outside (a field removed from the side panel) is put into the editor.
  useEffect(() => {
    if (editor && fromDoc(editor.getJSON()) !== clause.body) editor.commands.setContent(toDoc(clause.body), { emitUpdate: false })
  }, [clause.body, editor])
  // A question renamed or made: the chips are drawn again with their new words.
  useEffect(() => {
    if (!editor) return
    const { tr, doc } = editor.state
    doc.descendants((node, pos) => {
      if (node.type.name === "templateField" && node.attrs.drawn !== labelsKey) tr.setNodeMarkup(pos, undefined, { ...node.attrs, drawn: labelsKey })
    })
    if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false))
  })
  return <EditorContent editor={editor} />
}

// ─── The page ────────────────────────────────────────────────────────────────

type QuestionForm = { mode: "new"; clauseId: string | null } | { mode: "edit"; name: string }
type QuestionDraft = { label: string; type: TemplateQuestion["type"]; placeholder: string; required: boolean }
const EMPTY_DRAFT: QuestionDraft = { label: "", type: "string", placeholder: "", required: true }
const TYPES: TemplateQuestion["type"][] = ["string", "number", "date", "boolean"]

export function TemplatePage({ templateId }: { templateId: string | null }) {
  const t = useTranslations("templatePage") as unknown as Translate
  const tt = useTranslations("contractTemplates") as unknown as Translate & { has: (key: string) => boolean }
  const tcon = useTranslations("contracts") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const router = useRouter()

  const [loading, setLoading] = useState(templateId !== null)
  const [loadError, setLoadError] = useState(false)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [contractType, setContractType] = useState("service_agreement")
  const [duration, setDuration] = useState("")
  const [clauses, setClauses] = useState<Clause[]>(() => [{ id: newId(), title: "", body: "" }])
  const [questions, setQuestions] = useState<TemplateQuestion[]>([])
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuSearch, setMenuSearch] = useState("")
  const [form, setForm] = useState<QuestionForm | null>(null)
  const [draft, setDraft] = useState<QuestionDraft>(EMPTY_DRAFT)
  const [tab, setTab] = useState<"fields" | "preview">("fields")
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({})
  const [libraryOpen, setLibraryOpen] = useState(false)
  const editors = useRef(new Map<string, Editor>())
  const lastClause = useRef<string | null>(null)

  useEffect(() => {
    if (!templateId) return
    let alive = true
    fetch(`/api/v1/contract-templates/${templateId}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        if (!alive) return
        const tpl = json.data
        setName(tpl.name ?? "")
        setDescription(tpl.description ?? "")
        setContractType(tpl.defaultContractType ?? "service_agreement")
        setDuration(tpl.defaultDurationMonths ? String(tpl.defaultDurationMonths) : "")
        setClauses(Array.isArray(tpl.clauses) && tpl.clauses.length > 0 ? tpl.clauses : [{ id: newId(), title: "", body: "" }])
        setQuestions(Array.isArray(tpl.variables) ? tpl.variables : [])
      })
      .catch(() => alive && setLoadError(true))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [templateId])

  const register = useCallback((id: string, editor: Editor | null) => {
    if (editor) editors.current.set(id, editor)
    else editors.current.delete(id)
  }, [])

  const own = useMemo(() => questions.filter((q) => !isStandardField(q.name)), [questions])
  const byName = useMemo(() => new Map(questions.map((q) => [q.name, q])), [questions])
  const standardLabel = useCallback(
    (field: string) => {
      const special: Record<string, string> = {
        contract_auto_renew: "stdAutoRenew",
        contract_auto_renew_months: "stdAutoRenewMonths",
        contract_auto_renew_notice_days: "stdAutoRenewNoticeDays",
      }
      const [side, ...rest] = field.split("_")
      const part = rest.join("_")
      const sideLabel = tt(side === "our" ? "stdSideOur" : side === "counterparty" ? "stdSideCounterparty" : "stdSideContract")
      const partLabel = special[field] ? t(special[field]) : tt.has(`stdPart_${part}`) ? tt(`stdPart_${part}`) : part
      return `${sideLabel} · ${partLabel}`
    },
    [t, tt],
  )
  const describe = useCallback<Describe>(
    (field) => {
      if (isStandardField(field)) return { label: standardLabel(field), kind: "auto" }
      const question = byName.get(field)
      if (question) return { label: question.label?.trim() || field, kind: "asked" }
      return { label: `{{${field}}}`, kind: "missing" }
    },
    [byName, standardLabel],
  )
  const labelsKey = useMemo(() => own.map((q) => `${q.name}:${q.label ?? ""}`).join("|"), [own])
  const outline = useMemo(() => templateOutline(clauses, questions), [clauses, questions])
  const toSave = useMemo(() => variablesToSave(clauses, questions), [clauses, questions])
  const problems = useMemo(() => templateProblems(clauses, toSave), [clauses, toSave])
  const yesNo = own.filter((q) => q.type === "boolean")
  const numbers = (indices: number[]) => indices.map((i) => i + 1).join(", ")

  const updateClause = (id: string, patch: Partial<Clause>) => setClauses((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  const moveClause = (index: number, by: -1 | 1) =>
    setClauses((prev) => {
      const next = [...prev]
      const [clause] = next.splice(index, 1)
      next.splice(index + by, 0, clause)
      return next
    })

  const insertField = (clauseId: string | null, field: string) => {
    const id = clauseId ?? lastClause.current ?? clauses[clauses.length - 1]?.id
    const editor = id ? editors.current.get(id) : undefined
    if (editor) {
      editor.chain().focus(clauseId ? undefined : "end").insertContent({ type: "templateField", attrs: { name: field } }).run()
    } else if (id) {
      updateClause(id, { body: `${clauses.find((c) => c.id === id)?.body ?? ""}{{${field}}}` })
    }
    setMenuFor(null)
    setMenuSearch("")
  }

  const openNewQuestion = (clauseId: string | null) => {
    setForm({ mode: "new", clauseId })
    setDraft(EMPTY_DRAFT)
    setMenuFor(null)
  }
  const openEdit = (question: TemplateQuestion) => {
    setForm({ mode: "edit", name: question.name })
    setDraft({ label: question.label ?? "", type: question.type, placeholder: question.placeholder ?? "", required: question.required })
  }
  const draftName = form?.mode === "edit" ? form.name : questionName(draft.label || "field", new Set([...questions.map((q) => q.name), ...STANDARD_FIELD_NAMES]))

  const submitQuestion = () => {
    if (!form) return
    if (!draft.label.trim()) {
      toast.error(t("qLabelRequired"))
      return
    }
    const shaped: TemplateQuestion = {
      name: draftName,
      type: draft.type,
      required: draft.type === "boolean" ? false : draft.required,
      label: draft.label.trim(),
      ...(draft.placeholder.trim() && draft.type !== "boolean" ? { placeholder: draft.placeholder.trim() } : {}),
      // An untouched «yes / no» answer is «no»: a clause shown «only if … — no» stays in the contract.
      ...(draft.type === "boolean" ? { default: false } : {}),
    }
    if (form.mode === "edit") {
      setQuestions((prev) => prev.map((q) => (q.name === form.name ? shaped : q)))
    } else {
      setQuestions((prev) => [...prev, shaped])
      if (draft.type !== "boolean") insertField(form.clauseId, shaped.name)
    }
    setForm(null)
  }

  const removeQuestion = (field: string) => setQuestions((prev) => prev.filter((q) => q.name !== field))
  const makeQuestion = (field: string) => {
    const question: TemplateQuestion = { name: field, type: "string", required: false, label: field }
    setQuestions((prev) => [...prev, question])
    openEdit(question)
  }
  const removeFromText = (field: string) =>
    setClauses((prev) => prev.map((c) => ({ ...c, body: c.body.replace(new RegExp(`\\{\\{\\s*${field}\\s*\\}\\}`, "g"), "") })))

  const setShow = (clauseId: string, value: string) => {
    const at = value.indexOf(":")
    const show: ClauseShow = value === "always" ? { kind: "always" } : { kind: "if", name: value.slice(at + 1), value: value.slice(0, at) === "yes" }
    updateClause(clauseId, { conditional: conditionalOf(show) })
  }

  const save = async () => {
    if (!name.trim()) {
      toast.error(tt("nameRequired"))
      return
    }
    if (clauses.some((c) => !c.title.trim())) {
      toast.error(tt("clauseTitleRequired"))
      return
    }
    if (problems.length > 0) {
      toast.error(templateProblemText(tt, problems))
      return
    }
    setSaving(true)
    try {
      const res = await fetch(templateId ? `/api/v1/contract-templates/${templateId}` : "/api/v1/contract-templates", {
        method: templateId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          description: description.trim() || undefined,
          clauses,
          variables: toSave,
          defaultContractType: contractType,
          defaultDurationMonths: duration ? parseInt(duration, 10) : templateId ? null : undefined,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(json.code === "TEMPLATE_CHECK" && Array.isArray(json.problems) && json.problems.length > 0 ? templateProblemText(tt, json.problems) : json.error ?? tc("errorOccurred"))
      }
      toast.success(templateId ? tt("templateUpdated") : tt("templateCreated"))
      if (!templateId && json.data?.id) router.replace(`/contracts/templates/${json.data.id}`)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : tc("errorOccurred"))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {tc("loading")}
      </div>
    )
  }
  if (loadError) {
    return (
      <div className="space-y-3 py-12 text-center">
        <p className="text-sm text-muted-foreground">{t("loadError")}</p>
        <Button asChild variant="outline"><Link href="/contracts/templates">{t("backToList")}</Link></Button>
      </div>
    )
  }

  const typeWord = (type: TemplateQuestion["type"]) => t(type === "string" ? "typeText" : type === "number" ? "typeNumber" : type === "date" ? "typeDate" : "typeYesNo")
  const menuGroups: Array<{ title: string; fields: string[] }> = [
    { title: t("groupContract"), fields: TERM_FIELD_NAMES.filter((f) => !f.startsWith("contract_auto_renew")) },
    // `*_intro` is offered whole; its two parts are the ready-made texts' own (standard-fields.ts)
    { title: t("groupOur"), fields: STANDARD_FIELD_NAMES.filter((f) => f.startsWith("our_") && !OPENING_PART_FIELDS.includes(f)) },
    { title: t("groupCounterparty"), fields: STANDARD_FIELD_NAMES.filter((f) => f.startsWith("counterparty_") && !OPENING_PART_FIELDS.includes(f)) },
    { title: t("groupQuestions"), fields: own.filter((q) => q.type !== "boolean").map((q) => q.name) },
  ]
  const search = menuSearch.trim().toLowerCase()
  const shownGroups = menuGroups
    .map((g) => ({ ...g, fields: g.fields.filter((f) => !search || describe(f).label.toLowerCase().includes(search)) }))
    .filter((g) => g.fields.length > 0)
  const preview = previewClauses(clauses, { ...Object.fromEntries(own.filter((q) => q.type === "boolean").map((q) => [q.name, false])), ...answers }, standardLabel)
  const unused = outline.unused.map((field) => byName.get(field)).filter((q): q is TemplateQuestion => Boolean(q))
  const otherProblems = problems.filter((p) => p.code === "variable_name" || p.code === "bad_reference")
  const hasChecks = unused.length > 0 || outline.missing.length > 0 || otherProblems.length > 0

  const questionForm = form && (
    <div className="space-y-3 rounded-xl border bg-card p-3 shadow-sm" data-testid="question-form">
      <div className="flex items-center justify-between">
        <b className="text-sm">{form.mode === "new" ? t("qTitleNew") : t("qTitleEdit")}</b>
        <button type="button" aria-label={tc("close")} onClick={() => setForm(null)} className="text-muted-foreground"><X className="h-4 w-4" /></button>
      </div>
      <div className="space-y-1">
        <Label htmlFor="q-label" className="text-xs">{t("qLabel")}</Label>
        <Input id="q-label" autoFocus value={draft.label} placeholder={t("qLabelPlaceholder")} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
      </div>
      <div className="space-y-1">
        <span className="text-xs font-medium">{t("qType")}</span>
        <div className="flex flex-wrap gap-1" role="group" aria-label={t("qType")}>
          {TYPES.map((type) => (
            <Button key={type} type="button" size="sm" variant={draft.type === type ? "selected" : "outline"} aria-pressed={draft.type === type} onClick={() => setDraft({ ...draft, type })} className="h-7 px-2.5 text-xs">
              {tt(type === "string" ? "varTypeString" : type === "number" ? "varTypeNumber" : type === "date" ? "varTypeDate" : "varTypeBoolean")}
            </Button>
          ))}
        </div>
      </div>
      {draft.type !== "boolean" && (
        <>
          <div className="space-y-1">
            <Label htmlFor="q-example" className="text-xs">{t("qExample")}</Label>
            <Input id="q-example" value={draft.placeholder} onChange={(e) => setDraft({ ...draft, placeholder: e.target.value })} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.required} onChange={(e) => setDraft({ ...draft, required: e.target.checked })} />
            {t("qRequired")}
          </label>
        </>
      )}
      <p className="text-xs text-muted-foreground">{t("qNameNote", { name: draftName })}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={submitQuestion}>{form.mode === "new" && draft.type !== "boolean" ? t("qInsert") : tc("save")}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setForm(null)}>{tc("cancel")}</Button>
      </div>
    </div>
  )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Link href="/contracts/templates" className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> {t("backToList")}
          </Link>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            {templateId ? name || t("titleNew") : t("titleNew")}
            <HelpButton slug="contract-templates" variant="label" />
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href="/contracts/templates">{tc("cancel")}</Link></Button>
          <Button onClick={save} disabled={saving} data-testid="template-save">
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {t("save")}
          </Button>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-1">
          <Label htmlFor="tpl-name">{tt("templateName")}</Label>
          <Input id="tpl-name" value={name} placeholder={tt("templateNamePlaceholder")} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tpl-type">{tt("contractType")}</Label>
          <select id="tpl-type" value={contractType} onChange={(e) => setContractType(e.target.value)} className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm">
            {(CONTRACT_TYPES.includes(contractType) ? CONTRACT_TYPES : [...CONTRACT_TYPES, contractType]).map((type) => (
              <option key={type} value={type}>{contractTypeLabel(tcon, type)}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="tpl-duration">{tt("durationMonths")}</Label>
          <Input id="tpl-duration" type="number" min={1} value={duration} placeholder={tt("durationPlaceholder")} onChange={(e) => setDuration(e.target.value)} />
        </div>
        <div className="space-y-1 md:col-span-3">
          <Label htmlFor="tpl-description">{tt("description")}</Label>
          <Input id="tpl-description" value={description} placeholder={tt("descriptionPlaceholder")} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>

      <div className="rounded-xl border border-l-4 border-l-primary bg-card px-4 py-3 text-sm">
        <p><b>{t("guideTitle")}</b> {t("guideText")}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span><span className={cn(CHIP_BASE, CHIP.auto)}>{t("legendSampleAuto")}</span> {t("legendAuto")}</span>
          <span><span className={cn(CHIP_BASE, CHIP.asked)}>{t("legendSampleAsked")}</span> {t("legendAsked")}</span>
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        {/* ── The text ── */}
        <section className="min-w-0 space-y-3 rounded-xl border bg-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <b>{t("textTitle")}</b>
              <p className="text-xs text-muted-foreground">{t("textHint")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setLibraryOpen(true)}><Library className="mr-1 h-4 w-4" />{t("fromLibrary")}</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setClauses((prev) => [...prev, { id: newId(), title: "", body: "" }])}>{t("addClause")}</Button>
            </div>
          </header>
          <div className="space-y-3 px-4 pb-4">
            {clauses.map((clause, index) => {
              const show = clauseShow(clause)
              const showValue = show.kind === "always" ? "always" : `${show.value ? "yes" : "no"}:${show.name}`
              return (
                <div key={clause.id} className={cn("relative space-y-2 rounded-xl border p-3", clause.conditional && "border-dashed")} data-testid={`clause-${index + 1}`}>
                  <div className="flex items-center gap-2">
                    <span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-muted text-xs font-bold text-muted-foreground">{index + 1}</span>
                    <Input aria-label={t("clauseTitlePlaceholder")} value={clause.title} placeholder={t("clauseTitlePlaceholder")} onChange={(e) => updateClause(clause.id, { title: e.target.value })} className="h-8 border-transparent font-semibold shadow-none focus:border-input" />
                    <div className="flex flex-none items-center">
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={t("moveUp")} disabled={index === 0} onClick={() => moveClause(index, -1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={t("moveDown")} disabled={index === clauses.length - 1} onClick={() => moveClause(index, 1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                      <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive" aria-label={t("removeClause")} disabled={clauses.length === 1} onClick={() => setClauses((prev) => prev.filter((c) => c.id !== clause.id))}><Trash2 className="h-3.5 w-3.5" /></Button>
                    </div>
                  </div>
                  <ClauseText
                    clause={clause}
                    describe={describe}
                    labelsKey={labelsKey}
                    placeholder={t("clauseTextPlaceholder")}
                    onBody={(body) => updateClause(clause.id, { body })}
                    onFocus={() => { lastClause.current = clause.id }}
                    register={register}
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" data-testid={`add-field-${index + 1}`} onClick={() => { lastClause.current = clause.id; setMenuFor(menuFor === clause.id ? null : clause.id); setMenuSearch("") }}>
                      <Plus className="mr-0.5 h-3 w-3" />{t("addField").replace(/^\+\s*/u, "")}
                    </Button>
                    <label className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {t("show")}
                      <select
                        value={showValue}
                        onChange={(e) => setShow(clause.id, e.target.value)}
                        className={cn("h-7 rounded-md border bg-card px-2 text-xs font-semibold text-foreground", clause.conditional && "border-primary text-primary")}
                        data-testid={`show-${index + 1}`}
                      >
                        <option value="always">{t("showAlways")}</option>
                        {yesNo.map((q) => (
                          <option key={`y-${q.name}`} value={`yes:${q.name}`}>{t("showIfYes", { label: q.label || q.name })}</option>
                        ))}
                        {yesNo.map((q) => (
                          <option key={`n-${q.name}`} value={`no:${q.name}`}>{t("showIfNo", { label: q.label || q.name })}</option>
                        ))}
                        {show.kind === "if" && !yesNo.some((q) => q.name === show.name) && (
                          <option value={showValue}>{t(show.value ? "showIfYes" : "showIfNo", { label: show.name })}</option>
                        )}
                      </select>
                    </label>
                    {yesNo.length === 0 && index === 0 && <span className="text-xs text-muted-foreground">{t("showHint")}</span>}
                  </div>
                  {menuFor === clause.id && (
                    <div className="space-y-2 rounded-xl border bg-card p-2 shadow-lg" data-testid="field-menu">
                      <div className="flex items-center gap-2">
                        <Input autoFocus value={menuSearch} placeholder={t("searchField")} onChange={(e) => setMenuSearch(e.target.value)} className="h-8" />
                        <button type="button" aria-label={tc("close")} onClick={() => setMenuFor(null)} className="text-muted-foreground"><X className="h-4 w-4" /></button>
                      </div>
                      {shownGroups.map((group) => (
                        <div key={group.title} className="space-y-1">
                          <p className="px-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{group.title}</p>
                          <div className="flex flex-wrap gap-1 px-1">
                            {group.fields.map((field) => {
                              const d = describe(field)
                              return (
                                <button key={field} type="button" onClick={() => insertField(clause.id, field)} className={cn(CHIP_BASE, CHIP[d.kind], "cursor-pointer")}>
                                  {d.label}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                      {shownGroups.length === 0 && <p className="px-1 text-xs text-muted-foreground">{t("noMatch")}</p>}
                      <button type="button" onClick={() => openNewQuestion(clause.id)} className="w-full border-t px-1 pt-2 text-left text-sm font-bold text-primary">{t("newQuestion")}</button>
                    </div>
                  )}
                  {form?.mode === "new" && form.clauseId === clause.id && questionForm}
                </div>
              )
            })}
            <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">{t("requisitesTail")}</p>
          </div>
        </section>

        {/* ── Fields and preview ── */}
        <section className="min-w-0 rounded-xl border bg-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div>
              <b>{t("panelTitle")}</b>
              <p className="text-xs text-muted-foreground">{t("panelHint")}</p>
            </div>
            <div className="flex gap-1 rounded-lg bg-muted p-0.5" role="tablist">
              {(["fields", "preview"] as const).map((key) => (
                <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={cn("rounded-md px-2.5 py-1 text-xs font-bold", tab === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground")}>
                  {t(key === "fields" ? "fieldsTab" : "previewTab")}
                </button>
              ))}
            </div>
          </header>

          {tab === "fields" ? (
            <div className="space-y-4 p-4" data-testid="fields-panel">
              {form && (form.mode === "edit" || form.clauseId === null) && questionForm}
              {outline.auto.length === 0 && own.length === 0 && <p className="text-sm text-muted-foreground">{t("noFields")}</p>}
              {outline.auto.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("autoGroup", { count: outline.auto.length })}</p>
                  <div className="flex flex-wrap gap-1">
                    {outline.auto.map((field) => <span key={field} className={cn(CHIP_BASE, CHIP.auto)}>{standardLabel(field)}</span>)}
                  </div>
                </div>
              )}
              {outline.asked.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("askedGroup", { count: outline.asked.length })}</p>
                  {outline.asked.map(({ question, inClauses, decides }) => (
                    <div key={question.name} className="flex flex-wrap items-start justify-between gap-2 rounded-lg border px-3 py-2" data-testid={`question-${question.name}`}>
                      <div className="min-w-0">
                        <b className="text-sm">{question.label || question.name}</b>
                        <p className="text-xs text-muted-foreground">
                          {typeWord(question.type)}{question.required ? ` · ${t("requiredMark")}` : ""}
                          {inClauses.length > 0 && ` · ${t("inClauses", { list: numbers(inClauses) })}`}
                          {decides.length > 0 && ` · ${t("decides", { list: numbers(decides) })}`}
                        </p>
                      </div>
                      <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => openEdit(question)}>{t("edit")}</Button>
                    </div>
                  ))}
                </div>
              )}
              {hasChecks && (
                <div className="space-y-1.5" data-testid="checks">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">{t("checkTitle")}</p>
                  {unused.map((question) => (
                    <div key={question.name} className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-800 dark:bg-amber-950/40">
                      <b>{question.label || question.name}</b>
                      <p className="text-xs text-amber-800 dark:text-amber-300">{t("unusedNote")}</p>
                      <div className="flex flex-wrap gap-2">
                        {question.type !== "boolean" && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => insertField(null, question.name)}>{t("qInsert")}</Button>}
                        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => removeQuestion(question.name)}>{t("removeQuestion")}</Button>
                      </div>
                    </div>
                  ))}
                  {outline.missing.map(({ name: field, inClauses }) => (
                    <div key={field} className="space-y-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm dark:border-red-900 dark:bg-red-950/40">
                      <b><span className={cn(CHIP_BASE, CHIP.missing)}>{`{{${field}}}`}</span> {t("inClauses", { list: numbers(inClauses) })}</b>
                      <p className="text-xs text-red-800 dark:text-red-300">{t("missingNote")}</p>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => makeQuestion(field)}>{t("makeQuestion")}</Button>
                        <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => removeFromText(field)}>{t("removeFromText")}</Button>
                      </div>
                    </div>
                  ))}
                  {otherProblems.map((problem, i) => (
                    <p key={i} className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                      {templateProblemText(tt, [problem])}
                    </p>
                  ))}
                </div>
              )}
              <Button type="button" size="sm" variant="outline" onClick={() => openNewQuestion(null)}>{t("newQuestion")}</Button>
            </div>
          ) : (
            <div className="space-y-4 p-4" data-testid="preview-panel">
              <div className="space-y-2 rounded-xl border p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-primary">{t("wizardStep")}</p>
                {own.length === 0 && <p className="text-xs text-muted-foreground">{t("noQuestions")}</p>}
                <div className="grid gap-2 sm:grid-cols-2">
                  {own.map((question) =>
                    question.type === "boolean" ? (
                      <label key={question.name} className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
                        <input type="checkbox" checked={answers[question.name] === true} onChange={(e) => setAnswers({ ...answers, [question.name]: e.target.checked })} />
                        {question.label || question.name}
                      </label>
                    ) : (
                      <div key={question.name} className="space-y-1">
                        <Label htmlFor={`a-${question.name}`} className="text-xs">{question.label || question.name}{question.required ? " *" : ""}</Label>
                        <Input
                          id={`a-${question.name}`}
                          type={question.type === "number" ? "number" : question.type === "date" ? "date" : "text"}
                          value={typeof answers[question.name] === "string" ? (answers[question.name] as string) : ""}
                          placeholder={question.placeholder}
                          onChange={(e) => setAnswers({ ...answers, [question.name]: e.target.value })}
                          className="h-8"
                        />
                      </div>
                    ),
                  )}
                </div>
              </div>
              <div className="space-y-2 rounded-xl border p-3 text-sm" data-testid="preview-document">
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{t("previewDoc")}</p>
                {preview.length === 0 && <p className="text-xs text-muted-foreground">{t("previewEmpty")}</p>}
                {preview.map((clause, index) =>
                  clause.shown ? (
                    <div key={index} className="space-y-0.5">
                      <b>{index + 1}. {clause.title}</b>
                      <p className="whitespace-pre-wrap leading-7">
                        {clause.pieces.map((piece, i) =>
                          "text" in piece ? (
                            <span key={i}>{piece.text}</span>
                          ) : (
                            <span key={i} className={cn("rounded px-1", piece.kind === "answer" ? "bg-amber-100 dark:bg-amber-900/50" : piece.kind === "auto" ? CHIP.auto : CHIP.missing)}>{piece.value}</span>
                          ),
                        )}
                      </p>
                    </div>
                  ) : (
                    <p key={index} className="text-xs italic text-muted-foreground">
                      {t("hiddenClause", { title: clause.title, label: byName.get(clause.because)?.label || clause.because, answer: t(clause.value ? "no" : "yes") })}
                    </p>
                  ),
                )}
                <p className="text-xs text-muted-foreground">{t("previewTail")}</p>
              </div>
            </div>
          )}
        </section>
      </div>

      <LibraryDialog
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onPick={(picked) => {
          setClauses((prev) => [...prev.filter((c) => c.title.trim() || c.body.trim()), { id: newId(), title: picked.title, body: picked.body }])
          setLibraryOpen(false)
          toast.success(t("libraryAdded", { title: picked.title }))
        }}
      />
    </div>
  )
}

function LibraryDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (clause: LibraryClause) => void }) {
  const t = useTranslations("templatePage") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const [items, setItems] = useState<LibraryClause[] | null>(null)
  const [search, setSearch] = useState("")
  useEffect(() => {
    if (!open || items) return
    fetch("/api/v1/contract-clauses?status=approved&limit=100")
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => setItems(Array.isArray(json?.data?.clauses) ? json.data.clauses : []))
      .catch(() => setItems([]))
  }, [open, items])
  const query = search.trim().toLowerCase()
  const shown = (items ?? []).filter((c) => !query || c.title.toLowerCase().includes(query) || c.body.toLowerCase().includes(query))
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} widthClassName="max-w-2xl">
      <DialogHeader><DialogTitle>{t("libraryTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="space-y-3">
          <Input value={search} placeholder={t("librarySearch")} onChange={(e) => setSearch(e.target.value)} />
          {items === null ? (
            <div className="flex justify-center py-6 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("libraryEmpty")}</p>
          ) : (
            <div className="space-y-2">
              {shown.map((clause) => (
                <div key={clause.id} className="flex items-start justify-between gap-3 rounded-lg border px-3 py-2">
                  <div className="min-w-0">
                    <b className="text-sm">{clause.title}</b>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{clause.body}</p>
                  </div>
                  <Button type="button" size="sm" variant="outline" onClick={() => onPick(clause)}>{t("libraryInsert")}</Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tc("close")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
