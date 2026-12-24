/**
 * «Sifariş qaydaları» (Global Selfcare's 1C brief, owner 2026-12-24: «Давай»
 * on the mock-up, then «все эти запросы сделай опционально… включать,
 * отключать, делать принудительным либо нет»). Three rules for an agent's
 * order, each set by the company to one of three levels:
 *
 *   - `off`      — «Yoxdur»: nothing is asked, the order goes as before;
 *   - `ask`      — «Var»: the phone reminds, the order goes all the same, and
 *                  the manager sees on the order what was not done;
 *   - `required` — «Məcburi»: the order does not go; the phone keeps it with
 *                  the reason.
 *
 * The rules:
 *   - `atClient` — the order is written from a visit begun inside the
 *     client's zone (the same zone «Gəldim» measures), and the phone, when it
 *     sends where it stood, stood there too;
 *   - `routeDay` — the client of that visit is on the agent's route of that
 *     day; a visit outside the route is still allowed, as before;
 *   - `shelfPhoto` — the visit has a photo.
 *
 * The server decides, never the phone: an order written without coverage is
 * judged when it arrives, by where and when it was written. What was found is
 * kept on the order (`fieldCheck`) as it was at that moment.
 *
 * Pure: no Prisma, no clock.
 */

export const ORDER_RULE_LEVELS = ["off", "ask", "required"] as const
export type OrderRuleLevel = typeof ORDER_RULE_LEVELS[number]

export const ORDER_RULE_KEYS = ["atClient", "routeDay", "shelfPhoto"] as const
export type OrderRuleKey = typeof ORDER_RULE_KEYS[number]
export type OrderRules = Record<OrderRuleKey, OrderRuleLevel>

/** The MTM setting that holds each rule. */
export const ORDER_RULE_SETTING: Record<OrderRuleKey, "agentOrderAtClient" | "agentOrderRouteDay" | "agentOrderShelfPhoto"> = {
  atClient: "agentOrderAtClient",
  routeDay: "agentOrderRouteDay",
  shelfPhoto: "agentOrderShelfPhoto",
}

export function isOrderRuleLevel(value: unknown): value is OrderRuleLevel {
  return typeof value === "string" && (ORDER_RULE_LEVELS as readonly string[]).includes(value)
}

/** A stored value that is none of the three is «off»: an order is never refused over a value nobody chose. */
export function coerceOrderRuleLevel(value: unknown): OrderRuleLevel {
  return isOrderRuleLevel(value) ? value : "off"
}

export function orderRulesOf(settings: Partial<Record<string, unknown>>): OrderRules {
  return {
    atClient: coerceOrderRuleLevel(settings[ORDER_RULE_SETTING.atClient]),
    routeDay: coerceOrderRuleLevel(settings[ORDER_RULE_SETTING.routeDay]),
    shelfPhoto: coerceOrderRuleLevel(settings[ORDER_RULE_SETTING.shelfPhoto]),
  }
}

export const anyOrderRule = (rules: OrderRules) => ORDER_RULE_KEYS.some((key) => rules[key] !== "off")

/**
 * Where the agent was, measured the way every page measures a visit
 * (visit-place-check.ts): `at_client`; `outside` — farther than the zone;
 * `unknown` — no GPS or no pin to measure against; `no_visit` — the order
 * names no visit, or a visit that did not run when the order was written.
 */
export type OrderPlace = "at_client" | "outside" | "unknown" | "no_visit"

export type OrderFieldFacts = {
  place: OrderPlace
  /** Meters from the client's pin of the fix that explains `place`; null when not measured. */
  distanceMeters: number | null
  radiusMeters: number | null
  /** The client of the visit is on the agent's route of the order's day; null — no visit to tell. */
  onRoute: boolean | null
  /** Photos of the visit when the order arrived. */
  photos: number
}

export type OrderRuleMiss = "NOT_AT_CLIENT" | "NOT_ON_ROUTE" | "SHELF_PHOTO_REQUIRED"

const MISS_OF: Record<OrderRuleKey, OrderRuleMiss> = {
  atClient: "NOT_AT_CLIENT",
  routeDay: "NOT_ON_ROUTE",
  shelfPhoto: "SHELF_PHOTO_REQUIRED",
}

/** The rules each fact does not meet; `unknown` place is not met — a rule that cannot be checked is not kept. */
export function missedOrderRules(facts: OrderFieldFacts): OrderRuleKey[] {
  const missed: OrderRuleKey[] = []
  if (facts.place !== "at_client") missed.push("atClient")
  if (facts.onRoute !== true) missed.push("routeDay")
  if (facts.photos < 1) missed.push("shelfPhoto")
  return missed
}

export type OrderRuleVerdict = {
  /** The first rule set to «Məcburi» the order does not meet; null — the order goes. */
  refusal: OrderRuleMiss | null
  /** Rules set to «Var» or «Məcburi» the order does not meet: what the manager sees marked. */
  missed: OrderRuleKey[]
}

export function judgeAgentOrder(rules: OrderRules, facts: OrderFieldFacts): OrderRuleVerdict {
  const missed = missedOrderRules(facts).filter((key) => rules[key] !== "off")
  const refused = missed.find((key) => rules[key] === "required")
  return { refusal: refused ? MISS_OF[refused] : null, missed }
}

/**
 * An order belongs to a visit only while the visit runs: from a few minutes
 * before its check-in (the phone's clock) to a while after its check-out
 * (the agent closes the visit and finishes the order on the doorstep).
 */
export const ORDER_BEFORE_CHECK_IN_MS = 5 * 60_000
export const ORDER_AFTER_CHECK_OUT_MS = 30 * 60_000

export function orderInsideVisit(takenAt: Date, visit: { checkInAt: Date; checkOutAt: Date | null }): boolean {
  const at = takenAt.getTime()
  if (at < visit.checkInAt.getTime() - ORDER_BEFORE_CHECK_IN_MS) return false
  return !visit.checkOutAt || at <= visit.checkOutAt.getTime() + ORDER_AFTER_CHECK_OUT_MS
}

/** What the order keeps: the rules as they were set, and what was found. */
export type OrderFieldCheck = OrderFieldFacts & { rules: OrderRules; missed: OrderRuleKey[] }

export function readOrderFieldCheck(value: unknown): OrderFieldCheck | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  const places: readonly string[] = ["at_client", "outside", "unknown", "no_visit"]
  if (typeof row.place !== "string" || !places.includes(row.place)) return null
  const number = (raw: unknown) => (typeof raw === "number" && Number.isFinite(raw) ? raw : null)
  const rules = row.rules && typeof row.rules === "object" ? orderRulesOf(Object.fromEntries(
    ORDER_RULE_KEYS.map((key) => [ORDER_RULE_SETTING[key], (row.rules as Record<string, unknown>)[key]]),
  )) : orderRulesOf({})
  const missed = Array.isArray(row.missed) ? row.missed.filter((key): key is OrderRuleKey => (ORDER_RULE_KEYS as readonly string[]).includes(key as string)) : []
  return {
    place: row.place as OrderPlace,
    distanceMeters: number(row.distanceMeters),
    radiusMeters: number(row.radiusMeters),
    onRoute: typeof row.onRoute === "boolean" ? row.onRoute : null,
    photos: Math.max(0, Math.trunc(number(row.photos) ?? 0)),
    rules,
    missed,
  }
}
