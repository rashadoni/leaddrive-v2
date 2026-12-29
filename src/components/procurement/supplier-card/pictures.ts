import type { PaperKind } from "@/lib/procurement/supplier-card/rules"

/** The drawing of every kind of paper: on the card of the supplier and on the supplier's own page. */
export const PAPER_PICTURE: Record<PaperKind, string> = { registration: "documents/certificate", tax: "accounting/tax", licence: "documents/acting", certificate: "documents/thanks", bank: "accounting/bank", contract: "documents/contract", other: "documents/template" }
