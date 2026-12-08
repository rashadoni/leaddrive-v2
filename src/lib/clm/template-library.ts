/**
 * The contract template library as one list (owner 2026-12-05, mock «Договоры: четыре экрана», «Давай»).
 *
 * Until now the page had two lists — the organization's templates and «Готовые шаблоны» under them — and a
 * ready-made template could not be changed: «Добавить в мои» made a copy, and the ready-made one stayed beside it,
 * here and in «Новый договор». The owner: «нет изменения готовых шаблонов, нужно создавать новую версию, а старую
 * удалять невозможно».
 *
 * One list, three kinds of row:
 *   - `ready` — a ready-made template (src/lib/clm/starter-templates.ts) the organization has not touched;
 *   - `mine`  — «Ваш текст»: the organization's own wording of a ready-made template (`ContractTemplate.starterKey`).
 *               It stands where the ready-made one stood; deleting it brings the ready-made text back;
 *   - `own`   — «Свой»: a template the organization wrote or loaded from Word.
 *
 * Any row can be hidden from «Новый договор»: a ready-made one by the organization's settings
 * (`settings.contracts.hiddenStarters`), a row of the organization's own by `isActive = false`. What a manager is
 * offered is exactly the rows this module calls shown — the page's «Так менеджер видит» strip and the wizard read
 * the same rule (`starterOffered`).
 *
 * Pure: the reading of the database is src/lib/clm/template-library-store.ts.
 */
import type { PreviousSummary } from "@/lib/clm/template-previous"

export type LibraryKind = "ready" | "mine" | "own"

/** A ready-made template as the page gets it: its card in the reader's language and what the organization did to it. */
export interface LibraryStarter {
  key: string
  /** The card's title and one-line description in the reader's language. */
  name: string
  description: string
  /** The same two in the language of the text — what a copy of the ready-made template is named. */
  textName: string
  textDescription: string
  defaultContractType: string
  clauseCount: number
  /** Hidden by the organization's settings. Means nothing once the organization has its own wording. */
  hidden: boolean
}

/** A row of `contract_templates`, as the list needs it. */
export interface LibraryTemplate {
  id: string
  name: string
  description: string | null
  version: number
  clauseCount: number
  defaultContractType: string
  isActive: boolean
  starterKey: string | null
  /** A Word file replaced this template's text, and the text it replaced is kept (template-previous.ts). */
  previous?: PreviousSummary | null
}

export interface LibraryRow {
  /** `starter:<key>` for an untouched ready-made template, the template's id otherwise. */
  rowId: string
  kind: LibraryKind
  starterKey: string | null
  templateId: string | null
  name: string
  /** The name the text goes by in «Новый договор» of an Azerbaijani reader: the row's own, or the ready-made text's. */
  storedName: string
  description: string
  defaultContractType: string
  clauseCount: number
  /** The organization's own rows carry the version they are at. */
  version: number | null
  hidden: boolean
  /** The organization's own rows: the text kept from before a Word file replaced it — «Əvvəlki mətni qaytar». */
  previous?: PreviousSummary | null
}

function settingsSection(settings: unknown): Record<string, unknown> {
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) return {}
  const contracts = (settings as Record<string, unknown>).contracts
  return contracts && typeof contracts === "object" && !Array.isArray(contracts) ? (contracts as Record<string, unknown>) : {}
}

/** The ready-made templates an organization with these settings hid from «Новый договор». */
export function hiddenStartersOf(settings: unknown): string[] {
  const value = settingsSection(settings).hiddenStarters
  return Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 40))] : []
}

/** The organization's settings with one ready-made template hidden or shown again, everything else untouched. */
export function withStarterHidden(settings: unknown, key: string, hidden: boolean): Record<string, unknown> {
  const base = settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  const rest = hiddenStartersOf(settings).filter((item) => item !== key)
  return { ...base, contracts: { ...settingsSection(settings), hiddenStarters: hidden ? [...rest, key] : rest } }
}

/**
 * Is a ready-made template offered in «Новый договор»? Not when the organization hid it, and not when the
 * organization has its own wording of it — then that row is offered instead (or nothing, if that row is hidden).
 */
export function starterOffered(key: string, state: { hidden: ReadonlySet<string>; replaced: ReadonlySet<string> }): boolean {
  return !state.hidden.has(key) && !state.replaced.has(key)
}

/**
 * The library's rows, in the order the page draws them: every ready-made template in its usual place — as it is, or
 * as the organization's own wording of it — then the organization's own templates, as they came. A row whose
 * ready-made template no longer exists in the code is the organization's own.
 */
export function libraryRows(starters: readonly LibraryStarter[], templates: readonly LibraryTemplate[]): LibraryRow[] {
  const known = new Set(starters.map((starter) => starter.key))
  const wording = new Map<string, LibraryTemplate>()
  for (const template of templates) {
    if (template.starterKey && known.has(template.starterKey) && !wording.has(template.starterKey)) wording.set(template.starterKey, template)
  }
  const taken = new Set([...wording.values()].map((template) => template.id))
  const rows: LibraryRow[] = []
  for (const starter of starters) {
    const mine = wording.get(starter.key)
    if (!mine) {
      rows.push({
        rowId: `starter:${starter.key}`,
        kind: "ready",
        starterKey: starter.key,
        templateId: null,
        name: starter.name,
        storedName: starter.textName,
        description: starter.description,
        defaultContractType: starter.defaultContractType,
        clauseCount: starter.clauseCount,
        version: null,
        hidden: starter.hidden,
      })
      continue
    }
    rows.push({
      rowId: mine.id,
      kind: "mine",
      starterKey: starter.key,
      templateId: mine.id,
      // Left as the ready-made template named it, the row keeps reading in the person's language.
      name: mine.name === starter.textName ? starter.name : mine.name,
      storedName: mine.name,
      description: !mine.description || mine.description === starter.textDescription ? starter.description : mine.description,
      defaultContractType: mine.defaultContractType,
      clauseCount: mine.clauseCount,
      version: mine.version,
      hidden: !mine.isActive,
      previous: mine.previous ?? null,
    })
  }
  for (const template of templates) {
    if (taken.has(template.id)) continue
    rows.push({
      rowId: template.id,
      kind: "own",
      starterKey: null,
      templateId: template.id,
      name: template.name,
      storedName: template.name,
      description: template.description ?? "",
      defaultContractType: template.defaultContractType,
      clauseCount: template.clauseCount,
      version: template.version,
      hidden: !template.isActive,
      previous: template.previous ?? null,
    })
  }
  return rows
}

/** The first of `base`, `base-2`, `base-3`… no template of the organization has. */
export function freeTemplateSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const slug = `${base}-${n}`
    if (!taken.has(slug)) return slug
  }
}
