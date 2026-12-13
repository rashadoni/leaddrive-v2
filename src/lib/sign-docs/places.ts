/**
 * Where people sign on a PDF, and the draft of who they are — «İmzalar»
 * (docs/module-plans/sign-approvals.md, owner 2026-12-13).
 *
 * A place is measured in fractions of the page as a reader shows it, from its
 * top left corner: the screen that puts a place, the signing page that draws
 * it and the stamp that fills it (src/lib/sign-docs/stamp.ts) read one
 * geometry, whatever the size, the crop or the rotation of the page.
 *
 * Pure — the screen and the server read the same rules.
 */

export const PLACE_KINDS = ["signature", "date", "text"] as const
export type PlaceKind = (typeof PLACE_KINDS)[number]

export interface SignPlace {
  id: string
  /** 1-based number of the signer in the document's order. */
  signer: number
  kind: PlaceKind
  /** 1-based page. */
  page: number
  x: number
  y: number
  w: number
  h: number
  /** What to write into a text place, as the sender named it. */
  label?: string
}

export interface PageSize {
  width: number
  height: number
}

/** A place as it is put by one press, in points of the page. */
export const PLACE_SIZE: Record<PlaceKind, { w: number; h: number }> = {
  signature: { w: 170, h: 52 },
  date: { w: 78, h: 18 },
  text: { w: 170, h: 18 },
}

export const MAX_PLACES = 200
export const MAX_SIGNERS = 10
export const MAX_COPIES = 10
/** «Hərəyə öz nüsxəsi»: how many people one sending reaches. */
export const MAX_EACH = 100
export const PLACE_LABEL_MAX = 60
export const PLACE_VALUE_MAX = 120
export const LINK_DAYS = [3, 7, 14, 30, 60] as const
export const DEFAULT_LINK_DAYS = 14

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const round = (v: number) => Math.round(v * 1e5) / 1e5

/** Keeps a place on its page: a drag past the edge stops at it. */
export function clampPlace<T extends Pick<SignPlace, "x" | "y" | "w" | "h">>(place: T): T {
  const w = Math.min(1, Math.max(0.01, place.w))
  const h = Math.min(1, Math.max(0.005, place.h))
  return { ...place, w: round(w), h: round(h), x: round(Math.min(1 - w, Math.max(0, place.x))), y: round(Math.min(1 - h, Math.max(0, place.y))) }
}

/** A new place with its middle where the person pressed. */
export function placeAt(kind: PlaceKind, page: PageSize, at: { x: number; y: number }): Pick<SignPlace, "x" | "y" | "w" | "h"> {
  const w = Math.min(0.9, PLACE_SIZE[kind].w / page.width)
  const h = Math.min(0.5, PLACE_SIZE[kind].h / page.height)
  return clampPlace({ x: at.x - w / 2, y: at.y - h / 2, w, h })
}

/** Places as stored or sent: whatever does not read as one on an existing page is refused, not repaired. */
export function readPlaces(value: unknown, pageCount: number, signerCount: number): SignPlace[] | null {
  if (!Array.isArray(value) || value.length > MAX_PLACES) return null
  const seen = new Set<string>()
  const places: SignPlace[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null
    const r = raw as Record<string, unknown>
    const id = typeof r.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(r.id) ? r.id : null
    const signer = num(r.signer)
    const page = num(r.page)
    const x = num(r.x)
    const y = num(r.y)
    const w = num(r.w)
    const h = num(r.h)
    if (!id || seen.has(id)) return null
    if (!PLACE_KINDS.includes(r.kind as PlaceKind)) return null
    if (signer === null || !Number.isInteger(signer) || signer < 1 || signer > signerCount) return null
    if (page === null || !Number.isInteger(page) || page < 1 || page > pageCount) return null
    if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return null
    if (x < 0 || y < 0 || x + w > 1.0001 || y + h > 1.0001) return null
    const label = typeof r.label === "string" ? r.label.trim().slice(0, PLACE_LABEL_MAX) : ""
    seen.add(id)
    places.push({ id, signer, kind: r.kind as PlaceKind, page, x, y, w, h, ...(label ? { label } : {}) })
  }
  return places
}

export interface DraftSigner {
  fullName: string
  phone: string
  email: string
  /** A colleague: they may also sign from the CRM. */
  userId: string | null
}
export interface DraftCopy {
  fullName: string
  phone: string
  email: string
}
export interface SignDraft {
  signers: DraftSigner[]
  copies: DraftCopy[]
  expiresInDays: number
  message: string
  /** Everybody gets a copy of their own instead of signing one document together; the places are the first signer's. */
  each: boolean
}

/** Whose places there are on the page: in a sending to many everyone signs at the same ones. */
export const placedSigners = (draft: Pick<SignDraft, "each" | "signers">) => (draft.each ? 1 : draft.signers.length)

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "")

