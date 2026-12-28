/**
 * The link of a vacancy for people outside: `/is/<token>` (src/lib/mtm/hiring-store.ts answers it). The token is the vacancy's
 * id and the server's signature under it: nothing is kept, a made-up one opens nothing. A closed vacancy's link stops opening.
 * `?m=` — where the link was put up, so HR see where people come from.
 *
 * The page is shut for every company until a lawyer has read the consent a candidate gives on it (owner, 2026-12-28: «перед
 * запуском страницы кандидата нужен ответ юриста»). Until then HR write candidates in themselves.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

export const HIRING_PAGE_OPEN: boolean = false
/** A function, so that a test may open the page. */
export const hiringPageOpen = (): boolean => HIRING_PAGE_OPEN

const CONTEXT = "hiring-vacancy-link:v1", MAC_BYTES = 12, ID = /^[A-Za-z0-9_-]{1,64}$/
type Env = Record<string, string | undefined>
const secretOf = (env: Env) => { const value = env.NEXTAUTH_SECRET || env.AUTH_SECRET; return value && value.length >= 16 ? value : null }
const mac = (organizationId: string, vacancyId: string, key: string) => createHmac("sha256", key).update(`${CONTEXT}\n${organizationId}\n${vacancyId}`).digest().subarray(0, MAC_BYTES).toString("base64url")

export function vacancyToken(organizationId: string, vacancyId: string, env: Env = process.env): string | null {
  const key = secretOf(env)
  return key && ID.test(organizationId) && ID.test(vacancyId) ? `${organizationId}.${vacancyId}.${mac(organizationId, vacancyId, key)}` : null
}
export function readVacancyToken(token: unknown, env: Env = process.env): { organizationId: string; vacancyId: string } | null {
  const key = secretOf(env)
  if (!key || typeof token !== "string" || token.length > 180) return null
  const [organizationId, vacancyId, given, ...rest] = token.split(".")
  if (rest.length || !given || !ID.test(organizationId) || !ID.test(vacancyId)) return null
  const expected = Buffer.from(mac(organizationId, vacancyId, key)), presented = Buffer.from(given)
  return expected.length === presented.length && timingSafeEqual(expected, presented) ? { organizationId, vacancyId } : null
}
