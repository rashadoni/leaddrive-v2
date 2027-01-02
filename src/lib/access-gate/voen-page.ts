import { shortCompanyName } from "@/lib/access-gate/company"
import { checkTaxpayer, type HistoryField, type TaxpayerFacts } from "@/lib/companies/az-taxpayer-check"
import { RegistryUnavailableError } from "@/lib/companies/az-taxpayer-registry"

/**
 * What the free page «VÖEN yoxlama» of the selling site says about a company (owner, 2027-01-02, mock voen-check in the
 * site's repository — «Давай оба»): does it work, does it pay VAT, is it on the risk list, does it owe tax, what changed
 * in a year. The director's name and the address are known to the registry and are not given to an open page.
 *
 * The registry is somebody else's public site and one check asks it four things, so an answer is kept for six hours
 * in the process (ten minutes when a part of it was not learned) and two people asking at once ask it once. Who asked
 * about whom is kept nowhere.
 */
const WHOLE_MS = 6 * 60 * 60_000
const PARTIAL_MS = 10 * 60_000
const KEPT_MAX = 2_000

export type VoenAnswer =
  | {
      state: "active" | "closed"
      name: string
      vat: boolean | null
      risk: TaxpayerFacts["risky"]
      debt: TaxpayerFacts["debt"]
      changes: Array<{ field: HistoryField; date: string }> | null
      checkedAt: string
    }
  | { state: "person" | "missing" | "unchecked" }

type Kept = Map<string, { until: number; answer: VoenAnswer }>
const store = globalThis as typeof globalThis & { __voenPageAnswers?: Kept; __voenPageAsking?: Map<string, Promise<VoenAnswer>> }
const kept: Kept = (store.__voenPageAnswers ??= new Map())
const asking = (store.__voenPageAsking ??= new Map<string, Promise<VoenAnswer>>())

/** Answered without the registry. The tenth digit 2 is a person's number, and the open registry holds companies only. */
export function knownVoen(voen: string, now: number = Date.now()): VoenAnswer | null {
  if (voen.endsWith("2")) return { state: "person" }
  const found = kept.get(voen)
  return found && found.until > now ? found.answer : null
}

async function ask(voen: string): Promise<VoenAnswer> {
  let facts: TaxpayerFacts | null
  try {
    facts = await checkTaxpayer(voen)
  } catch (error) {
    if (!(error instanceof RegistryUnavailableError)) throw error
    console.warn("[voen-page] the tax registry did not answer:", error.message)
    return { state: "unchecked" }
  }
  // «Works» is never said of a company the registry did not say it about.
  if (facts && facts.card.active === null) return { state: "unchecked" }
  const now = Date.now()
  const answer: VoenAnswer = !facts
    ? { state: "missing" }
    : {
        state: facts.card.active === false ? "closed" : "active",
        name: shortCompanyName(facts.card.name),
        vat: facts.card.vatPayer,
        risk: facts.risky,
        debt: facts.debt,
        changes: facts.changes,
        checkedAt: new Date(now).toISOString(),
      }
  const whole = !facts || (facts.risky && facts.debt && facts.changes)
  if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value!)
  kept.set(voen, { until: now + (whole ? WHOLE_MS : PARTIAL_MS), answer })
  return answer
}

/** Somebody is asking the registry about this company right now: the second one waits for the same answer. */
export const voenBeingAsked = (voen: string): Promise<VoenAnswer> | null => asking.get(voen) ?? null

export function askVoen(voen: string): Promise<VoenAnswer> {
  // Answered or being asked since the route looked: between the two it counts limits, and the first one may have finished.
  const known = knownVoen(voen)
  if (known) return Promise.resolve(known)
  const running = asking.get(voen)
  if (running) return running
  const started = ask(voen).finally(() => asking.delete(voen))
  asking.set(voen, started)
  return started
}
