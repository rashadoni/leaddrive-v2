import type { CreateFundRuleInput } from "@/lib/finance/types"

/**
 * What «Add rule» sends: the fund is named by the address, not the body. The route reads its body strictly, and
 * until 2026-12-15 the fund's id went along in it: every rule added from the screen was refused (`KIND_UNKNOWN`).
 * The Postgres test posts exactly this to the real route.
 */
export function fundRuleBody({ fundId: _fundId, ...rule }: CreateFundRuleInput): Omit<CreateFundRuleInput, "fundId"> {
  return rule
}
