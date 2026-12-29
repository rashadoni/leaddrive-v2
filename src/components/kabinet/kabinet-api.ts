/**
 * The kabinet page's one way to its server (src/app/api/v1/public/kabinet/*). The session is an httpOnly cookie the
 * page never sees; a refusal comes back as its code, and the page says it in words (`kabinet.errors.<code>`).
 */
import type { KabinetPanel, KabinetDay } from "@/lib/mtm/kabinet/panel"
import type { KabinetDocument } from "@/lib/mtm/kabinet/documents"
import type { AttendanceRequestDto } from "@/lib/mtm/attendance-request-contract"
import type { OwnLeave } from "@/lib/mtm/leave-contract"
import type { EmployeeDossierView } from "@/lib/mtm/employee-dossier"
import type { KabinetColleague, KabinetMonth, KabinetMonthDay, KabinetTeamLeave } from "@/lib/mtm/kabinet/team"
import type { KabinetApproval, KabinetTeamPerson, KabinetTeamToday } from "@/lib/mtm/kabinet/lead"

export type { KabinetPanel, KabinetDay, KabinetDocument, AttendanceRequestDto, OwnLeave, EmployeeDossierView }
export type { KabinetColleague, KabinetMonth, KabinetMonthDay, KabinetTeamLeave, KabinetApproval, KabinetTeamPerson, KabinetTeamToday }

export const KABINET_API = "/api/v1/public/kabinet"

export class KabinetError extends Error {
  /** `problem` — an answer refused at its field: «numbers.fin:FIN_INVALID». */
  constructor(public readonly code: string, public readonly status: number, public readonly retryAfter: number | null = null, public readonly problem: string | null = null) { super(code) }
}

export async function kabinetCall<T>(path: string, init: { method?: string; body?: unknown; /** A photograph goes as a form. */ form?: FormData } = {}): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${KABINET_API}${path}`, {
      method: init.method ?? "GET",
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      credentials: "same-origin",
      cache: "no-store",
    })
  } catch {
    throw new KabinetError("KABINET_UNAVAILABLE", 0)
  }
  const json = (await response.json().catch(() => null)) as { success?: boolean; code?: string; problem?: string; data?: T } | null
  if (!response.ok || json?.success === false) {
    const retry = Number(response.headers.get("retry-after"))
    throw new KabinetError(json?.code ?? (response.status === 401 ? "KABINET_SIGNED_OUT" : "generic"), response.status, Number.isFinite(retry) && retry > 0 ? retry : null, json?.problem ?? null)
  }
  return json?.data as T
}

/** Words a refusal is said with: its own where the page knows it, the general one otherwise. */
export function refusalKey(error: unknown): string {
  return error instanceof KabinetError ? error.code : "generic"
}

/** Recent sections and the company code are kept in this browser; nothing personal is. */
export const COMPANY_KEY = "ld-kabinet-company"
export const RECENT_KEY = "ld-kabinet-recent"

export function readStored(key: string): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}
export function store(key: string, value: string) {
  try { window.localStorage.setItem(key, value) } catch { /* private mode: nothing kept */ }
}

/** Azerbaijani letters typed or not — «mezuniyyet» finds «Məzuniyyət». */
export function foldText(value: string): string {
  return value.toLocaleLowerCase("az")
    .replace(/ə/g, "e").replace(/ı/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
}

export function hoursText(seconds: number): string {
  const minutes = Math.max(0, Math.round(seconds / 60))
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`
}

/** The company's own name of a day kind, in the page's language. */
export function namesIn(names: { az: string; ru: string; en: string } | null | undefined, locale: string): string | null {
  return names ? names[locale === "ru" || locale === "en" ? locale : "az"] : null
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toLocaleUpperCase("az")).join("")
}
