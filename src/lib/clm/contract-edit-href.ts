/**
 * Where the pencil of a contract leads (owner 2026-12-09, mock «Правка договора и ошибки на месте»): the same four
 * steps it was made with (`/contracts/<id>/edit`, src/lib/clm/contract-wizard-edit.ts) — or, for a signed contract,
 * the card's supplementary agreement: its terms change by one, not in place.
 */
import { isSignedContract } from "@/lib/clm/contract-safety-rules"

export function contractEditHref(contract: { id: string; status: string; signedAt?: Date | string | null }): string {
  const id = encodeURIComponent(contract.id)
  return isSignedContract({ status: contract.status, signedAt: contract.signedAt ?? null }) ? `/contracts/${id}?amend=1` : `/contracts/${id}/edit`
}
