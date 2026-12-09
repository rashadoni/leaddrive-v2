/**
 * One name, one template (owner 2026-12-08, on «Yeni müqavilə» of his organization showing three «Xidmət müqaviləsi»:
 * «это же путает… завтра представь 50 дублей»).
 *
 * The three were the organization's own wording of the ready-made service agreement (his Word contract, put in its
 * place that day) and two older copies of the ready-made text, «Xidmət müqaviləsi» and «Xidmət müqaviləsi (2)». A
 * manager choosing a template in «Новый договор» sees names only: he picked a copy instead of the wording, and the
 * wizard asked for things his own contract does not say.
 *
 * So a template's name is free only when no other template of the organization bears it — hidden ones included, so
 * that showing one again cannot double a name — and no ready-made template is offered under it: a text of one's own
 * for a ready-made one takes its place («Сохранить как мой вариант», «Заменить своим файлом Word»), it never stands
 * beside it. Names are compared by their letters and digits, without case and Azerbaijani letters, and a copy's
 * number in brackets is no difference: «Xidmət müqaviləsi», «XIDMET MUQAVILESI», «“Xidmət müqaviləsi”» and
 * «Xidmət müqaviləsi (2)» are one name; «Xidmət müqaviləsi — IT» is another.
 *
 * Pure: the routes (POST /api/v1/contract-templates, PUT …/[id]) refuse such a name with 409 `TEMPLATE_NAME_TAKEN`
 * and the template that bears it; the template page says so as the name is typed and offers to put the text in that
 * template's place; the library marks the names doubled before this rule.
 */

const FOLD: Record<string, string> = { ə: "e", ı: "i", ё: "е" }

/** A name's letters and digits, folded: what two names are compared by. */
export function templateNameKey(name: string): string {
  return name
    .replace(/\s*\(\s*\d{1,3}\s*\)\s*$/u, "")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[əıё]/g, (ch) => FOLD[ch] ?? ch)
    .replace(/[^\p{L}\p{N}]+/gu, "")
}

/** A template of the organization, as far as its name goes. */
export interface NamedTemplate {
  id: string
  name: string
  isActive?: boolean
  starterKey?: string | null
}

/** A ready-made template and every name it goes by: its titles in each language, the name of its text. */
export interface NamedStarter {
  key: string
  names: readonly string[]
}

export type NameClash =
  | { kind: "own"; id: string; name: string; hidden: boolean; starterKey: string | null }
  | { kind: "ready"; key: string; name: string }

/**
 * The template that already bears `name`, or null when the name is free.
 *
 * `self` — the template being saved, which may keep its name. `starterKey` — the ready-made template the one being
 * saved is the organization's wording of: it takes that template's place, so that template's names are its own.
 * A ready-made template the organization has its own wording of is offered under that wording, which is in `own`.
 */
export function templateNameClash(
  name: string,
  own: readonly NamedTemplate[],
  starters: readonly NamedStarter[],
  opts: { self?: string | null; starterKey?: string | null } = {},
): NameClash | null {
  const key = templateNameKey(name)
  if (!key) return null
  for (const row of own) {
    if (row.id === opts.self) continue
    if (templateNameKey(row.name) === key) {
      return { kind: "own", id: row.id, name: row.name, hidden: row.isActive === false, starterKey: row.starterKey ?? null }
    }
  }
  const worded = new Set(own.filter((row) => row.id !== opts.self).map((row) => row.starterKey).filter((item): item is string => Boolean(item)))
  for (const item of starters) {
    if (item.key === opts.starterKey || worded.has(item.key)) continue
    const hit = item.names.find((candidate) => templateNameKey(candidate) === key)
    if (hit) return { kind: "ready", key: item.key, name: hit }
  }
  return null
}

/**
 * The names the library offers more than once — doubles made before this rule. A row is known by the name it shows
 * and by the name its text is stored under (they differ when a ready-made template reads in the person's language);
 * rows that share either are one double. Answers each double by its first row's name, with the rows, in the order
 * the rows came.
 */
export function doubledNames(rows: readonly { rowId: string; name: string; storedName?: string | null }[]): { name: string; rowIds: string[] }[] {
  // Rows sharing a name are joined; a row known by two names joins both of its groups.
  const parent = rows.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const byKey = new Map<string, number>()
  rows.forEach((row, i) => {
    for (const key of [templateNameKey(row.name), row.storedName ? templateNameKey(row.storedName) : ""]) {
      if (!key) continue
      const first = byKey.get(key)
      if (first === undefined) byKey.set(key, i)
      else parent[root(i)] = root(first)
    }
  })
  const groups = new Map<number, number[]>()
  rows.forEach((_, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]))
  return [...groups.values()]
    .filter((members) => members.length > 1)
    .sort((a, b) => a[0] - b[0])
    .map((members) => ({ name: rows[members[0]].name, rowIds: members.map((i) => rows[i].rowId) }))
}
