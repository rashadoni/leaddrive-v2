export class PhoneOrderError extends Error {
  constructor(readonly code: "not_found" | "stale_revision" | "not_pending" | "invalid" | "catalog_unavailable" | "call_in_progress"
    // 1C: a send is under way or got no clear answer; a line not in 1C's base unit; no 1C pharmacy; no usable connection.
    | "erp_pending" | "erp_unit" | "erp_pharmacy" | "erp_unavailable" | "erp_same_sum"
    // The pharmacy was only named on the call: a manager confirms it first (pharmacy-identity-trust.ts).
    | "pharmacy_unconfirmed", readonly status: number) {
    super(code)
  }
}
