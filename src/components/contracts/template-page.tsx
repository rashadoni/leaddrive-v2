"use client"

/**
 * The template page (owner 2026-12-02, mock «Шаблон договора», «все нужны»). It replaces the
 * «Yeni şablon» window, where the variables stood above the clauses and nothing said how the two
 * were connected: here the text is written first, a field is inserted into it with «+ Field» and
 * shows as a labelled chip, and the right side lists what the wizard asks, what the CRM fills and
 * what is wrong — and shows the contract the manager would get.
 *
 * The text reads as the contract itself (owner 2026-12-03, «всё ещё запутанно и не красиво», mock
 * «Шаблон договора, вид 2» — «Давай»): one sheet, the document's head as on paper (its name in the
 * middle, the number on the left, place and date on the right), a clause numbered only by its own
 * title, the wordings of one place written for each answer to a yes / no question shown as one block
 * with a switch, and the tools — «+ Field», «Show», up, down, remove — only under the clause clicked.
 *
 * The template is stored as before (`{{name}}` in clause bodies, a variables list), so templates made
 * earlier open here unchanged — but for the ready-made opening of a copy saved earlier, which is
 * written again with one field per side (`upgradeOpenings`) and says so. The model — what the text
 * uses, the variables to save, the blocks, the head, the preview — is src/lib/clm/template-model.ts;
 * what makes a template unusable — template-check.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useLocale, useTranslations } from "next-intl"
import { EditorContent, Node, mergeAttributes, useEditor, type Editor, type JSONContent } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, Check, Columns2, Eye, FileUp, History, Info, Library, Loader2, Pencil, Plus, Trash2, Undo2, X } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { HelpButton } from "@/components/help/help-button"
import { HelpDrawer } from "@/components/help/help-drawer"
import { Hint } from "@/components/hint"
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { OurRequisitesForm } from "@/components/contracts/our-requisites-form"
import type { HelpSlug } from "@/content/help/registry"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"
import { LeaveGuardDialog, useLeaveGuard } from "@/components/contracts/use-leave-guard"
import { cn } from "@/lib/utils"
import { CONTRACT_TYPES, contractTypeLabel } from "@/lib/clm/contract-type-label"
import { isStandardField, OPENING_PART_FIELDS, STANDARD_FIELD_NAMES, TERM_FIELD_NAMES } from "@/lib/clm/standard-fields"
import {
  bodyPieces,
  clauseBlocks,
  clausePlaces,
  clauseShow,
  conditionalOf,
  fieldsOf,
  joinHeader,
  openingIndices,
  previewClauses,
  questionName,
  splitHeader,
  templateOutline,
  upgradeOpenings,
  variablesToSave,
  type ClauseBlock,
  type ClauseHeader,
  type ClausePlace,
  type ClauseShow,
  type TemplateQuestion,
} from "@/lib/clm/template-model"
import { latinVariableName, templateProblems, type TemplateProblem } from "@/lib/contract-lifecycle/template-check"
import { moveBlockAt, pushStep, removeBlock as withoutBlock, undoClauses, undoQuestions, type TemplateStep } from "@/lib/clm/template-undo"
import { askLabel, contractClient, isWordPlace, placeField, placesInText, resolveWordImport, type WordImport } from "@/lib/clm/word-template-import"
import type { WordChoice, WordPlace, WordTemplateDraft } from "@/lib/clm/word-template-draft"
import { readPreviousSummary, type PreviousSummary } from "@/lib/clm/template-previous"
import { templateNameClash, templateNameKey, type NameClash, type NamedStarter, type NamedTemplate } from "@/lib/clm/template-name"
import { formatDate } from "@/lib/format-date"
import { PdfTextError, readPdfParagraphs } from "@/lib/client/pdf-text"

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

/** `keep` — a place of a Word document left as the document wrote it (word-template-import.ts). */
type FieldKind = "auto" | "asked" | "missing" | "keep"
type Describe = (name: string) => { label: string; kind: FieldKind }

const CHIP: Record<FieldKind, string> = {
  auto: "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-900",
  asked: "bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900",
  missing: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200 dark:bg-red-950/60 dark:text-red-300 dark:ring-red-900",
  keep: "border border-dashed border-muted-foreground/50 font-normal text-muted-foreground",
}
const CHIP_BASE = "inline-flex items-center rounded-md px-1.5 text-[13px] font-semibold leading-6 whitespace-nowrap"
/** The colour of a Word panel group, as the sheet colours its chips. */
const GROUP_DOT = {
  auto: "bg-emerald-200 ring-1 ring-inset ring-emerald-700 dark:bg-emerald-900 dark:ring-emerald-400",
  ask: "bg-amber-200 ring-1 ring-inset ring-amber-700 dark:bg-amber-900 dark:ring-amber-400",
  keep: "border border-dashed border-muted-foreground",
}
/** Where a step of the Word panel stands: passed, the one to do now, still ahead. */
type StepState = "done" | "now" | "next"

function StepNumber({ n, state }: { n: number; state: StepState }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex h-5 w-5 flex-none items-center justify-center rounded-full text-[11px] font-extrabold",
        state === "done" ? "bg-emerald-600 text-white" : state === "now" ? "bg-orange-600 text-white" : "bg-background text-muted-foreground ring-1 ring-border",
      )}
    >
      {state === "done" ? <Check className="h-3 w-3" /> : n}
    </span>
  )
}

/** The «i» beside a title: the hint opens under the pointer and on keyboard focus. */
function InfoHint({ text, label }: { text: string; label: string }) {
  return (
    <Hint text={text}>
      <button type="button" aria-label={label} className="inline-flex h-4 w-4 flex-none items-center justify-center rounded-full text-muted-foreground hover:text-foreground">
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
    </Hint>
  )
}

function StepTitle({ n, state, text, hint, hintLabel }: { n: number; state: StepState; text: string; hint?: string; hintLabel?: string }) {
  return (
    <p className="flex items-center gap-2 text-sm font-bold">
      <StepNumber n={n} state={state} />
      <span className="min-w-0">{text}</span>
      {hint && <InfoHint text={hint} label={hintLabel ?? ""} />}
    </p>
  )
}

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

/** The text of a clause on the sheet: no frame, the type of the contract. */
const SHEET_TEXT = "outline-none text-[15px] leading-7 [&_p]:min-h-7"

function ClauseText({
  editorId,
  body,
  describe,
  labelsKey,
  placeholder,
  testId,
  className,
  onBody,
  onFocus,
  register,
}: {
  editorId: string
  body: string
  describe: Describe
  labelsKey: string
  placeholder: string
  testId?: string
  className?: string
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
    content: toDoc(body),
    editorProps: {
      attributes: {
        class: cn(SHEET_TEXT, className),
        "aria-label": placeholder,
        ...(testId ? { "data-testid": testId } : {}),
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
    register(editorId, editor)
    return () => register(editorId, null)
  }, [editorId, editor, register])
  // A body changed from outside (a field removed from the side panel) is put into the editor.
  useEffect(() => {
    if (editor && fromDoc(editor.getJSON()) !== body) editor.commands.setContent(toDoc(body), { emitUpdate: false })
  }, [body, editor])
  // A question renamed or made: the chips are drawn again with their new words.
  useEffect(() => {
    if (!editor) return
    const { tr, doc } = editor.state
    doc.descendants((node, pos) => {
      if (node.type.name === "templateField" && node.attrs.drawn !== labelsKey) tr.setNodeMarkup(pos, undefined, { ...node.attrs, drawn: labelsKey })
    })
    if (tr.docChanged) editor.view.dispatch(tr.setMeta("addToHistory", false))
  })
  // An empty text says what goes there, in grey under the cursor.
  return (
    <div className="relative">
      {body.trim() === "" && <span aria-hidden className={cn("pointer-events-none absolute inset-x-0 top-0 text-[15px] leading-7 text-muted-foreground/60", className)}>{placeholder}</span>}
      <EditorContent editor={editor} />
    </div>
  )
}

/**
 * A clause's title: one line of text that wraps on a narrow screen, as the title does on paper. Its height is the
 * text's own — an invisible copy of the words sizes the cell the field fills, so no script measures it.
 */
function TitleField({ value, placeholder, className, onChange }: { value: string; placeholder: string; className?: string; onChange: (value: string) => void }) {
  const text = cn("col-start-1 row-start-1 font-bold leading-snug", className)
  return (
    <div className="grid">
      <span aria-hidden className={cn(text, "invisible whitespace-pre-wrap break-words")}>{`${value || placeholder} `}</span>
      <textarea
        rows={1}
        aria-label={placeholder}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault()
        }}
        className={cn(text, "w-full resize-none overflow-hidden bg-transparent p-0 outline-none placeholder:font-normal placeholder:text-muted-foreground/60")}
      />
    </div>
  )
}

// ─── The page ────────────────────────────────────────────────────────────────

type QuestionForm = { mode: "new"; blockKey: string | null; editorIds: string[] | null } | { mode: "edit"; name: string }
type QuestionDraft = { label: string; type: TemplateQuestion["type"]; placeholder: string; required: boolean }
const EMPTY_DRAFT: QuestionDraft = { label: "", type: "string", placeholder: "", required: true }
const TYPES: TemplateQuestion["type"][] = ["string", "number", "date", "boolean"]
const CONTRACT_FIELD_KEYS: Record<string, string> = {
  contract_number: "fieldContractNumber",
  contract_date: "fieldContractDate",
  contract_end_date: "fieldContractEndDate",
  contract_amount: "fieldContractAmount",
  contract_currency: "fieldContractCurrency",
  contract_auto_renew: "stdAutoRenew",
  contract_auto_renew_months: "stdAutoRenewMonths",
  contract_auto_renew_notice_days: "stdAutoRenewNoticeDays",
}

/** Refusals of the Word import the page says in its own words. */
const WORD_ERRORS = [
  "UNSUPPORTED_FILE",
  "FILE_TOO_LARGE",
  "PARSE_FAILED",
  "EMPTY_DOCUMENT",
  "RATE_LIMITED",
  "DOCX_BOMB_SUSPECTED",
  "BODY_TOO_LARGE",
  "PDF_NO_TEXT",
  "PDF_TOO_MANY_PAGES",
]
/** What the file input offers: a Word file, new or old, or a PDF (owner 2026-12-20). */
const WORD_ACCEPT = [
  ".docx",
  ".doc",
  ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "application/pdf",
].join(",")
const isPdfFile = (file: File) => /\.pdf$/iu.test(file.name) || file.type === "application/pdf"

/** The clauses of a block as they stand, the block's place among the blocks kept. */
function blockClauses(block: ClauseBlock): number[] {
  return block.kind === "single" ? [block.index] : block.indices
}

/**
 * `templateId` — a template of the organization; `starterKey` — a ready-made template opened under «Изменить»
 * (`/contracts/templates/new?starter=<key>`): its text is on the page, nothing is written until «Сохранить как мой
 * вариант», which makes the organization's own wording of it (src/lib/clm/template-library.ts).
 */
/** A day as the page writes it: «08.12.2026». */
const DAY: Intl.DateTimeFormatOptions = { day: "2-digit", month: "2-digit", year: "numeric" }

