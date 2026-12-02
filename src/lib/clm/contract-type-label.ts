/**
 * The words for a contract's type. `Contract.type` is a free string, and its labels used to be
 * spelled in each screen separately — the request queue, intake forms and analytics showed the
 * code itself («service_agreement»). One list here; a type it does not know is shown as written.
 *
 * Keys are in the `contracts` message namespace.
 */
export const CONTRACT_TYPE_KEYS: Record<string, string> = {
  service_agreement: "typeService",
  sale: "typeSale",
  supply: "typeSupply",
  lease: "typeLease",
  works: "typeWorks",
  loan: "typeLoan",
  nda: "typeNda",
  maintenance: "typeMaintenance",
  license: "typeLicense",
  sla: "typeSla",
  other: "typeOther",
}

export const CONTRACT_TYPES = Object.keys(CONTRACT_TYPE_KEYS)

/** `t` is `useTranslations("contracts")` (or a server translator of the same namespace). */
export function contractTypeLabel(t: (key: string) => string, type: string | null | undefined): string {
  if (!type) return "—"
  const key = CONTRACT_TYPE_KEYS[type]
  return key ? t(key) : type
}
