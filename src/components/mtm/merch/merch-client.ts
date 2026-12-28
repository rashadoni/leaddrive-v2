import type { MerchBoard } from "@/lib/mtm/merch/office"

export type { MerchBoard }
export const MERCH_API = "/api/v1/mtm/merch"
export type Answer<T> = { ok: true; data: T } | { ok: false; code: string }

export async function merchRequest<T = unknown>(path: string, method = "GET", body?: unknown): Promise<Answer<T>> {
  try {
    const response = await fetch(path.startsWith("/api/") ? path : `${MERCH_API}${path}`, {
      method,
      ...(method === "GET" ? { cache: "no-store" as const } : {}),
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    })
    const json = await response.json().catch(() => ({})) as { data?: T; code?: string }
    return response.ok ? { ok: true, data: json.data as T } : { ok: false, code: json.code ?? "" }
  } catch {
    return { ok: false, code: "" }
  }
}

const SAID = new Set(["MTM_MERCH_CATALOG_UNAVAILABLE", "MTM_MERCH_TOO_MANY_PRODUCTS", "MTM_MERCH_STORE_GONE", "MTM_MERCH_PRODUCT_GONE", "MTM_MERCH_STAND_GONE", "MTM_MERCH_WHOLE_FIELD_REQUIRED"])
/** A refusal in the screen's own words. */
export const refusalKey = (answer: { code: string }) => `refusals.${SAID.has(answer.code) ? answer.code : "other"}`

/** «vitarel numune» finds «Vitarel · Nümunə»: plain letters, any order. */
export const plain = (text: string) => text.toLocaleLowerCase("az").replace(/ə/g, "e").replace(/ı|i̇/g, "i").replace(/ö/g, "o").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ç/g, "c").replace(/ğ/g, "g")
export const matches = (query: string, ...texts: (string | null)[]) => {
  const where = plain(texts.filter(Boolean).join(" "))
  return plain(query).split(/\s+/).every((word) => where.includes(word))
}
