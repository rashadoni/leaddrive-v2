/**
 * What «Təchizatçı əlavə et» does with the tax registry's answer (POST /api/v1/procurement/suppliers/by-voen). Pure:
 * the window and its test read the same rules.
 *
 * The registry fills only what the person left empty, and takes back only what it wrote itself: a VÖEN corrected by one
 * digit must not leave the previous company's director in the form, and a name typed by hand is never replaced.
 */

export interface SupplierForm {
  name: string
  voen: string
  director: string
  phone: string
  email: string
  website: string
  address: string
  city: string
  description: string
}

export const EMPTY_SUPPLIER: SupplierForm = { name: "", voen: "", director: "", phone: "", email: "", website: "", address: "", city: "", description: "" }

export interface SupplierRegistryCard {
  name: string
  director: string | null
  address: string | null
  city: string | null
  active: boolean | null
  vatPayer: boolean | null
}

export interface SupplierVoenAnswer {
  /** This organization's supplier with the same VÖEN: the registry was not asked. */
  supplier: { id: string; name: string; active: boolean } | null
  /** The same company among the clients and partners. */
  company: { id: string; name: string } | null
  card: SupplierRegistryCard | null
  problem: "NOT_FOUND" | "UNAVAILABLE" | null
}

export const REGISTRY_FIELDS = ["name", "director", "address", "city"] as const
export type RegistryField = (typeof REGISTRY_FIELDS)[number]
/** What the registry wrote into the form, as it wrote it. */
export type FromRegistry = Partial<Record<RegistryField, string>>

/** The ten digits, or null while the VÖEN is not whole. */
export function wholeVoen(raw: string): string | null {
  const digits = raw.replace(/\D/g, "")
  return digits.length === 10 ? digits : null
}

/** A field still holding exactly what the registry wrote: the person has not changed it. */
export const isFromRegistry = (form: SupplierForm, written: FromRegistry, field: RegistryField) => Boolean(written[field]) && form[field] === written[field]

/** The form without what the registry wrote for the previous VÖEN. */
export function withoutRegistry(form: SupplierForm, written: FromRegistry): SupplierForm {
  const next = { ...form }
  for (const field of REGISTRY_FIELDS) if (isFromRegistry(form, written, field)) next[field] = ""
  return next
}

/** The form with the card in its empty fields, and what was written. */
export function withRegistry(form: SupplierForm, card: SupplierRegistryCard): { form: SupplierForm; written: FromRegistry } {
  const next = { ...form }
  const written: FromRegistry = {}
  for (const field of REGISTRY_FIELDS) {
    const value = card[field]
    if (!value || next[field].trim()) continue
    next[field] = value
    written[field] = value
  }
  return { form: next, written }
}