/** The draft as the screen keeps it: half-filled rows stay, the send is what refuses them. */
export function readDraft(value: unknown): SignDraft {
  const r = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const person = (raw: unknown) => {
    const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
    return { fullName: text(p.fullName, 200), phone: text(p.phone, 40), email: text(p.email, 254), userId: typeof p.userId === "string" && p.userId ? p.userId.slice(0, 64) : null }
  }
  const days = num(r.expiresInDays)
  return {
    signers: (Array.isArray(r.signers) ? r.signers.slice(0, r.each === true ? MAX_EACH : MAX_SIGNERS) : []).map(person),
    copies: (Array.isArray(r.copies) ? r.copies.slice(0, MAX_COPIES) : []).map((raw) => {
      const { fullName, phone, email } = person(raw)
      return { fullName, phone, email }
    }),
    expiresInDays: days !== null && Number.isInteger(days) && days >= 1 && days <= 365 ? days : DEFAULT_LINK_DAYS,
    message: text(r.message, 1000),
    each: r.each === true,
  }
}

/** What is missing before a document can go, and whose it is (0-based signer). */
export type SendProblem =
  | { code: "NO_SIGNERS" }
  | { code: "SIGNER_NAME"; signer: number }
  | { code: "NO_PLACE"; signer: number }

/** Contacts are read by the server's own rule (src/lib/esign/signer-contact.ts); the rest is here. */
export function sendProblems(draft: SignDraft, places: readonly SignPlace[]): SendProblem[] {
  if (draft.signers.length === 0) return [{ code: "NO_SIGNERS" }]
  const problems: SendProblem[] = []
  draft.signers.forEach((signer, index) => {
    if (!signer.fullName.trim()) problems.push({ code: "SIGNER_NAME", signer: index })
    if (draft.each && index > 0) return
    if (!places.some((place) => place.signer === index + 1 && place.kind === "signature")) problems.push({ code: "NO_PLACE", signer: index })
  })
  return problems
}

/** What a signer must have typed: every text place of theirs. Null — nothing is missing. */
export function readPlaceValues(value: unknown, places: readonly SignPlace[], signer: number): { ok: true; values: Record<string, string> } | { ok: false; missing: string[] } {
  const given = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const values: Record<string, string> = {}
  const missing: string[] = []
  for (const place of places) {
    if (place.signer !== signer || place.kind !== "text") continue
    const written = text(given[place.id], PLACE_VALUE_MAX).replace(/\s+/g, " ").trim()
    if (written) values[place.id] = written
    else missing.push(place.id)
  }
  return missing.length > 0 ? { ok: false, missing } : { ok: true, values }
}

/**
 * Removing a signer takes their places with them and moves the later ones up,
 * so the numbers keep meaning the order.
 */
export function withoutSigner(places: readonly SignPlace[], signer: number): SignPlace[] {
  return places.filter((p) => p.signer !== signer).map((p) => (p.signer > signer ? { ...p, signer: p.signer - 1 } : p))
}

/** Two signers changing places in the order take their places on the page with them. */
export function swapSigners(places: readonly SignPlace[], a: number, b: number): SignPlace[] {
  return places.map((p) => (p.signer === a ? { ...p, signer: b } : p.signer === b ? { ...p, signer: a } : p))
}

/** A signer of a template: a colleague stays, the other side is asked for every time. */
export function templateDraft(draft: SignDraft): SignDraft {
  return { ...draft, copies: [], signers: draft.signers.map((signer) => (signer.userId ? signer : { fullName: "", phone: "", email: "", userId: null })) }
}

/**
 * People pasted from a sheet or a message, one a line: «Aynur Məmmədova; 050 123 45 67; aynur@firma.az», in any
 * order, the columns apart by a tab, «;» or «,». A line with no name in it is not a person.
 */
export function readPeopleList(pasted: string): Array<Pick<DraftSigner, "fullName" | "phone" | "email">> {
  const people: Array<Pick<DraftSigner, "fullName" | "phone" | "email">> = []
  for (const line of pasted.split(/\r?\n/)) {
    let email = ""
    let phone = ""
    const rest = line
      .replace(/[^\s;,<>()]+@[^\s;,<>()]+\.[^\s;,<>()]+/, (found) => { email = found; return ";" })
      .replace(/\+?\d[\d\s()-]{6,}\d/, (found) => { phone = found.trim(); return ";" })
    const fullName = rest.split(/[\t;,<>()]+/).map((part) => part.trim()).filter((part) => /\p{L}/u.test(part)).join(" ").replace(/^\d+[.)]?\s*/, "").slice(0, 200)
    if (fullName) people.push({ fullName, phone, email })
  }
  return people
}
