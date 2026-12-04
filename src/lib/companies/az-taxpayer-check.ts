/**
 * The counterparty check (owner 2026-12-04, mock «Проверка, реквизиты, документы» — «Давай»): one press of
 * «Заполнить и проверить» asks the State Tax Service's public registry four things about a VÖEN — the company's card
 * (name, address, director, active, VAT), whether it is on the list of risky taxpayers, what changed in it over the
 * last twelve months, and its overdue tax debt — and the CRM says whether there is anything to look at before signing.
 *
 * It warns; it never forbids: a contract with a risky taxpayer or a company with a debt is the person's decision.
 * Nothing is asked on a schedule or in bulk — the registry is public and is not loaded with lists.
 *
 * The registry answers only Azerbaijani addresses, so every request goes through the Fanum station in Baku
 * (`scripts/pbx/az-taxpayer-registry/location.conf`), as the card lookup does. A part the station does not relay yet,
 * or the registry does not answer, is «не удалось узнать» — the other parts still count.
 *
 * Pure readers and rules, plus `checkTaxpayer`, which asks; the screen and the server read the same rules.
 */
import { lookupTaxpayer, RegistryUnavailableError, type TaxpayerCard } from "@/lib/companies/az-taxpayer-registry"
import { secureFanumPbxControlFetch } from "@/lib/voip/fanum-pbx-control-transport"

const DEFAULT_RELAY = "https://127.0.0.1:18088"
const TIMEOUT_MS = 20_000
const TIME_ZONE = "Asia/Baku"

/** The fields of the registry's history a person reads as «what changed». */
export const HISTORY_FIELDS = ["name", "address", "director", "capital", "form"] as const
export type HistoryField = (typeof HISTORY_FIELDS)[number]

export interface TaxpayerFacts {
  voen: string
  card: TaxpayerCard
  /** null — the registry did not answer this part. */
  risky: { listed: boolean; since: string | null } | null
  /** What changed in the last twelve months, newest first; [] — nothing; null — not learned. */
  changes: Array<{ field: HistoryField; date: string }> | null
  /** The overdue tax debt in AZN as of `asOf` (the registry gives the day before); null — not learned. */
  debt: { amount: number; asOf: string } | null
}

/** `2026-12-04` for a moment, on the Baku calendar. */
export function bakuDay(at: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
}

function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

function shiftMonths(day: string, months: number): string {
  const [y, m, d] = day.split("-").map(Number)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10)
}

/** A day as the registry writes it — `2026-07-24`, `2026-07-24T00:00:00`, or `24.07.2026` — as `2026-07-24`. */
export function registryDay(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const iso = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const dotted = raw.trim().match(/^(\d{2})\.(\d{2})\.(\d{4})/)
  return dotted ? `${dotted[3]}-${dotted[2]}-${dotted[1]}` : null
}

/** The risk list's answer: `{"risky": false, "riskyPayerInfoList": [...]}`. Null when it is not that shape. */
export function readRisk(body: unknown): TaxpayerFacts["risky"] {
  const risky = (body as { risky?: unknown } | null)?.risky
  if (typeof risky !== "boolean") return null
  if (!risky) return { listed: false, since: null }
  // The decision that put it on the list and has not been taken back; the latest of them.
  const list = (body as { riskyPayerInfoList?: unknown }).riskyPayerInfoList
  const open = (Array.isArray(list) ? list : [])
    .filter((row) => row && typeof row === "object" && !registryDay((row as Record<string, unknown>).removeRiskDecisionDate))
    .map((row) => registryDay((row as Record<string, unknown>).addRiskDecisionDate))
    .filter((day): day is string => Boolean(day))
    .sort()
  return { listed: true, since: open.at(-1) ?? null }
}

/** The debt's answer: `{"name": …, "debt": 0}`. The registry gives the debt as of the day before the question. */
export function readDebt(body: unknown, at: Date): TaxpayerFacts["debt"] {
  const raw = (body as { debt?: unknown } | null)?.debt
  const amount = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw.replace(",", ".")) : Number.NaN
  if (!Number.isFinite(amount) || amount < 0) return null
  return { amount: Math.round(amount * 100) / 100, asOf: shiftDay(bakuDay(at), -1) }
}

const HISTORY_KEYS: Record<HistoryField, string> = {
  name: "fullName",
  address: "fullAddress",
  director: "chiefName",
  capital: "charterCapital",
  form: "legalForm",
}

/** «HEYDƏR ƏLİYEV PROSPEKTİ, ev 121» and «Heydər Əliyev prospekti ev.121» are one address: letters and digits only. */
function sameValue(value: string): string {
  return value.toLocaleUpperCase("az").replace(/[^\p{L}\p{N}]/gu, "")
}

