import type { Marks, Shelf, VersionShelf } from "@/lib/mtm/planogram/shelf"

/** What the planogram screens read, and how they speak to the server. */

export type PackProduct = {
  id: string
  name: string
  category: string | null
  brand: string | null
  isKey: boolean
  barcode: string | null
  widthMm: number
  heightMm: number
  depthMm: number | null
  imageId: string | null
  isSample: boolean
  archivedAt: string | null
}

export type Planogram = {
  id: string
  name: string
  widthMm: number
  depthMm: number | null
  /** Department or brand, as the agent picks the shelf in a store. */
  section: string | null
  shelves: Shelf[]
  revision: number
  /** Number of the published version; 0 — nobody has seen it yet. */
  number: number
  publishedAt: string | null
  isSample: boolean
  changed: boolean
  mayEdit: boolean
  stores: number
  percent?: number | null
}

export type WaitingPhoto = {
  planogramId: string
  planogramName: string
  customerId: string
  customerName: string
  agentName: string
  photoId: string
  photoUrl: string
  photoAt: string
  /** The agent's own answer from the shelf; null — he did not check it himself. */
  agentPercent?: number | null
}

export type CheckItem = WaitingPhoto & {
  visitId: string
  version: { id: string; number: number; name: string; widthMm: number; shelves: VersionShelf[] }
  /** Set on a photo he took from «Planoqram»: the shelf as he found it, or after he set it right. */
  photos: { id: string; url: string; createdAt: string; stage?: "BEFORE" | "AFTER" | null }[]
  agentMarks?: Marks | null
  lines: number[]
  previous: { percent: number; at: string } | null
}

export type StoreRow = { id: string; name: string; address: string | null; objectType: string; category: string }

export const PLANOGRAM_API = "/api/v1/mtm/planograms"
export const packImageUrl = (imageId: string) => `${PLANOGRAM_API}/images/${imageId}`

/** The menu's number reads itself again at once after a photo is checked. */
export const PLANOGRAM_QUEUE_CHANGED = "leaddrive:planogram-queue-changed"
export const announcePlanogramQueueChanged = () => window.dispatchEvent(new Event(PLANOGRAM_QUEUE_CHANGED))

export type Answer<T> = { ok: true; data: T } | { ok: false; status: number; code: string; body: Record<string, unknown> }

export async function planogramRequest<T>(path: string, method = "GET", body?: unknown): Promise<Answer<T>> {
  try {
    const form = body instanceof FormData
    const response = await fetch(`${PLANOGRAM_API}${path}`, {
      method,
      ...(method === "GET" ? { cache: "no-store" as const } : {}),
      ...(body === undefined ? {} : form ? { body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    })
    const json = await response.json().catch(() => ({})) as Record<string, unknown>
    if (response.ok) return { ok: true, data: json.data as T }
    return { ok: false, status: response.status, code: typeof json.code === "string" ? json.code : "", body: json }
  } catch {
    return { ok: false, status: 0, code: "", body: {} }
  }
}

/** Refusals the screens say in words of their own; every other one is «could not be done, try again». */
const SAID = new Set([
  "MTM_PLANOGRAM_NAME_TAKEN", "MTM_PLANOGRAM_STALE", "MTM_PLANOGRAM_NOT_YOURS", "MTM_PLANOGRAM_NOT_FOUND", "MTM_PLANOGRAM_NO_STORES",
  "MTM_PLANOGRAM_STORE_OUT_OF_REACH", "MTM_SHELF_PRODUCT_NAME_TAKEN", "MTM_SHELF_IMAGE_INVALID", "MTM_SHELF_IMAGE_TOO_LARGE",
  "MTM_PLANOGRAM_CHECK_NOT_WAITING", "MTM_PLANOGRAM_CHECK_PHOTO_INVALID", "MTM_PLANOGRAM_CHECK_NOTHING_TO_FIX",
])
export const refusalKey = (answer: { code: string }) => `refusals.${SAID.has(answer.code) ? answer.code : "other"}`

/** «7,5» — centimetres as people write them. */
export const cm = (mm: number, locale: string) => String(Math.round(mm) / 10).replace(".", locale === "en" ? "." : ",")

export function barTone(percent: number): string {
  return percent >= 85 ? "bg-emerald-600" : percent >= 70 ? "bg-amber-600" : "bg-red-600"
}