export function TemplatePage({
  templateId,
  starterKey = null,
  justCreated = false,
}: {
  templateId: string | null
  starterKey?: string | null
  // `?created=1`: the template was saved a moment ago on this page — it says what comes next.
  justCreated?: boolean
}) {
  const t = useTranslations("templatePage") as unknown as Translate
  const tt = useTranslations("contractTemplates") as unknown as Translate & { has: (key: string) => boolean }
  const tcon = useTranslations("contracts") as unknown as Translate
  const tc = useTranslations("common") as unknown as Translate
  const locale = useLocale()
  const tro = useTranslations("ourRequisites") as unknown as Translate
  const router = useRouter()

  const [loading, setLoading] = useState(templateId !== null || starterKey !== null)
  const [loadError, setLoadError] = useState(false)
  // «Ваш текст»: the ready-made template this row is the organization's own wording of.
  const [wordingOf, setWordingOf] = useState<string | null>(null)
  // The question the pointer is on: its places in the text are lit.
  const [lit, setLit] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [contractType, setContractType] = useState("service_agreement")
  const [duration, setDuration] = useState("")
  const [clauses, setClauses] = useState<Clause[]>(() => [{ id: newId(), title: "", body: "" }])
  const [questions, setQuestions] = useState<TemplateQuestion[]>([])
  const [upgraded, setUpgraded] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, number>>({})
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [menuSearch, setMenuSearch] = useState("")
  const [form, setForm] = useState<QuestionForm | null>(null)
  const [draft, setDraft] = useState<QuestionDraft>(EMPTY_DRAFT)
  const [tab, setTab] = useState<"fields" | "preview" | "word">("fields")
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({})
  const [libraryOpen, setLibraryOpen] = useState(false)
  // «Загрузить из Word»: the document's places until the template is saved (word-template-import.ts).
  const [wordImport, setWordImport] = useState<WordImport | null>(null)
  const [wordBusy, setWordBusy] = useState(false)
  const [wordPick, setWordPick] = useState<string | null>(null)
  const [wordReplace, setWordReplace] = useState<File | null>(null)
  const [wordDrag, setWordDrag] = useState(false)
  // Opened by «Загрузить из Word» of the library (`?from=word`): the place to drop the file is lit and its button focused.
  const [wordInvited, setWordInvited] = useState(false)
  const wordChooseButton = useRef<HTMLButtonElement | null>(null)
  const wordInput = useRef<HTMLInputElement | null>(null)
  // The file on the page: a contract typed in two columns is read again with the column the person picks.
  const wordFile = useRef<File | null>(null)
  // The name the last reading of the file gave the template: untouched, it follows the next reading.
  const wordName = useRef<string | null>(null)
  // The text this template had before a Word file replaced it (template-previous.ts): the server keeps it, the page
  // is told when and by whom, and «Əvvəlki mətni qaytar» swaps the two.
  const [previous, setPrevious] = useState<PreviousSummary | null>(null)
  const [previousAsk, setPreviousAsk] = useState(false)
  // One name, one template (template-name.ts, owner 2026-12-08: «завтра представь 50 дублей»). The organization's
  // names are read once the name is changed; the server has the last word (409 `TEMPLATE_NAME_TAKEN`).
  const [names, setNames] = useState<{ own: NamedTemplate[]; starters: NamedStarter[] } | null>(null)
  const namesAsked = useRef(false)
  const [serverClash, setServerClash] = useState<NameClash | null>(null)
  // «Заменить его текст этим» / «Поставить на место готового» — asked before it is done.
  const [replaceInto, setReplaceInto] = useState<NameClash | null>(null)
  const nameInput = useRef<HTMLInputElement | null>(null)
  const loadedName = useRef<string | null>(null)
  // The Word panel walks three steps — who you are, check the places, save (owner 2026-12-06, mock «Шаблон из Word с
  // подсказками» — «Давай»): the role is done once the text told it or the person picked it, the check once «Всё верно».
  const [wordRoleChosen, setWordRoleChosen] = useState(false)
  const [wordChecked, setWordChecked] = useState(false)
  // «Наши реквизиты» beside the page: without them the CRM cannot tell which party of a Word contract is ours.
  const [ourOpen, setOurOpen] = useState(false)
  // A help article opened from the page: «Как это работает» of the drop zone, the next steps after saving.
  const [helpSlug, setHelpSlug] = useState<HelpSlug | null>(null)
  // A new template just saved (`?created=1`): the page says what comes next, from the contract to its documents.
  const [created, setCreated] = useState(false)
  // The chip under the pointer on the sheet: what the CRM does with it, in a hint.
  const [chipTip, setChipTip] = useState<{ text: string; x: number; y: number } | null>(null)
  const chipTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** «Вернуть в текст» undone puts the section back into «Не перенесено»: what each such step brought. */
  const wordRestored = useRef(
    new Map<number, { key: "dropped"; value: NonNullable<WordImport["dropped"]> } | { key: "appendix"; value: NonNullable<WordImport["appendix"]> }>(),
  )
  /** What the document suggested for each place: a question's wording comes back when «Спросит мастер» is picked again. */
  const wordOrigin = useRef(new Map<string, WordChoice>())
  // The side panel: on a phone it stands under the text, and above it while the contract is tried as a manager.
  const panel = useRef<HTMLElement | null>(null)
  const editors = useRef(new Map<string, Editor>())
  const lastEditor = useRef<string | null>(null)
  // What can be taken back (template-undo.ts): the steps live in a ref so a «Вернуть» clicked on an older line
  // finds its own step; the count redraws the header's button.
  const steps = useRef<TemplateStep<Clause>[]>([])
  const stepSeq = useRef(0)
  const [stepCount, setStepCount] = useState(0)
  // Unsaved changes: the page as last loaded or saved, against the page now.
  const baseline = useRef<string | null>(null)
  const snapshotNow = useRef("")

  const routerNow = useRef(router)
  routerNow.current = router
  /** A stored template — just read, or just put back by «Əvvəlki mətni qaytar» — becomes what the page shows. */
  const showStored = useRef((tpl: Record<string, unknown>) => {
    setName(typeof tpl.name === "string" ? tpl.name : "")
    setDescription(typeof tpl.description === "string" ? tpl.description : "")
    setContractType(typeof tpl.defaultContractType === "string" && tpl.defaultContractType ? tpl.defaultContractType : "service_agreement")
    setDuration(tpl.defaultDurationMonths ? String(tpl.defaultDurationMonths) : "")
    const stored: Clause[] = Array.isArray(tpl.clauses) && tpl.clauses.length > 0 ? (tpl.clauses as Clause[]) : [{ id: newId(), title: "", body: "" }]
    const written = upgradeOpenings(stored)
    setClauses(written)
    setUpgraded(written.some((clause, i) => clause !== stored[i]))
    setQuestions(Array.isArray(tpl.variables) ? (tpl.variables as TemplateQuestion[]) : [])
  })
  useEffect(() => {
    if (!templateId && !starterKey) return
    let alive = true
    let moved = false
    fetch(templateId ? `/api/v1/contract-templates/${templateId}` : `/api/v1/contract-templates/starters/${encodeURIComponent(starterKey ?? "")}`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((json) => {
        if (!alive) return
        // The organization already has its own wording of this ready-made template: that is what «Изменить» opens.
        if (!templateId && json.data?.variantId) {
          moved = true
          routerNow.current.replace(`/contracts/templates/${json.data.variantId}`)
          return
        }
        const tpl = templateId ? json.data : json.data?.starter
        if (!tpl) throw new Error("empty")
        setWordingOf(templateId && typeof tpl.starterKey === "string" ? tpl.starterKey : null)
        showStored.current(tpl)
        setPrevious(templateId ? readPreviousSummary(tpl.previous) : null)
      })
      .catch(() => alive && setLoadError(true))
      .finally(() => alive && !moved && setLoading(false))
    return () => {
      alive = false
    }
  }, [templateId, starterKey])

  useEffect(() => {
    if (templateId && justCreated) setCreated(true)
  }, [templateId, justCreated])
  useEffect(() => {
    if (loading || new URLSearchParams(window.location.search).get("from") !== "word") return
    setWordInvited(true)
    requestAnimationFrame(() => wordChooseButton.current?.focus())
  }, [loading])

  const snapshot = JSON.stringify({ name, description, contractType, duration, clauses, questions, wordImport })
  snapshotNow.current = snapshot
  useEffect(() => {
    if (!loading && !loadError && baseline.current === null) baseline.current = snapshot
    if (!loading && !loadError && loadedName.current === null) loadedName.current = name
  }, [loading, loadError, snapshot, name])

  // The name is changed — typed, or read from a Word file: the organization's names are read, once.
  const lang = locale === "ru" || locale === "en" ? locale : "az"
  useEffect(() => {
    setServerClash(null)
    if (namesAsked.current || loadedName.current === null || templateNameKey(name) === templateNameKey(loadedName.current)) return
    namesAsked.current = true
    const read = (url: string) =>
      fetch(url)
        .then((res) => (res.ok ? res.json() : null))
        .then((json) => (json?.data ?? null) as Record<string, unknown> | null)
        .catch(() => null)
    void Promise.all([read("/api/v1/contract-templates?limit=100"), read(`/api/v1/contract-templates/starters?lang=${lang}`)]).then(([mine, ready]) => {
      const rows = Array.isArray(mine?.templates) ? (mine.templates as Array<Record<string, unknown>>) : []
      const starters = Array.isArray(ready?.starters) ? (ready.starters as Array<Record<string, unknown>>) : []
      setNames({
        own: rows.map((row) => ({ id: String(row.id), name: String(row.name ?? ""), isActive: row.isActive !== false, starterKey: typeof row.starterKey === "string" ? row.starterKey : null })),
        starters: starters.map((item) => ({ key: String(item.key), names: [item.name, item.textName].filter((value): value is string => typeof value === "string") })),
      })
    })
  }, [name, lang])
  const isDirty = useCallback(() => baseline.current !== null && snapshotNow.current !== baseline.current, [])
  // The header's «есть несохранённые изменения»: the ref is filled by the effect above, so the mark follows it.
  const [unsaved, setUnsaved] = useState(false)
  useEffect(() => {
    setUnsaved(baseline.current !== null && snapshot !== baseline.current)
  }, [snapshot, saving, loading])

  // Leaving with unsaved changes asks first: «Ləğv et», «← К списку», the menu — any link of this site. A closed or
  // reloaded tab gets the browser's own question. The guard is shared with the other contract editors (use-leave-guard.tsx).
  const leaveGuard = useLeaveGuard(isDirty)

  const record = (step: TemplateStep<Clause>, message: string | null) => {
    steps.current = pushStep(steps.current, step)
    setStepCount(steps.current.length)
    if (message) toast(message, { id: "template-undo", duration: 10_000, action: { label: t("undo"), onClick: () => undo(step.id) } })
  }
  /** The step `id` taken back — or the latest. */
  const undo = (id?: number) => {
    const at = id === undefined ? steps.current.length - 1 : steps.current.findIndex((s) => s.id === id)
    if (at < 0) return
    const [step] = steps.current.splice(at, 1)
    setStepCount(steps.current.length)
    toast.dismiss("template-undo")
    if (step.kind === "question") {
      setQuestions((prev) => [...undoQuestions(prev, step)])
      return
    }
    setClauses((prev) => [...undoClauses(prev, step)])
    if (step.kind === "remove") setActive(step.clauses[0].id)
    const restored = step.kind === "add" ? wordRestored.current.get(step.id) : undefined
    if (restored?.key === "dropped") setWordImport((prev) => (prev ? { ...prev, dropped: restored.value } : prev))
    if (restored?.key === "appendix") setWordImport((prev) => (prev ? { ...prev, appendix: restored.value } : prev))
  }
  const undoLatest = useRef(undo)
  undoLatest.current = undo
  // Cmd+Z / Ctrl+Z outside a field takes back the latest step. In a clause's text the editor undoes its own typing
  // first; with nothing left there, the key comes here.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.shiftKey || e.altKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return
      if ((e.target as Element | null)?.closest?.("input, textarea, select")) return
      if (steps.current.length === 0) return
      e.preventDefault()
      undoLatest.current()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const register = useCallback((id: string, editor: Editor | null) => {
    if (editor) editors.current.set(id, editor)
    else editors.current.delete(id)
  }, [])

  const own = useMemo(() => questions.filter((q) => !isStandardField(q.name)), [questions])
  const byName = useMemo(() => new Map(questions.map((q) => [q.name, q])), [questions])
  const standardLabel = useCallback(
    (field: string) => {
      if (CONTRACT_FIELD_KEYS[field]) return t(CONTRACT_FIELD_KEYS[field])
      // The opening names a side whole: the chip is the side.
      if (field === "our_intro") return tt("stdSideOur")
      if (field === "counterparty_intro") return tt("stdSideCounterparty")
      const [side, ...rest] = field.split("_")
      const part = rest.join("_")
      const sideLabel = tt(side === "our" ? "stdSideOur" : side === "counterparty" ? "stdSideCounterparty" : "stdSideContract")
      const partLabel = tt.has(`stdPart_${part}`) ? tt(`stdPart_${part}`) : part
      return `${sideLabel} · ${partLabel}`
    },
    [t, tt],
  )
  const wordWords = useMemo(() => ({ city: t("wordCity"), field: (n: number) => t("wordFieldN", { n }) }), [t])
  const wordPlaces = useMemo(() => new Map((wordImport?.places ?? []).map((p) => [p.id, p])), [wordImport])
  const describe = useCallback<Describe>(
    (field) => {
      const place = isWordPlace(field) ? wordPlaces.get(field) : undefined
      if (place && wordImport) {
        const filled = placeField(place.choice, wordImport.role)
        if (filled) return { label: standardLabel(filled), kind: "auto" }
        if (place.choice.kind === "ask") return { label: askLabel(place, wordWords), kind: "asked" }
        return { label: place.text, kind: "keep" }
      }
      if (isStandardField(field)) return { label: standardLabel(field), kind: "auto" }
      const question = byName.get(field)
      if (question) return { label: question.label?.trim() || field, kind: "asked" }
      return { label: `{{${field}}}`, kind: "missing" }
    },
    [byName, standardLabel, wordPlaces, wordImport, wordWords],
  )
  const labelsKey = useMemo(
    () => [...own.map((q) => `${q.name}:${q.label ?? ""}`), wordImport ? JSON.stringify([wordImport.role, wordImport.places.map((p) => p.choice)]) : ""].join("|"),
    [own, wordImport],
  )
  // What is saved, counted, checked and previewed: the Word places resolved into fields and questions.
  const resolved = useMemo(() => resolveWordImport(clauses, questions, wordImport, wordWords), [clauses, questions, wordImport, wordWords])
  const savedClauses = resolved.clauses
  const allQuestions = resolved.questions
  const allOwn = useMemo(() => allQuestions.filter((q) => !isStandardField(q.name)), [allQuestions])
  /** A question a Word place made: its «Изменить» opens that place. */
  const askedFrom = useMemo(() => new Map([...resolved.asked].map(([place, question]) => [question, place])), [resolved])
  const outline = useMemo(() => templateOutline(savedClauses, allQuestions), [savedClauses, allQuestions])
  const toSave = useMemo(() => variablesToSave(savedClauses, allQuestions), [savedClauses, allQuestions])
  const problems = useMemo(() => templateProblems(savedClauses, toSave), [savedClauses, toSave])
  const blocks = useMemo(() => clauseBlocks(clauses), [clauses])
  const opening = useMemo(() => new Set(openingIndices(clauses)), [clauses])
  const yesNo = own.filter((q) => q.type === "boolean")
  const questionLabel = (field: string) => byName.get(field)?.label?.trim() || describe(field).label
  /** What the CRM does with a chip of the sheet: the hint under the pointer. */
  const chipHint = (name: string): string | null => {
    const place = isWordPlace(name) ? wordPlaces.get(name) : undefined
    const field = place ? (wordImport ? placeField(place.choice, wordImport.role) : null) : isStandardField(name) ? name : null
    if (field) {
      const from = field.startsWith("our_") ? "chipFromOurs" : field.startsWith("counterparty_") ? "chipFromCounterparty" : "chipFromContract"
      return t("chipHintAuto", { from: t(from) })
    }
    const d = describe(name)
    if (d.kind === "asked") return t("chipHintAsk", { label: d.label })
    if (d.kind === "keep") return t("chipHintKeep")
    return null
  }

  const updateClause = (id: string, patch: Partial<Clause>) => setClauses((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  /** The wordings of one place keep one title — they stay one block while it is typed. */
  const setTitle = (ids: readonly string[], title: string) => setClauses((prev) => prev.map((c) => (ids.includes(c.id) ? { ...c, title } : c)))
  /** The head's number or place-and-date line is the same in every wording of the opening. */
  const setHeaderPart = (ids: readonly string[], part: "number" | "place", value: string) =>
    setClauses((prev) =>
      prev.map((c) => {
        if (!ids.includes(c.id)) return c
        const header = splitHeader(c.body)
        return header ? { ...c, body: joinHeader({ ...header, [part]: value }) } : c
      }),
    )
  const moveBlock = (from: number, by: -1 | 1, clauseId: string) => {
    const next = moveBlockAt(clauses, from, by)
    if (next === clauses) return
    setClauses([...next])
    record({ id: ++stepSeq.current, kind: "move", clauseId, by }, t("undoneMove"))
  }
  const removeBlock = (ids: readonly string[], title: string) => {
    const { clauses: next, step } = withoutBlock(clauses, ids, ++stepSeq.current)
    if (!step) return
    setClauses(next)
    setActive(null)
    setMenuFor(null)
    record(step, title.trim() ? t("undoneRemove", { title: title.trim() }) : t("undoneRemoveUntitled"))
  }

  const select = (key: string) => {
    if (active === key) return
    setActive(key)
    setMenuFor(null)
  }

  /** A field goes where the person was last typing in this block — or at the end of its text. */
  const insertField = (editorIds: readonly string[] | null, field: string) => {
    const last = lastEditor.current
    const id = editorIds ? (last && editorIds.includes(last) ? last : editorIds[editorIds.length - 1]) : last ?? clauses[clauses.length - 1]?.id
    const editor = id ? editors.current.get(id) : undefined
    if (editor) {
      editor.chain().focus(id === last ? undefined : "end").insertContent({ type: "templateField", attrs: { name: field } }).run()
    } else if (id) {
      const clause = clauses.find((c) => c.id === id)
      if (clause) updateClause(id, { body: `${clause.body}{{${field}}}` })
    }
    setMenuFor(null)
    setMenuSearch("")
  }

  const openNewQuestion = (blockKey: string | null, editorIds: string[] | null) => {
    setForm({ mode: "new", blockKey, editorIds })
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
      // An answer the question already had by default stays while its kind does: renaming «Xidməti biz
      // göstəririk?» must not turn the opening around, nor «Ödəniş müddəti» lose its 10 days.
      setQuestions((prev) => prev.map((q) => (q.name === form.name ? { ...shaped, ...(q.type === shaped.type && q.default !== undefined ? { default: q.default } : {}) } : q)))
    } else {
      setQuestions((prev) => [...prev, shaped])
      if (draft.type !== "boolean") insertField(form.editorIds, shaped.name)
    }
    setForm(null)
  }

  const removeQuestion = (field: string) => {
    const at = questions.findIndex((q) => q.name === field)
    if (at < 0) return
    const question = questions[at]
    setQuestions((prev) => prev.filter((q) => q.name !== field))
    record({ id: ++stepSeq.current, kind: "question", question, at }, t("undoneQuestion", { label: question.label?.trim() || field }))
  }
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
    const before = clauses.find((c) => c.id === clauseId)?.conditional
    updateClause(clauseId, { conditional: conditionalOf(show) })
    record({ id: ++stepSeq.current, kind: "show", clauseId, before }, null)
  }

  // ─── «Загрузить из Word» ───
  const hasText = clauses.some((c) => c.title.trim() || c.body.trim())
  /** A file chosen or dropped: over a text already written, the page asks first. */
  const chooseWord = (file: File | null | undefined) => {
    if (!file || wordBusy) return
    if (hasText) setWordReplace(file)
    else void importWord(file)
  }
  const importWord = async (file: File, column?: 0 | 1 | "whole") => {
    setWordBusy(true)
    try {
      const body = new FormData()
      if (isPdfFile(file)) {
        // A PDF is read here, with the pdf.js the site already serves; only its paragraphs go to the server.
        if (file.size > 10 * 1024 * 1024) throw new Error(t("wordError_FILE_TOO_LARGE"))
        let paragraphs: string[]
        try {
          paragraphs = await readPdfParagraphs(file)
        } catch (e) {
          const code = e instanceof PdfTextError ? e.code : "UNREADABLE"
          throw new Error(t(code === "NO_TEXT" ? "wordError_PDF_NO_TEXT" : code === "TOO_MANY_PAGES" ? "wordError_PDF_TOO_MANY_PAGES" : "wordError_PARSE_FAILED"))
        }
        body.append("pdfParagraphs", JSON.stringify(paragraphs))
        body.append("fileName", file.name)
      } else {
        body.append("file", file)
        if (column !== undefined) body.append("column", String(column))
      }
      const res = await fetch("/api/v1/contract-templates/import-docx", { method: "POST", body })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json?.data) {
        const code = typeof json?.code === "string" ? json.code : ""
        throw new Error(WORD_ERRORS.includes(code) ? t(`wordError_${code}`) : t("wordError"))
      }
      const draft = json.data as WordTemplateDraft & { fileName: string; requisites?: WordImport["requisites"]; plain?: WordImport["plain"] }
      setClauses(draft.clauses.map((c) => ({ id: newId(), title: c.title, body: c.body })))
      setQuestions([])
      wordOrigin.current = new Map(draft.places.map((p) => [p.id, p.choice]))
      setWordImport({
        fileName: draft.fileName,
        places: draft.places,
        role: draft.role,
        roles: draft.roles,
        dropped: draft.dropped,
        appendix: draft.appendix ?? null,
        roleBy: draft.roleBy ?? null,
        named: draft.named ?? { a: null, b: null },
        requisites: draft.requisites ?? { filled: true, editable: false },
        skipped: draft.skipped,
        columns: draft.columns ?? null,
        extraParties: draft.extraParties ?? [],
        unnamed: draft.unnamed ?? [],
        plain: draft.plain ?? null,
      })
      wordFile.current = file
      setWordRoleChosen(false)
      setWordChecked(false)
      // A name the file gave follows the file read again (another column); a name the person wrote stays.
      const nameFromFile = !name.trim() || name === wordName.current
      if (nameFromFile) {
        setName(draft.name)
        wordName.current = draft.name
        if (draft.contractType) setContractType(draft.contractType)
      }
      if (!description.trim() || kind === "ready") setDescription(t("wordDescription", { file: draft.fileName }))
      // What could be taken back was about the text that is gone.
      steps.current = []
      wordRestored.current.clear()
      setStepCount(0)
      setActive(null)
      setPicked({})
      setWordPick(null)
      setUpgraded(false)
      setTab("word")
      toast.success(t("wordImported", { file: draft.fileName }))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("wordError"))
    } finally {
      setWordBusy(false)
      if (wordInput.current) wordInput.current.value = ""
    }
  }
  /** A place's select: a CRM field, «Спросит мастер» or «Оставить как в документе». A side's field follows «Кто вы». */
  const choiceOf = (place: WordPlace, value: string): WordChoice => {
    if (value === "keep") return { kind: "keep" }
    if (value === "ask") {
      const origin = wordOrigin.current.get(place.id)
      return place.choice.kind === "ask" ? place.choice : origin?.kind === "ask" ? origin : { kind: "ask", label: null, type: "string" }
    }
    const side = /^(our|counterparty)_(.+)$/u.exec(value)
    const role = wordImport?.role ?? "a"
    if (side) return { kind: "side", side: side[1] === "our" ? role : role === "a" ? "b" : "a", part: side[2] }
    return { kind: "field", field: value }
  }
  const setPlaceChoice = (id: string, choice: WordChoice) =>
    setWordImport((prev) => (prev ? { ...prev, places: prev.places.map((p) => (p.id === id ? { ...p, choice } : p)) } : prev))
  /** A place picked in the panel or on the sheet: the other one shows it. */
  const pickPlace = (id: string, from: "sheet" | "panel") => {
    setWordPick(id)
    if (from === "sheet") setTab("word")
    else {
      const chip = document.querySelector(`[data-testid="template-sheet"] [data-field="${id}"]`) as HTMLElement | null
      chip?.scrollIntoView?.({ block: "center", behavior: "smooth" })
    }
  }
  /** The requisites section left out goes back at the end of the text. */
  const restoreDropped = () => {
    if (!wordImport?.dropped) return
    const dropped = wordImport.dropped
    const id = newId()
    setClauses((prev) => [...prev, { id, title: dropped.title || t("wordRequisitesTitle"), body: dropped.body }])
    setWordImport({ ...wordImport, dropped: null })
    const step: TemplateStep<Clause> = { id: ++stepSeq.current, kind: "add", clauseIds: [id] }
    wordRestored.current.set(step.id, { key: "dropped", value: dropped })
    record(step, t("undoneRestore"))
    setActive(id)
  }
  /** The appendices left out (price protocols) go back at the end of the text, their first line the title. */
  const restoreAppendix = () => {
    if (!wordImport?.appendix) return
    const appendix = wordImport.appendix
    const lines = appendix.body.split("\n")
    if (lines[0]?.trim() === appendix.title.trim()) lines.shift()
    const id = newId()
    setClauses((prev) => [...prev, { id, title: appendix.title, body: lines.join("\n") }])
    setWordImport({ ...wordImport, appendix: null })
    const step: TemplateStep<Clause> = { id: ++stepSeq.current, kind: "add", clauseIds: [id] }
    wordRestored.current.set(step.id, { key: "appendix", value: appendix })
    record(step, t("undoneRestore"))
    setActive(id)
  }

  /** «Əvvəlki mətni qaytar»: the kept text takes the present one's place, and the present one is kept instead. */
  const restorePrevious = async () => {
    const res = await fetch(`/api/v1/contract-templates/${templateId}/restore-previous`, { method: "POST" })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json?.data) {
      throw new Error(t(json?.code === "NO_PREVIOUS" ? "previousGone" : json?.code === "VERSION_CONFLICT" ? "previousConflict" : "previousFailed"))
    }
    showStored.current(json.data)
    setPrevious(readPreviousSummary(json.data.previous))
    // The page goes on from the text that came back: nothing of the other text is left to undo or to check.
    setWordImport(null)
    setWordPick(null)
    wordFile.current = null
    steps.current = []
    wordRestored.current.clear()
    setStepCount(0)
    setActive(null)
    setPicked({})
    setTab("fields")
    baseline.current = null
    setPreviousAsk(false)
    toast.success(t("previousRestored"))
  }

  /**
   * Saves the page. `into` — the template that already bears this name: the text takes its place instead of standing
   * beside it (its own: the text is replaced and the one it replaces kept; a ready-made one: the organization's wording).
   */
  const save = async (into?: NameClash) => {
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
    const saved = snapshot
    const target = into?.kind === "own" ? into.id : templateId
    const asWording = into?.kind === "ready" ? into.key : !templateId ? starterKey : null
    try {
      const res = await fetch(target ? `/api/v1/contract-templates/${target}` : "/api/v1/contract-templates", {
        method: target ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: into?.kind === "own" ? into.name : name.trim(),
          description: description.trim() || undefined,
          clauses: savedClauses,
          variables: toSave,
          defaultContractType: contractType,
          defaultDurationMonths: duration ? parseInt(duration, 10) : target ? null : undefined,
          ...(!target && asWording ? { starterKey: asWording } : {}),
          // A text takes the place of a template's text — a Word file's, or this page's put in its place: the server
          // keeps the text it replaces, for «Əvvəlki mətni qaytar».
          ...((templateId && wordImport) || into?.kind === "own" ? { keepPrevious: true } : {}),
          // a hidden template that takes this text comes back to the list: that is why it was chosen
          ...(into?.kind === "own" && into.hidden ? { isActive: true } : {}),
        }),
      })
      const json = await res.json().catch(() => ({}))
      // Somebody saved their wording of this ready-made template meanwhile: there is one per organization.
      if (res.status === 409 && json.code === "STARTER_VARIANT_EXISTS") throw new Error(t("variantExists"))
      // Another template bears this name: the page says which, beside the name, and what can be done.
      if (res.status === 409 && json.code === "TEMPLATE_NAME_TAKEN" && json.clash) {
        setServerClash(json.clash as NameClash)
        toast.error(t("nameTakenToast", { name: String(json.clash.name ?? name) }))
        nameInput.current?.focus()
        return
      }
      if (!res.ok) {
        throw new Error(json.code === "TEMPLATE_CHECK" && Array.isArray(json.problems) && json.problems.length > 0 ? templateProblemText(tt, json.problems) : json.error ?? tc("errorOccurred"))
      }
      setUpgraded(false)
      baseline.current = saved
      if (into) {
        // the page goes on as the template that took the text
        toast.success(into.kind === "own" ? t("nameTakenReplaced", { name: into.name }) : t("variantSaved"))
        router.replace(`/contracts/templates/${into.kind === "own" ? into.id : json.data?.id}`)
        return
      }
      if (templateId && json.data && "previous" in json.data) setPrevious(readPreviousSummary(json.data.previous))
      if (wordImport) {
        // The places are fields and questions now: the page goes on from what was saved.
        setClauses(savedClauses)
        setQuestions(allQuestions)
        setWordImport(null)
        setWordPick(null)
        setTab("fields")
        baseline.current = null
      }
      toast.success(templateId ? tt("templateUpdated") : starterKey ? t("variantSaved") : tt("templateCreated"))
      // a new template opens as itself and says what comes next
      if (!templateId && json.data?.id) router.replace(`/contracts/templates/${json.data.id}?created=1`)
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
  const placeWords = (places: ClausePlace[]) =>
    places
      .map((p) => (p.kind === "head" ? t("placeHead") : p.kind === "opening" ? t("placeOpening") : p.kind === "clause" ? t("placeClause", { n: p.number }) : t("placeTitled", { title: p.title })))
      .join(", ")
  const variantClauses = new Set(blocks.flatMap((block) => (block.kind === "variants" ? block.indices : [])))
  /** The wording a block shows: the one picked, else the one the question's untouched answer gives. */
  const shownAt = (block: ClauseBlock, key: string): number => {
    if (block.kind === "single") return 0
    if (picked[key] !== undefined) return Math.min(picked[key], block.indices.length - 1)
    const fallback = byName.get(block.name)?.default
    const want = fallback === undefined ? false : String(fallback).trim().toLowerCase() !== "false"
    const at = block.indices.findIndex((i) => {
      const show = clauseShow(clauses[i])
      return show.kind === "if" && show.value === want
    })
    return at < 0 ? 0 : at
  }
  const menuGroups: Array<{ title: string; fields: string[] }> = [
    { title: t("groupContract"), fields: TERM_FIELD_NAMES.filter((f) => !f.startsWith("contract_auto_renew")) },
    // `*_intro` is offered whole; its two parts were the ready-made texts' own (standard-fields.ts)
    { title: t("groupOur"), fields: STANDARD_FIELD_NAMES.filter((f) => f.startsWith("our_") && !OPENING_PART_FIELDS.includes(f)) },
    { title: t("groupCounterparty"), fields: STANDARD_FIELD_NAMES.filter((f) => f.startsWith("counterparty_") && !OPENING_PART_FIELDS.includes(f)) },
    { title: t("groupQuestions"), fields: own.filter((q) => q.type !== "boolean").map((q) => q.name) },
  ]
  const search = menuSearch.trim().toLowerCase()
  const shownGroups = menuGroups
    .map((g) => ({ ...g, fields: g.fields.filter((f) => !search || describe(f).label.toLowerCase().includes(search)) }))
    .filter((g) => g.fields.length > 0)
  // The wizard starts from each question's own answer: «yes» to the role question, Bakı, 10 days.
  const untouched = (q: TemplateQuestion): string | boolean =>
    q.type === "boolean" ? q.default !== undefined && String(q.default).trim().toLowerCase() !== "false" : q.default === undefined ? "" : String(q.default)
  const typed = Object.fromEntries(Object.entries(answers).filter(([, value]) => value !== ""))
  // The wizard's own tick «renews by itself» is off until ticked.
  const startAnswers = { contract_auto_renew: false, ...Object.fromEntries(allQuestions.filter((q) => q.type === "boolean" || !isStandardField(q.name)).map((q) => [q.name, untouched(q)])) }
  const preview = previewClauses(savedClauses, { ...startAnswers, ...typed }, standardLabel)
  const unused = outline.unused.map((field) => byName.get(field)).filter((q): q is TemplateQuestion => Boolean(q))
  const otherProblems = problems.filter((p) => p.code === "variable_name" || p.code === "bad_reference")
  const hasChecks = unused.length > 0 || outline.missing.length > 0 || otherProblems.length > 0

  // What the CRM fills, by meaning: the parties, the contract's terms, the auto-renewal.
  const partyFields = outline.auto.filter((f) => f.startsWith("our_") || f.startsWith("counterparty_"))
  const introUsed = partyFields.some((f) => f.endsWith("_intro"))
  const termFields = outline.auto.filter((f) => f.startsWith("contract_") && !f.startsWith("contract_auto_renew"))
  const autoRows = [
    partyFields.length > 0 && {
      key: "parties",
      title: t("autoParties"),
      detail: [introUsed ? t("autoPartiesIntro") : null, ...partyFields.filter((f) => !f.endsWith("_intro")).map(standardLabel)].filter(Boolean).join(" · "),
    },
    termFields.length > 0 && { key: "terms", title: t("autoTerms"), detail: t("autoTermsDetail", { list: termFields.map(standardLabel).join(", ") }) },
    outline.auto.some((f) => f.startsWith("contract_auto_renew")) && { key: "renew", title: t("autoRenewRow"), detail: t("autoRenewDetail") },
  ].filter((row): row is { key: string; title: string; detail: string } => Boolean(row))

  // What the list calls this row (template-library.ts): a ready-made text, the organization's wording of one, its own.
  const kind: "ready" | "mine" | "own" | null = templateId ? (wordingOf ? "mine" : "own") : starterKey ? "ready" : null
  // The template that already bears the name on the page: read here as the name is changed, or told by the server.
  const clash =
    (names ? templateNameClash(name, names.own, names.starters, { self: templateId, starterKey: kind === "ready" ? starterKey : wordingOf }) : null) ?? serverClash
  // A new template of its own may take that one's place; a template already saved only takes another name.
  const mayTakePlace = clash !== null && !templateId && !starterKey
  const clashPage = clash ? (clash.kind === "own" ? `/contracts/templates/${clash.id}` : `/contracts/templates/new?starter=${encodeURIComponent(clash.key)}`) : null
  // «Попробовать как менеджер»: the sheet shows the contract with the answers on the right.
  const trying = tab === "preview"
  // What «Новый договор» does not let through: a required question with no answer of its own (contract-wizard.tsx).
  const unanswered = allOwn.filter((q) => q.required && q.type !== "boolean" && q.default === undefined && typed[q.name] === undefined)
  const light = (field: string) => ({
    onMouseEnter: () => setLit(field),
    onMouseLeave: () => setLit((now) => (now === field ? null : now)),
    onFocus: () => setLit(field),
    onBlur: () => setLit((now) => (now === field ? null : now)),
  })

  const questionForm = form && (
    <div className="space-y-3 rounded-xl border bg-card p-3 text-left shadow-sm" data-testid="question-form">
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

  // The places of the Word document: what each becomes, grouped as the sheet colours them.
  const wordFieldGroups: Array<{ title: string; fields: string[] }> = [
    { title: t("groupContract"), fields: TERM_FIELD_NAMES.filter((f) => !f.startsWith("contract_auto_renew")) },
    { title: t("groupOur"), fields: STANDARD_FIELD_NAMES.filter((f) => f.startsWith("our_") && f !== "our_intro" && !OPENING_PART_FIELDS.includes(f)) },
    { title: t("groupCounterparty"), fields: STANDARD_FIELD_NAMES.filter((f) => f.startsWith("counterparty_") && f !== "counterparty_intro" && !OPENING_PART_FIELDS.includes(f)) },
  ]
  const wordPanel = (imp: WordImport) => {
    const places = placesInText(clauses, imp)
    const valueOf = (place: WordPlace) => placeField(place.choice, imp.role) ?? place.choice.kind
    const groups = [
      { key: "auto", title: t("wordGroupAuto"), hint: t("wordGroupAutoHint"), places: places.filter((p) => placeField(p.choice, imp.role)) },
      { key: "ask", title: t("wordGroupAsk"), hint: t("wordGroupAskHint"), places: places.filter((p) => p.choice.kind === "ask") },
      { key: "keep", title: t("wordGroupKeep"), hint: t("wordGroupKeepHint"), places: places.filter((p) => p.choice.kind === "keep") },
    ].filter((g) => g.places.length > 0)
    const hasSides = places.some((p) => p.choice.kind === "side")
    const sideNames = imp.roles ?? [t("wordSideFirst"), t("wordSideSecond")]
    const skipped = imp.skipped
    const notCarried = [
      skipped.images > 0 && { key: "images", text: t("wordImages", { count: skipped.images }) },
      skipped.headersFooters && { key: "headers", text: t("wordHeaders") },
      skipped.comments > 0 && { key: "comments", text: t("wordComments", { count: skipped.comments }) },
      skipped.notes > 0 && { key: "notes", text: t("wordNotes", { count: skipped.notes }) },
      skipped.trackedChanges && { key: "tracked", text: t("wordTracked") },
      skipped.tables > 0 && { key: "tables", text: t("wordTables") },
      { key: "format", text: t("wordFormatting") },
    ].filter((row): row is { key: string; text: string } => Boolean(row))
    // The three steps: who you are (only when the text has parties), check the places, save.
    const roleDone = !hasSides || imp.roleBy !== null || wordRoleChosen
    const steps: Array<{ key: "role" | "check" | "save"; label: string; state: StepState }> = [
      ...(hasSides ? [{ key: "role" as const, label: t("wordStepRole"), state: (roleDone ? "done" : "now") as StepState }] : []),
      { key: "check", label: t("wordStepCheck"), state: wordChecked ? "done" : roleDone ? "now" : "next" },
      { key: "save", label: t("wordStepSave"), state: wordChecked ? "now" : "next" },
    ]
    const stepOf = (key: "role" | "check" | "save") => {
      const at = steps.findIndex((x) => x.key === key)
      return { n: at + 1, state: steps[at]?.state ?? "next" }
    }
    const box = (state: StepState) => cn("space-y-3 rounded-xl border p-3", state === "now" && "border-orange-300 ring-2 ring-orange-100 dark:border-orange-800 dark:ring-orange-950")
    const autoCount = places.filter((p) => placeField(p.choice, imp.role)).length
    const askCount = places.filter((p) => p.choice.kind === "ask").length
    const role = stepOf("role")
    const check = stepOf("check")
    const saveStep = stepOf("save")
    // A contract signed with a client: its names became fields, its terms did not (owner 2026-12-06).
    const client = contractClient(imp)
    const columns = imp.columns ?? null
    const columnName = (col: 0 | 1) => t(col === 0 ? "wordColumnLeft" : "wordColumnRight")
    const extraParties = imp.extraParties ?? []
    const unnamed = (imp.unnamed ?? []).map((side) => imp.roles?.[side === "a" ? 0 : 1] ?? sideNames[side === "a" ? 0 : 1])
    const reread = (column: 0 | 1 | "whole") => {
      if (wordFile.current && !wordBusy) void importWord(wordFile.current, column)
    }
    return (
      <div className="space-y-4 p-4" data-testid="word-panel">
        {imp.plain && (
          // A PDF or an old .doc is only text: the blanks «______» and typed clause numbers were found, but places
          // marked with a colour and Word's own list numbers do not come with it — the page says so first.
          <div
            className="flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2.5 text-xs text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100"
            data-testid="word-plain"
          >
            <Info className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
            <div className="space-y-1">
              <b className="block text-sm">{t(imp.plain === "pdf" ? "wordPlainPdfTitle" : "wordPlainDocTitle")}</b>
              <p>{t("wordPlainLead")}</p>
              {imp.plain === "pdf" && <p>{t("wordPlainPdfLines")}</p>}
            </div>
          </div>
        )}
        {columns && (
          // A contract typed in two columns is, as a rule, two languages side by side: the left one alone was read as
          // the text, and the page says so before anything else and offers the other. «Both together» is for a
          // table of two columns that is one text after all — then every clause joins the two, and the page warns.
          <div
            className={cn(
              "space-y-2 rounded-xl border px-3 py-2.5 text-xs",
              columns.taken === null
                ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100"
                : "border-sky-200 bg-sky-50 text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100",
            )}
            data-testid="word-columns"
            data-taken={columns.taken === null ? "whole" : String(columns.taken)}
          >
            <p className="flex gap-2">
              {columns.taken === null ? <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden /> : <Columns2 className="mt-0.5 h-4 w-4 flex-none" aria-hidden />}
              <span>
                <b>{t("wordColumnsTitle")}</b>{" "}
                {columns.taken === null ? t("wordColumnsWhole") : t("wordColumnsTaken", { column: columnName(columns.taken) })}
              </span>
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {([0, 1] as const).map((col) => (
                <button
                  key={col}
                  type="button"
                  disabled={wordBusy || columns.taken === col}
                  aria-pressed={columns.taken === col}
                  onClick={() => reread(col)}
                  data-testid={`word-column-${col}`}
                  className={cn(
                    "min-w-0 rounded-lg border bg-card px-2.5 py-1.5 text-left text-foreground transition-colors",
                    columns.taken === col ? "border-primary ring-1 ring-primary/40" : "hover:border-primary/60 disabled:opacity-60",
                  )}
                >
                  <span className="flex items-center gap-1 font-bold">
                    {columns.taken === col && <Check className="h-3.5 w-3.5 flex-none text-primary" aria-hidden />}
                    {columnName(col)}
                  </span>
                  <span className="block truncate text-muted-foreground">«{columns.samples[col]}…»</span>
                </button>
              ))}
            </div>
            {columns.taken !== null && (
              <button type="button" disabled={wordBusy} onClick={() => reread("whole")} data-testid="word-column-whole" className="font-semibold underline underline-offset-2 disabled:opacity-60">
                {t("wordColumnsBoth")}
              </button>
            )}
            {wordBusy && (
              <p className="flex items-center gap-1.5 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{t("wordColumnsReading")}</p>
            )}
          </div>
        )}
        <ol className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }} data-testid="word-steps">
          {steps.map((step, i) => (
            <li
              key={step.key}
              data-state={step.state}
              className={cn(
                "flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-bold",
                step.state === "now" ? "bg-orange-50 text-foreground dark:bg-orange-950/40" : "bg-muted text-muted-foreground",
              )}
            >
              <StepNumber n={i + 1} state={step.state} />
              <span className="truncate">{step.label}</span>
            </li>
          ))}
        </ol>
        {hasSides && (
          <div className={box(role.state)} data-testid="word-role">
            <StepTitle n={role.n} state={role.state} text={t("wordRoleTitle")} hint={t("wordRoleHint")} hintLabel={t("hintLabel")} />
            <div className="flex flex-wrap gap-1" role="group" aria-label={t("wordRoleTitle")}>
              {(["a", "b"] as const).map((side, i) => (
                <Button
                  key={side}
                  type="button"
                  size="sm"
                  variant={imp.role === side ? "selected" : "outline"}
                  aria-pressed={imp.role === side}
                  data-testid={`word-role-${side}`}
                  onClick={() => {
                    setWordImport({ ...imp, role: side })
                    setWordRoleChosen(true)
                  }}
                  className="h-7 px-2.5 text-xs"
                >
                  {sideNames[i]}
                </Button>
              ))}
            </div>
            {imp.roleBy !== null ? (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="word-role-found">
                {t("wordRoleFound", { name: imp.roleBy })}
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100" data-testid="word-role-guess">
                <span className="min-w-0 flex-1 basis-48">{t(imp.requisites.filled ? "wordRoleNotFound" : "wordRoleNoRequisites")}</span>
                {!imp.requisites.filled &&
                  (imp.requisites.editable ? (
                    <Button type="button" size="sm" variant="outline" className="h-7 flex-none text-xs" data-testid="word-fill-requisites" onClick={() => setOurOpen(true)}>
                      {t("wordFillRequisites")}
                    </Button>
                  ) : (
                    <span className="flex-none font-semibold">{t("wordRequisitesByAdmin")}</span>
                  ))}
              </div>
            )}
          </div>
        )}
        <div className={box(check.state)} data-testid="word-check">
          <StepTitle n={check.n} state={check.state} text={t("wordCheckTitle")} />
          {client !== null && (
            <div className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100" data-testid="word-client-warning">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
              <p>
                <b>{t("wordClientTitle")}</b> {client ? t("wordClientNamed", { name: client }) : t("wordClientUnnamed")} {t("wordClientCheck")}
              </p>
            </div>
          )}
          {extraParties.length > 0 && (
            // A third party (a guarantor, a payer): the CRM fills two sides, so this one is asked of the manager.
            <div className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100" data-testid="word-extra-parties">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
              <p>
                <b>{t("wordExtraTitle")}</b> {t("wordExtraText", { roles: extraParties.map((role) => `«${role}»`).join(", "), count: extraParties.length })}
              </p>
            </div>
          )}
          {unnamed.length > 0 && (
            <div className="flex gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/40 dark:text-amber-100" data-testid="word-unnamed">
              <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
              <p>
                <b>{t("wordUnnamedTitle", { roles: unnamed.map((role) => `«${role}»`).join(", "), count: unnamed.length })}</b> {t("wordUnnamedText")}
              </p>
            </div>
          )}
          {places.length === 0 && <p className="text-sm text-muted-foreground">{t("wordNoPlaces")}</p>}
          {groups.map((group) => (
            <div key={group.key} className="space-y-1.5" data-testid={`word-group-${group.key}`}>
              <p className="flex items-center gap-1.5 text-sm font-bold">
                <span aria-hidden className={cn("h-2.5 w-2.5 flex-none rounded-[3px]", GROUP_DOT[group.key as keyof typeof GROUP_DOT])} />
                {group.title} · {group.places.length}
                <InfoHint text={group.hint} label={t("hintLabel")} />
              </p>
              {group.places.map((place) => {
                const choice = place.choice
                return (
                  <div
                    key={place.id}
                    data-testid={`word-place-${place.id}`}
                    onClick={() => pickPlace(place.id, "panel")}
                    className={cn("@container rounded-lg border px-3 py-2", wordPick === place.id && "border-primary ring-1 ring-primary/40")}
                  >
                    <div className="grid gap-1.5 @sm:grid-cols-[minmax(0,1fr)_minmax(0,47%)] @sm:items-center">
                      <p className="line-clamp-2 text-xs text-muted-foreground">
                        {place.before && `…${place.before} `}
                        <b className="text-foreground">{place.text}</b>
                        {place.after && ` ${place.after}${/[.!?;:]$/u.test(place.after) ? "" : "…"}`}
                      </p>
                      <Hint text={t("wordChoiceHint")} side="left">
                        <select
                          value={valueOf(place)}
                          aria-label={t("wordChoiceLabel", { text: place.text })}
                          data-testid={`word-choice-${place.id}`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setPlaceChoice(place.id, choiceOf(place, e.target.value))}
                          className="h-8 w-full rounded-md border bg-card px-2 text-xs font-semibold"
                        >
                          {wordFieldGroups.map((g) => (
                            <optgroup key={g.title} label={g.title}>
                              {g.fields.map((f) => (
                                <option key={f} value={f}>{standardLabel(f)}</option>
                              ))}
                            </optgroup>
                          ))}
                          <option value="ask">{t("wordOptionAsk")}</option>
                          <option value="keep">{t("wordOptionKeep")}</option>
                        </select>
                      </Hint>
                    </div>
                    {choice.kind === "ask" && (
                      <div className="mt-1.5 space-y-1" onClick={(e) => e.stopPropagation()}>
                        <div className="flex gap-2">
                          <Input
                            value={choice.label ?? ""}
                            placeholder={askLabel(place, wordWords)}
                            aria-label={t("wordQuestionLabel")}
                            data-testid={`word-label-${place.id}`}
                            onChange={(e) => setPlaceChoice(place.id, { ...choice, label: e.target.value })}
                            className="h-8 text-xs"
                          />
                          <select
                            value={choice.type}
                            aria-label={t("qType")}
                            onChange={(e) => setPlaceChoice(place.id, { ...choice, type: e.target.value as "string" | "number" | "date" })}
                            className="h-8 rounded-md border bg-card px-2 text-xs"
                          >
                            {(["string", "number", "date"] as const).map((type) => (
                              <option key={type} value={type}>{typeWord(type)}</option>
                            ))}
                          </select>
                        </div>
                        <p className="text-xs text-muted-foreground">{t("wordQuestionTip")}</p>
                      </div>
                    )}
                    {place.note === "in_words" && <p className="mt-1.5 text-xs text-muted-foreground">{t("wordInWords")}</p>}
                  </div>
                )
              })}
            </div>
          ))}
          <div className="space-y-1.5" data-testid="word-not-carried">
            <p className="flex items-center gap-1.5 text-sm font-bold">
              {t("wordNotCarried")}
              <InfoHint text={t("wordNotCarriedHint")} label={t("hintLabel")} />
            </p>
            {imp.dropped && (
              <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-xs">
                <span className="min-w-0 flex-1 basis-48">{imp.dropped.title ? t("wordDropped", { title: imp.dropped.title }) : t("wordDroppedUntitled")}</span>
                <Button type="button" size="sm" variant="outline" className="h-7 flex-none text-xs" data-testid="word-restore" onClick={restoreDropped}>
                  {t("wordRestore")}
                </Button>
              </div>
            )}
            {imp.appendix && (
              <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-xs" data-testid="word-appendix">
                <span className="min-w-0 flex-1 basis-48">
                  <b>{t("wordAppendixTitle", { count: imp.appendix.count })}</b> — {t("wordAppendix", { title: imp.appendix.title })}
                </span>
                <Button type="button" size="sm" variant="outline" className="h-7 flex-none text-xs" data-testid="word-restore-appendix" onClick={restoreAppendix}>
                  {t("wordRestore")}
                </Button>
              </div>
            )}
            <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
              {notCarried.map((row) => (
                <li key={row.key}>{row.text}</li>
              ))}
            </ul>
          </div>
          {!wordChecked && (
            <Button type="button" size="sm" variant="outline" data-testid="word-checked" onClick={() => setWordChecked(true)}>
              <Check className="mr-1 h-4 w-4" />
              {t("wordAllRight")}
            </Button>
          )}
        </div>
        <div className={box(saveStep.state)} data-testid="word-save-step">
          <StepTitle n={saveStep.n} state={saveStep.state} text={t("wordSaveTitle")} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 basis-40 text-xs text-muted-foreground">{t("wordSaveText", { fields: autoCount, questions: askCount })}</span>
            <Button type="button" size="sm" disabled={saving} data-testid="word-save" onClick={() => void save()}>
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              {t("save")}
            </Button>
          </div>
        </div>
      </div>
    )
  }

  const fieldMenu = (editorIds: string[], blockKey: string) => (
    <div className="mt-2 space-y-2 rounded-xl border bg-card p-2 text-left shadow-lg" data-testid="field-menu">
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
                <button key={field} type="button" onClick={() => insertField(editorIds, field)} className={cn(CHIP_BASE, CHIP[d.kind], "cursor-pointer")}>
                  {d.label}
                </button>
              )
            })}
          </div>
        </div>
      ))}
      {shownGroups.length === 0 && <p className="px-1 text-xs text-muted-foreground">{t("noMatch")}</p>}
      <button type="button" onClick={() => openNewQuestion(blockKey, editorIds)} className="w-full border-t px-1 pt-2 text-left text-sm font-bold text-primary">{t("newQuestion")}</button>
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
            {kind ? name || t("titleNew") : t("titleNew")}
            {kind && (
              <span
                data-testid="template-kind"
                data-kind={kind}
                className={cn(
                  "inline-flex rounded-md px-1.5 py-px text-xs font-semibold tracking-normal",
                  kind === "ready" ? "border bg-muted text-muted-foreground" : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
                )}
              >
                {tt(kind === "ready" ? "kindReady" : kind === "mine" ? "kindMine" : "kindOwn")}
              </span>
            )}
            <HelpButton slug="contract-templates" variant="label" />
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {unsaved && (
            <span className="inline-flex rounded-md bg-amber-100 px-1.5 py-px text-xs font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200" data-testid="template-unsaved">
              {t("unsavedMark")}
            </span>
          )}
          {stepCount > 0 && (
            <Button type="button" variant="outline" onClick={() => undo()} title={t("undoHint")} data-testid="template-undo">
              <Undo2 className="mr-1.5 h-4 w-4" />
              {t("undo")}
            </Button>
          )}
          <Button asChild variant="outline"><Link href="/contracts/templates">{tc("cancel")}</Link></Button>
          <Button onClick={() => void save()} disabled={saving} data-testid="template-save">
            {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            {t(kind === "ready" ? "saveAsMine" : "save")}
          </Button>
        </div>
      </div>

      {kind === "ready" && (
        <div className="flex gap-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100" data-testid="template-banner" data-kind="ready">
          <Info className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
          <div className="min-w-0 flex-1 space-y-2">
            <p><b>{t("readyBannerTitle")}</b> {t("readyBannerText")}</p>
            {!wordImport && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-sky-200/80 pt-2 dark:border-sky-900" data-testid="ready-word">
                <p className="min-w-0 flex-1 basis-64">{t("readyWordLead")}</p>
                <Button type="button" size="sm" variant="outline" disabled={wordBusy} onClick={() => wordInput.current?.click()} data-testid="ready-word-choose">
                  {wordBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileUp className="mr-1 h-4 w-4" />}
                  {t("readyWordAction")}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
      {created && templateId && kind !== "ready" && (
        // What comes after a template (owner 2026-12-06, «чтоб я сам смог это делать без тебя»): the contract, the
        // client's requisites, the documents, our requisites — each with where to do it.
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900 dark:bg-emerald-950/40" data-testid="template-next">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <b className="text-base text-emerald-950 dark:text-emerald-100">{t("nextTitle", { name: name.trim() })}</b>
              <p className="text-sm text-emerald-900/80 dark:text-emerald-200/80">{t("nextLead")}</p>
            </div>
            <button type="button" aria-label={tc("close")} className="flex-none text-emerald-900/70 hover:text-emerald-950 dark:text-emerald-200" onClick={() => setCreated(false)}>
              <X className="h-4 w-4" />
            </button>
          </div>
          <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                n: 1,
                text: t("next1Text", { count: allOwn.length }),
                action: (
                  <Button asChild size="sm" data-testid="next-contract">
                    <Link href={`/contracts/new?template=${encodeURIComponent(templateId)}`}>{t("next1Action")}</Link>
                  </Button>
                ),
              },
              { n: 2, text: t("next2Text"), action: <Button type="button" size="sm" variant="outline" onClick={() => setHelpSlug("contracts")}>{t("nextHow")}</Button> },
              { n: 3, text: t("next3Text"), action: <Button type="button" size="sm" variant="outline" onClick={() => setHelpSlug("contract-detail")}>{t("nextHow")}</Button> },
              {
                n: 4,
                text: t("next4Text"),
                action: (
                  <Button asChild size="sm" variant="outline">
                    <Link href="/contracts/requisites">{t("next4Action")}</Link>
                  </Button>
                ),
              },
            ].map((step) => (
              <li key={step.n} className="flex flex-col gap-2 rounded-lg border bg-card p-3">
                <b className="flex items-center gap-2 text-sm">
                  <StepNumber n={step.n} state="next" />
                  {t(`next${step.n}Title`)}
                </b>
                <p className="flex-1 text-xs text-muted-foreground">{step.text}</p>
                <div>{step.action}</div>
              </li>
            ))}
          </ol>
        </section>
      )}
      {kind === "mine" && (
        <div className="flex gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" data-testid="template-banner" data-kind="mine">
          <Check className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
          <p><b>{t("mineBannerTitle")}</b> {t("mineBannerText")}</p>
        </div>
      )}
      {templateId && previous && !wordImport && (
        // A Word file replaced this template's text: the text it replaced is kept, and one press swaps them back.
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm" data-testid="previous-text" data-kind={previous.kind}>
          <History className="h-4 w-4 flex-none text-muted-foreground" aria-hidden />
          <p className="min-w-0 flex-1 basis-64">
            <b>{t(previous.kind === "restored" ? "previousBannerRestored" : "previousBannerReplaced", { date: formatDate(previous.at, locale, DAY), who: previous.byName ?? "", named: previous.byName ? "yes" : "no" })}</b>{" "}
            <span className="text-muted-foreground">{t(previous.kind === "restored" ? "previousBannerKeptWord" : "previousBannerKept", { clauses: previous.clauses })}</span>
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => setPreviousAsk(true)} data-testid="previous-restore">
            <Undo2 className="mr-1 h-4 w-4" />
            {t("previousRestore")}
          </Button>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-1">
          <Label htmlFor="tpl-name">{tt("templateName")}</Label>
          <Input
            id="tpl-name"
            ref={nameInput}
            value={name}
            placeholder={tt("templateNamePlaceholder")}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={clash ? true : undefined}
            aria-describedby={clash ? "tpl-name-taken" : undefined}
          />
          {clash && (
            <div
              id="tpl-name-taken"
              role="status"
              className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100"
              data-testid="template-name-taken"
              data-clash={clash.kind}
            >
              <p className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-amber-600 dark:text-amber-400" aria-hidden />
                <span>
                  <b>{t(clash.kind === "ready" ? "nameTakenReady" : clash.hidden ? "nameTakenHidden" : "nameTakenOwn", { name: clash.name })}</b>{" "}
                  {t("nameTakenWhy")}
                </span>
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {mayTakePlace && (
                  <Button type="button" size="sm" disabled={saving} onClick={() => setReplaceInto(clash)} data-testid="template-name-take-place">
                    {t(clash.kind === "ready" ? "nameTakenReplaceReady" : "nameTakenReplace")}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    nameInput.current?.focus()
                    nameInput.current?.select()
                  }}
                  data-testid="template-name-rename"
                >
                  {t("nameTakenRename")}
                </Button>
                {clashPage && (
                  <Button asChild size="sm" variant="ghost">
                    <Link href={clashPage} data-testid="template-name-open">{t("nameTakenOpen")}</Link>
                  </Button>
                )}
              </div>
            </div>
          )}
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

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        {/* ── The text, as a sheet ── */}
        <section className="min-w-0 rounded-xl border bg-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <div className="flex items-start gap-2">
              {trying ? <Eye className="mt-0.5 h-4 w-4 flex-none text-primary" aria-hidden /> : <Pencil className="mt-0.5 h-4 w-4 flex-none text-muted-foreground" aria-hidden />}
              <div>
                <b>{t(trying ? "tryTextTitle" : "textTitle")}</b>
                <p className="text-xs text-muted-foreground">{t(trying ? "tryTextHint" : "textHint")}</p>
              </div>
            </div>
            <div className={cn("flex flex-wrap gap-2", trying && "hidden")}>
              {/* A template that exists takes a Word file too (owner 2026-12-08): its text and questions are replaced. */}
              <Hint text={t(kind ? "replaceFromWordHint" : "fromWordHint")}>
                <Button
                  ref={kind ? wordChooseButton : undefined}
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={wordBusy}
                  onClick={() => wordInput.current?.click()}
                  className={cn(kind && wordInvited && "ring-2 ring-primary ring-offset-1")}
                  data-testid="word-upload"
                >
                  {wordBusy ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <FileUp className="mr-1 h-4 w-4" />}
                  {t(kind ? "replaceFromWord" : "fromWord")}
                </Button>
              </Hint>
              <Button type="button" size="sm" variant="outline" onClick={() => setLibraryOpen(true)}><Library className="mr-1 h-4 w-4" />{t("fromLibrary")}</Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const id = newId()
                  setClauses((prev) => [...prev, { id, title: "", body: "" }])
                  setActive(id)
                }}
              >
                {t("addClause")}
              </Button>
            </div>
          </header>
          {/* The editors stay mounted under «Попробовать как менеджер»: the text is the same when the person comes back. */}
          <div className={cn("bg-muted/40 p-2 sm:p-5", trying && "hidden")}>
            <input
              ref={wordInput}
              type="file"
              accept={WORD_ACCEPT}
              className="hidden"
              data-testid="word-file"
              onChange={(e) => chooseWord(e.target.files?.[0])}
            />
            {!kind && !wordImport && !hasText && (
              <div
                data-testid="word-drop"
                onDragOver={(e) => {
                  e.preventDefault()
                  setWordDrag(true)
                }}
                onDragLeave={() => setWordDrag(false)}
                onDrop={(e) => {
                  e.preventDefault()
                  setWordDrag(false)
                  chooseWord(e.dataTransfer.files?.[0])
                }}
                className={cn(
                  "mx-auto mb-3 grid max-w-[48rem] gap-4 rounded-xl border-2 border-dashed p-4 sm:p-5",
                  wordDrag || wordInvited ? "border-primary bg-primary/5" : "border-muted-foreground/30 bg-card",
                )}
              >
                <div className="flex items-start gap-3">
                  <FileUp className="mt-0.5 h-6 w-6 flex-none text-muted-foreground" aria-hidden />
                  <div className="min-w-0">
                    <b className="text-base">{t("wordDropTitle")}</b>
                    <p className="text-sm text-muted-foreground">{t("wordDropLead")}</p>
                  </div>
                </div>
                {/* What happens with the file, before it is chosen: the person sees the three steps ahead. */}
                <ol className="grid gap-2 sm:grid-cols-3" data-testid="word-drop-steps">
                  {([1, 2, 3] as const).map((n) => (
                    <li key={n} className="rounded-lg border bg-card px-3 py-2">
                      <b className="flex items-center gap-1.5 text-sm">
                        <StepNumber n={n} state="next" />
                        {t(`wordDropStep${n}`)}
                      </b>
                      <p className="mt-1 text-xs text-muted-foreground">{t(`wordDropStep${n}Text`)}</p>
                    </li>
                  ))}
                </ol>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 basis-52 text-xs text-muted-foreground">
                    {t("wordDropHint")}{" "}
                    <button type="button" className="font-semibold text-foreground underline underline-offset-2" data-testid="word-how" onClick={() => setHelpSlug("contract-templates")}>
                      {t("wordHowItWorks")}
                    </button>
                  </p>
                  <Button ref={wordChooseButton} type="button" size="sm" disabled={wordBusy} onClick={() => wordInput.current?.click()} data-testid="word-choose">
                    {wordBusy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    {wordBusy ? t("wordReading") : t("wordChoose")}
                  </Button>
                </div>
              </div>
            )}
            {wordImport && (
              <div className="mx-auto mb-3 flex max-w-[48rem] flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100" data-testid="word-banner">
                <span className="min-w-0 flex-1 basis-64">
                  {t("wordBanner", { file: wordImport.fileName, clauses: clauses.length, places: placesInText(clauses, wordImport).length })}
                </span>
                <Button type="button" size="sm" variant="outline" className="h-7 text-xs" disabled={wordBusy} onClick={() => wordInput.current?.click()}>
                  {t("wordAnother")}
                </Button>
              </div>
            )}
            {upgraded && (
              <p className="mx-auto mb-3 max-w-[48rem] rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="upgraded-note">
                {t("upgradedNote")}
              </p>
            )}
            <div
              className="mx-auto max-w-[48rem] space-y-1 rounded-md border bg-card px-4 py-6 shadow-sm sm:px-10 sm:py-10"
              data-testid="template-sheet"
              onMouseOver={(e) => {
                const chip = (e.target as Element | null)?.closest?.("[data-field]") as HTMLElement | null
                if (chipTimer.current) clearTimeout(chipTimer.current)
                const text = chip ? chipHint(chip.getAttribute("data-field") ?? "") : null
                if (!chip || !text) return setChipTip(null)
                chipTimer.current = setTimeout(() => {
                  const r = chip.getBoundingClientRect()
                  setChipTip({ text, x: r.left + r.width / 2, y: r.bottom + 8 })
                }, 200)
              }}
              onMouseLeave={() => {
                if (chipTimer.current) clearTimeout(chipTimer.current)
                setChipTip(null)
              }}
              onClick={(e) => {
                const id = (e.target as Element | null)?.closest?.("[data-field]")?.getAttribute("data-field")
                if (id && wordPlaces.has(id)) pickPlace(id, "sheet")
              }}
            >
              {wordPick && <style>{`[data-testid="template-sheet"] [data-field="${wordPick}"]{outline:2px solid currentColor;outline-offset:2px}`}</style>}
              {lit && lit !== wordPick && /^\w+$/.test(lit) && (
                <style>{`[data-testid="template-sheet"] [data-field="${lit}"],[data-testid="preview-document"] [data-field="${lit}"]{outline:2px solid currentColor;outline-offset:2px}`}</style>
              )}
              {blocks.map((block, blockIndex) => {
                const indices = blockClauses(block)
                const ids = indices.map((i) => clauses[i].id)
                const key = ids[0]
                const position = shownAt(block, key)
                const index = indices[position]
                const clause = clauses[index]
                const isActive = active === key
                const isHead = opening.has(index)
                const heads = isHead ? indices.map((i) => splitHeader(clauses[i].body)) : []
                const header: ClauseHeader | null =
                  heads.length > 0 && heads.every((h) => h && h.number === heads[0]!.number && h.place === heads[0]!.place) ? heads[position] : null
                const editorIds = header ? [`${clause.id}:number`, `${clause.id}:place`, clause.id] : [clause.id]
                const show = clauseShow(clause)
                const showValue = show.kind === "always" ? "always" : `${show.value ? "yes" : "no"}:${show.name}`
                const textProps = {
                  describe,
                  labelsKey,
                  register,
                }
                return (
                  <div
                    key={key}
                    data-testid={`clause-${index + 1}`}
                    data-active={isActive ? "true" : undefined}
                    onClick={() => select(key)}
                    onFocus={() => select(key)}
                    className={cn(
                      "relative -mx-2 rounded-lg px-2 py-2 transition-colors sm:-mx-4 sm:px-4",
                      isActive ? "bg-primary/[0.04] ring-1 ring-primary/30" : "hover:bg-muted/50",
                      isHead && "pb-4",
                    )}
                  >
                    {isActive && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary" />}
                    <TitleField
                      value={clause.title}
                      placeholder={t("clauseTitlePlaceholder")}
                      onChange={(title) => setTitle(ids, title)}
                      className={isHead ? "text-center text-base tracking-wide" : "text-[15px]"}
                    />
                    {header && (
                      <div className="mt-2 grid gap-x-6 sm:flex sm:items-baseline sm:justify-between">
                        <div className="min-w-0 sm:flex-1">
                          <ClauseText
                            key={`${clause.id}:number`}
                            editorId={`${clause.id}:number`}
                            body={header.number}
                            placeholder="№"
                            onBody={(value) => setHeaderPart(ids, "number", value)}
                            onFocus={() => { lastEditor.current = `${clause.id}:number` }}
                            {...textProps}
                          />
                        </div>
                        <div className="min-w-0 sm:flex-1">
                          <ClauseText
                            key={`${clause.id}:place`}
                            editorId={`${clause.id}:place`}
                            body={header.place}
                            placeholder={t("clauseTextPlaceholder")}
                            className="sm:[&_p]:text-right"
                            onBody={(value) => setHeaderPart(ids, "place", value)}
                            onFocus={() => { lastEditor.current = `${clause.id}:place` }}
                            {...textProps}
                          />
                        </div>
                      </div>
                    )}
                    {block.kind === "variants" && (
                      <div className={cn("flex flex-wrap items-center gap-2 text-xs text-muted-foreground", header ? "mb-1 mt-3" : "my-1")}>
                        <span>{t("variantsOf", { label: questionLabel(block.name) })}</span>
                        <span role="group" aria-label={questionLabel(block.name)} className="inline-flex gap-1">
                          {block.indices.map((i, at) => {
                            const value = clauseShow(clauses[i])
                            const on = at === position
                            return (
                              <Button
                                key={clauses[i].id}
                                type="button"
                                size="sm"
                                variant={on ? "selected" : "outline"}
                                aria-pressed={on}
                                data-testid={`variant-${i + 1}`}
                                onClick={() => {
                                  setPicked((prev) => ({ ...prev, [key]: at }))
                                  select(key)
                                }}
                                className="h-7 px-2.5 text-xs"
                              >
                                {t(value.kind === "if" && value.value ? "yes" : "no")}
                              </Button>
                            )
                          })}
                        </span>
                      </div>
                    )}
                    <div className={cn(header || isHead ? "mt-2" : "mt-0.5")}>
                      <ClauseText
                        key={clause.id}
                        editorId={clause.id}
                        body={header ? header.rest : clause.body}
                        placeholder={t("clauseTextPlaceholder")}
                        testId={`clause-text-${clause.id}`}
                        onBody={(value) => updateClause(clause.id, { body: header ? joinHeader({ ...header, rest: value }) : value })}
                        onFocus={() => { lastEditor.current = clause.id }}
                        {...textProps}
                      />
                    </div>
                    {isActive && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-dashed border-primary/30 pt-2.5" data-testid="clause-tools">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          data-testid={`add-field-${index + 1}`}
                          onClick={() => {
                            setMenuFor(menuFor === key ? null : key)
                            setMenuSearch("")
                          }}
                        >
                          <Plus className="mr-0.5 h-3 w-3" />{t("addField").replace(/^\+\s*/u, "")}
                        </Button>
                        <label className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                          {t("show")}
                          <select
                            value={showValue}
                            onChange={(e) => setShow(clause.id, e.target.value)}
                            className={cn("h-7 min-w-0 max-w-[15rem] rounded-md border bg-card px-2 text-xs font-semibold text-foreground", clause.conditional && "border-primary text-primary")}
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
                              <option value={showValue}>{t(show.value ? "showIfYes" : "showIfNo", { label: questionLabel(show.name) })}</option>
                            )}
                          </select>
                        </label>
                        {yesNo.length === 0 && <span className="text-xs text-muted-foreground">{t("showHint")}</span>}
                        <span className="ml-auto inline-flex items-center gap-1">
                          <Button type="button" size="icon" variant="outline" className="h-7 w-7" aria-label={t("moveUp")} disabled={blockIndex === 0} onClick={() => moveBlock(blockIndex, -1, key)}><ArrowUp className="h-3.5 w-3.5" /></Button>
                          <Button type="button" size="icon" variant="outline" className="h-7 w-7" aria-label={t("moveDown")} disabled={blockIndex === blocks.length - 1} onClick={() => moveBlock(blockIndex, 1, key)}><ArrowDown className="h-3.5 w-3.5" /></Button>
                          <Button type="button" size="icon" variant="outline" className="h-7 w-7 text-destructive" aria-label={t("removeClause")} disabled={blocks.length === 1} onClick={() => removeBlock(ids, clause.title)}><Trash2 className="h-3.5 w-3.5" /></Button>
                        </span>
                      </div>
                    )}
                    {isActive && menuFor === key && fieldMenu(editorIds, key)}
                    {isActive && form?.mode === "new" && form.blockKey === key && <div className="mt-2">{questionForm}</div>}
                  </div>
                )
              })}
              <div className="pt-5">
                <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">{t("requisitesTail")}</p>
              </div>
            </div>
          </div>
          {trying && (
            <div className="bg-muted/40 p-2 sm:p-5">
              <div className="mx-auto max-w-[48rem] space-y-3 rounded-md border bg-card px-4 py-6 text-sm shadow-sm sm:px-10 sm:py-10" data-testid="preview-document">
                {preview.length === 0 && <p className="text-xs text-muted-foreground">{t("previewEmpty")}</p>}
                {preview.map((clause, index) => {
                  if (clause.shown) {
                    return (
                      <div key={index} className="space-y-0.5">
                        <b className={cn("block", opening.has(index) && "text-center")}>{clause.title}</b>
                        <p className="whitespace-pre-wrap leading-7">
                          {clause.pieces.map((piece, i) =>
                            "text" in piece ? (
                              <span key={i}>{piece.text}</span>
                            ) : (
                              <span
                                key={i}
                                data-field={piece.field}
                                data-kind={piece.kind}
                                className={cn("rounded px-1", piece.kind === "answer" ? "bg-amber-100 dark:bg-amber-900/50" : piece.kind === "auto" ? CHIP.auto : CHIP.missing)}
                              >
                                {piece.value}
                              </span>
                            ),
                          )}
                        </p>
                      </div>
                    )
                  }
                  // A wording the answer did not pick is no clause missing: the other wording stands in its place.
                  const block = blocks.find((b) => b.kind === "variants" && b.indices.includes(index))
                  if (block && blockClauses(block).some((i) => preview[i]?.shown)) return null
                  return (
                    <p key={index} className="text-xs italic text-muted-foreground">
                      {t("hiddenClause", { title: clause.title, label: byName.get(clause.because)?.label || clause.because, answer: t(clause.value ? "no" : "yes") })}
                    </p>
                  )
                })}
                <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">{t("requisitesTail")}</p>
              </div>
            </div>
          )}
        </section>

        {/* ── Fields and preview ── */}
        <section
          ref={panel}
          // On a phone the panel stands under the text; above it while the contract is tried as a manager, and while the
          // Word steps are open — a long contract would push them out of sight.
          className={cn("min-w-0 rounded-xl border bg-card lg:sticky lg:top-4", (trying || (wordImport && tab === "word")) && "max-lg:order-first")}
          data-testid="template-panel"
        >
          <header className="border-b px-3 py-3">
            <div className="flex flex-wrap gap-1 rounded-lg bg-muted p-0.5" role="tablist" aria-label={t("panelTitle")}>
              {(wordImport ? (["word", "fields", "preview"] as const) : (["fields", "preview"] as const)).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  data-testid={`tab-${key}`}
                  onClick={() => {
                    setTab(key)
                    // The panel changes its place on a phone: the button just pressed stays on the screen.
                    requestAnimationFrame(() => panel.current?.scrollIntoView?.({ block: "nearest" }))
                  }}
                  className={cn("inline-flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold", tab === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
                >
                  {key === "preview" && <Eye className="h-3.5 w-3.5 flex-none" aria-hidden />}
                  {key === "word" ? t("wordTab", { count: placesInText(clauses, wordImport).length }) : t(key === "fields" ? "fieldsTab" : "previewTab")}
                </button>
              ))}
            </div>
          </header>

          {tab === "word" && wordImport ? (
            wordPanel(wordImport)
          ) : tab === "fields" ? (
            <div className="space-y-5 p-4" data-testid="fields-panel">
              {!kind && !wordImport && !hasText && <p className="rounded-lg border border-dashed px-3 py-2.5 text-xs text-muted-foreground" data-testid="fields-word-note">{t("fieldsWordNote")}</p>}
              <div className="space-y-1.5 rounded-lg bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground" data-testid="fields-legend">
                <p className="flex items-start gap-2"><span className={cn(CHIP_BASE, CHIP.asked, "flex-none")}>{t("legendSampleAsked")}</span><span className="pt-0.5">{t("legendAsked")}</span></p>
                <p className="flex items-start gap-2"><span className={cn(CHIP_BASE, CHIP.auto, "flex-none")}>{t("legendSampleAuto")}</span><span className="pt-0.5">{t("legendAuto")}</span></p>
              </div>
              {form && (form.mode === "edit" || form.blockKey === null) && questionForm}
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
                      <b><span className={cn(CHIP_BASE, CHIP.missing)}>{`{{${field}}}`}</span> {placeWords(clausePlaces(savedClauses, inClauses, field))}</b>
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
              {outline.auto.length === 0 && allOwn.length === 0 && <p className="text-sm text-muted-foreground">{t("noFields")}</p>}

              <div className="space-y-1" data-testid="asked-group">
                <p className="text-sm font-bold">{t("askedGroup", { count: allOwn.length })}</p>
                <p className="text-xs text-muted-foreground" data-testid="asked-note">
                  {t(allOwn.length === 0 ? "noQuestions" : kind === "ready" || kind === "mine" ? "askedNoteReady" : "askedNoteOwn")}
                </p>
                <div className="divide-y">
                  {outline.asked.map(({ question, inClauses, decides }) => {
                    const chooses = decides.filter((i) => variantClauses.has(i))
                    const shows = decides.filter((i) => !variantClauses.has(i))
                    const usually = question.type !== "boolean" && question.default !== undefined && String(question.default).trim() !== "" ? t("usually", { value: String(question.default) }) : null
                    const meta = [
                      typeWord(question.type),
                      question.type !== "boolean" && question.required ? t("requiredMark") : null,
                      usually,
                      inClauses.length > 0 ? placeWords(clausePlaces(savedClauses, inClauses, question.name)) : null,
                      chooses.length > 0 ? t("chooses", { list: placeWords(clausePlaces(savedClauses, chooses)) }) : null,
                      shows.length > 0 ? t("decides", { list: placeWords(clausePlaces(savedClauses, shows)) }) : null,
                    ].filter(Boolean)
                    return (
                      <div
                        key={question.name}
                        className={cn("-mx-2 flex items-start justify-between gap-3 rounded-lg px-2 py-2.5 transition-colors", lit === question.name && "bg-amber-50 dark:bg-amber-950/30")}
                        data-testid={`question-${question.name}`}
                        {...light(question.name)}
                      >
                        <div className="min-w-0">
                          <b className="text-sm">{question.label || question.name}</b>
                          <p className="text-xs text-muted-foreground">{meta.join(" · ")}</p>
                        </div>
                        <button
                          type="button"
                          className="flex-none pt-0.5 text-xs font-bold text-primary hover:underline"
                          onClick={() => {
                            const place = askedFrom.get(question.name)
                            if (place) pickPlace(place, "sheet")
                            else openEdit(question)
                          }}
                        >
                          {t("edit")}
                        </button>
                      </div>
                    )
                  })}
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => openNewQuestion(null, null)}>{t("newQuestion")}</Button>
              </div>

              {autoRows.length > 0 && (
                <div className="space-y-1" data-testid="auto-rows">
                  <p className="text-sm font-bold">{t("autoTitle")}</p>
                  <p className="text-xs text-muted-foreground">{t("autoNote")}</p>
                  <div className="divide-y">
                    {autoRows.map((row) => (
                      <div key={row.key} className="flex gap-2.5 py-2.5">
                        <Check className="mt-0.5 h-4 w-4 flex-none text-emerald-600 dark:text-emerald-400" />
                        <div className="min-w-0">
                          <b className="text-sm">{row.title}</b>
                          <p className="text-xs text-muted-foreground">{row.detail}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4 p-4" data-testid="preview-panel">
              <p className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 flex-none" aria-hidden />
                <span>{t("tryIntro")}</span>
              </p>
              {allOwn.length === 0 && <p className="text-sm text-muted-foreground">{t("noQuestions")}</p>}
              <div className="space-y-3">
                {allOwn.map((question) =>
                  question.type === "boolean" ? (
                    <label key={question.name} className="flex items-center gap-2 text-sm font-semibold" {...light(question.name)}>
                      <input type="checkbox" checked={(answers[question.name] ?? untouched(question)) === true} onChange={(e) => setAnswers({ ...answers, [question.name]: e.target.checked })} />
                      {question.label || question.name}
                    </label>
                  ) : (
                    <div key={question.name} className="space-y-1" {...light(question.name)}>
                      <Label htmlFor={`a-${question.name}`} className="flex flex-wrap items-center gap-1.5 text-xs">
                        {question.label || question.name}
                        {question.required && question.default === undefined && (
                          <span className="rounded bg-amber-100 px-1 py-px text-[11px] font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{t("requiredMark")}</span>
                        )}
                      </Label>
                      <Input
                        id={`a-${question.name}`}
                        type={question.type === "number" ? "number" : question.type === "date" ? "date" : "text"}
                        value={typeof answers[question.name] === "string" ? (answers[question.name] as string) : ""}
                        placeholder={question.placeholder ?? (question.default !== undefined ? String(question.default) : undefined)}
                        onChange={(e) => setAnswers({ ...answers, [question.name]: e.target.value })}
                        className="h-9"
                      />
                    </div>
                  ),
                )}
              </div>
              {allOwn.length > 0 &&
                (unanswered.length > 0 ? (
                  <p className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200" data-testid="try-state" data-ready="false" role="status">
                    <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
                    <span>{t("tryMissing", { label: unanswered[0].label || unanswered[0].name })}</span>
                  </p>
                ) : (
                  <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200" data-testid="try-state" data-ready="true" role="status">
                    <Check className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
                    <span>{t("tryReady")}</span>
                  </p>
                ))}
              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <span className={cn(CHIP_BASE, CHIP.auto, "flex-none")}>{t("legendSampleAuto")}</span>
                <span className="pt-0.5">{t("tryAutoNote")}</span>
              </p>
            </div>
          )}
        </section>
      </div>

      <LibraryDialog
        open={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onPick={(chosen) => {
          setClauses((prev) => [...prev.filter((c) => c.title.trim() || c.body.trim()), { id: newId(), title: chosen.title, body: chosen.body }])
          setLibraryOpen(false)
          toast.success(t("libraryAdded", { title: chosen.title }))
        }}
      />
      <ConfirmDialog
        open={wordReplace !== null}
        onOpenChange={(open) => !open && setWordReplace(null)}
        title={t("wordReplaceTitle")}
        description={t(kind === "ready" ? "wordReplaceBodyReady" : templateId ? "wordReplaceBodyKept" : "wordReplaceBody", { file: wordReplace?.name ?? "" })}
        confirmLabel={t("wordReplaceConfirm")}
        onConfirm={async () => {
          const file = wordReplace
          setWordReplace(null)
          if (file) await importWord(file)
        }}
      />
      <ConfirmDialog
        open={replaceInto !== null}
        onOpenChange={(open) => !open && setReplaceInto(null)}
        title={t(replaceInto?.kind === "ready" ? "nameTakenReadyAskTitle" : "nameTakenOwnAskTitle", { name: replaceInto?.name ?? "" })}
        description={t(replaceInto?.kind === "ready" ? "nameTakenReadyAskBody" : "nameTakenOwnAskBody")}
        confirmLabel={t(replaceInto?.kind === "ready" ? "nameTakenReplaceReady" : "nameTakenReplace")}
        // not a deletion: the text it replaces is kept, and the same page brings it back
        confirmVariant="default"
        onConfirm={async () => {
          const into = replaceInto
          setReplaceInto(null)
          if (into) await save(into)
        }}
      />
      <ConfirmDialog
        open={previousAsk}
        onOpenChange={(open) => !open && setPreviousAsk(false)}
        title={t("previousAskTitle")}
        description={`${t("previousAskBody", { name: previous?.name ?? name, clauses: previous?.clauses ?? 0 })}${unsaved ? ` ${t("previousAskUnsaved")}` : ""}`}
        confirmLabel={t("previousRestore")}
        // not a deletion: the present text is kept, and the same button brings it back
        confirmVariant="default"
        onConfirm={restorePrevious}
      />
      <LeaveGuardDialog guard={leaveGuard} title={t("leaveTitle")} description={t("leaveBody")} confirmLabel={t("leaveConfirm")} />
      {chipTip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[2000] max-w-[260px] -translate-x-1/2 rounded-lg bg-zinc-900 px-3 py-2 text-left text-[12px] leading-snug text-white shadow-xl dark:bg-zinc-100 dark:text-zinc-900"
          style={{ left: chipTip.x, top: chipTip.y }}
          data-testid="chip-hint"
        >
          {chipTip.text}
        </div>
      )}
      <Sheet open={ourOpen} onOpenChange={setOurOpen}>
        <SheetContent side="right" closeLabel={tc("close")} className="flex w-full flex-col overflow-y-auto sm:max-w-lg" data-testid="template-our-sheet">
          <SheetHeader className="pr-10">
            <SheetTitle>{tro("title")}</SheetTitle>
            <p className="text-sm text-muted-foreground">{tro("sheetSubtitle")}</p>
          </SheetHeader>
          {ourOpen && (
            <OurRequisitesForm
              mode="sheet"
              onClose={() => setOurOpen(false)}
              onSaved={() => {
                setOurOpen(false)
                // the next file is read against them; this one keeps the side picked by hand
                setWordImport((prev) => (prev ? { ...prev, requisites: { ...prev.requisites, filled: true } } : prev))
                toast.success(t("ourSaved"))
              }}
            />
          )}
        </SheetContent>
      </Sheet>
      {helpSlug && <HelpDrawer slug={helpSlug} open onOpenChange={(open) => !open && setHelpSlug(null)} />}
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
