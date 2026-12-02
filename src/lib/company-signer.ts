/**
 * Who signs the company's papers, as «Настройки → Счета» names them (owner 2026-12-02, «Давай» on the mock
 * «Печать и подпись на письмах клиенту»). One person for letters, invoices and the documents of a contract;
 * an act for an invoice may name another (`actSigner*`).
 *
 * The settings page has always written `signerName` / `signerTitle`, the documents read `directorName` /
 * `directorTitle`, and until this module nothing read both. A value the page wrote wins — an empty one too, once
 * the person cleared it; the older key is read only while the page has never saved one.
 */
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)

function own(settings: Record<string, unknown>, key: string, older: string): string | null {
  return typeof settings[key] === "string" ? text(settings[key]) : text(settings[older])
}

export function companySigner(settings: Record<string, unknown> | null | undefined): { name: string | null; title: string | null } {
  const s = settings ?? {}
  return { name: own(s, "signerName", "directorName"), title: own(s, "signerTitle", "directorTitle") }
}

/** An act for an invoice: its own signer when one is set, else the company's. */
export function actSigner(settings: Record<string, unknown> | null | undefined): { name: string | null; title: string | null } {
  const s = settings ?? {}
  const company = companySigner(s)
  const name = text(s.actSignerName)
  return name ? { name, title: text(s.actSignerTitle) } : company
}