/**
 * What changed in the last twelve months, from the registry's history.
 *
 * The registry writes a change as rows of one day: «dəyişmədən öncə» (before), «dəyişmədən sonra» (after),
 * «əlavə olunma» (added), each with the company's name and the field it is about; «fakt» is today's state. It also
 * writes re-registrations that change nothing — the same director before and after (seen live 2026-12-04 on two
 * large companies) — so a field counts as changed only when its value after differs from its value before, letters
 * and digits compared. A field written for the first time is not a change.
 */
export function readHistory(body: unknown, at: Date): TaxpayerFacts["changes"] {
  const rows = (body as { taxpayerHistory?: unknown } | null)?.taxpayerHistory
  if (!Array.isArray(rows)) return null
  const today = bakuDay(at)
  const from = shiftMonths(today, -12)
  type Row = { day: string; op: "before" | "after" | "fact"; values: Partial<Record<HistoryField, string>> }
  const read: Row[] = []
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue
    const record = raw as Record<string, unknown>
    const day = registryDay(record.operationDate)
    const name = typeof record.operationName === "string" ? record.operationName.toLocaleLowerCase("az") : ""
    if (!day) continue
    const op = name.includes("öncə") ? "before" : name.includes("sonra") || name.includes("əlavə") ? "after" : name.includes("fakt") ? "fact" : null
    if (!op) continue
    const values: Row["values"] = {}
    for (const field of HISTORY_FIELDS) {
      const value = record[HISTORY_KEYS[field]]
      if (typeof value === "string" && sameValue(value)) values[field] = sameValue(value)
    }
    read.push({ day, op, values })
  }
  const days = [...new Set(read.filter((row) => row.op === "after" && row.day >= from && row.day <= today).map((row) => row.day))].sort().reverse()
  const changes: Array<{ field: HistoryField; date: string }> = []
  for (const day of days) {
    for (const field of HISTORY_FIELDS) {
      const after = read.filter((row) => row.day === day && row.op === "after" && row.values[field]).map((row) => row.values[field] as string)
      if (after.length === 0) continue
      let before = read.filter((row) => row.day === day && row.op === "before" && row.values[field]).map((row) => row.values[field] as string)
      if (before.length === 0) {
        // No «before» that day: the value the registry held last, on an earlier day.
        const earlier = read.filter((row) => row.day < day && row.values[field]).sort((a, b) => (a.day < b.day ? 1 : -1))
        before = earlier.length > 0 ? [earlier[0].values[field] as string] : []
      }
      if (before.length === 0) continue
      if (after.some((value) => !before.includes(value))) changes.push({ field, date: day })
    }
  }
  return changes
}

/** The station's answer to one part, as JSON; null when it is not the registry's answer. */
async function relayJson(path: string, fetchImpl: typeof fetch): Promise<unknown> {
  const relay = (process.env.AZ_TAXPAYER_REGISTRY_RELAY || DEFAULT_RELAY).replace(/\/+$/, "")
  const response = await fetchImpl(`${relay}${path}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  })
  if (!response.ok) throw new RegistryUnavailableError(`Registry relay answered HTTP ${response.status} for ${path.split("/")[3]}`)
  const body = await response.json().catch(() => null)
  if (!body) throw new RegistryUnavailableError("Registry answered something that is not JSON")
  return body
}

/**
 * Ask the registry about a VÖEN: the card and the three checks at once. Null when the registry has no such
 * taxpayer. Throws RegistryUnavailableError when the card itself cannot be had; a check that cannot be had is null.
 */
export async function checkTaxpayer(
  voen: string,
  options: { at?: Date; fetchImpl?: typeof fetch } = {},
): Promise<TaxpayerFacts | null> {
  const at = options.at ?? new Date()
  const fetchImpl = options.fetchImpl ?? (secureFanumPbxControlFetch as typeof fetch)
  const [card, risk, history, debt] = await Promise.allSettled([
    lookupTaxpayer(voen, fetchImpl),
    relayJson(`/registry/az/payer-risk/${voen}`, fetchImpl),
    relayJson(`/registry/az/taxpayer-history/${voen}`, fetchImpl),
    relayJson(`/registry/az/debt-overdue/${voen}`, fetchImpl),
  ])
  if (card.status === "rejected") throw card.reason instanceof RegistryUnavailableError ? card.reason : new RegistryUnavailableError(String(card.reason))
  if (!card.value) return null
  for (const [part, result] of [["risk", risk], ["history", history], ["debt", debt]] as const) {
    if (result.status === "rejected") console.warn(`[az-taxpayer-check] ${part} not learned`, result.reason instanceof Error ? result.reason.message : result.reason)
  }
  return {
    voen,
    card: card.value,
    risky: risk.status === "fulfilled" ? readRisk(risk.value) : null,
    changes: history.status === "fulfilled" ? readHistory(history.value, at) : null,
    debt: debt.status === "fulfilled" ? readDebt(debt.value, at) : null,
  }
}
