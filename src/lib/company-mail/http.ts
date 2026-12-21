import { NextResponse } from "next/server"
import { companyMailProviderConfigured } from "./provider"
import type { CompanyMailResult } from "./store"

/** The answer of the company-mail routes: the page's view, or the refusal with its code (the page words it). */
const REFUSAL_TEXT: Record<string, string> = {
  ADDRESS_INVALID: "The address is not an e-mail address.",
  FREE_MAIL_DOMAIN: "An address at a mail service cannot be connected: the company does not own that domain.",
  RESERVED_DOMAIN: "This domain belongs to LeadDrive and cannot be connected.",
  DOMAIN_TAKEN: "This domain is already connected by another organization.",
  BUSY: "Another connection of this organization is under way. Try again in a moment.",
  NOT_CONNECTED: "The company mail is not connected.",
  NOT_AVAILABLE: "Company mail cannot be connected on this server.",
  KEY_NOT_ALLOWED: "The mail service key of this server may only send letters; it cannot connect domains.",
  PROVIDER_UNAVAILABLE: "The mail service did not answer. Nothing was changed; try again in a minute.",
  PROVIDER_REFUSED: "The mail service refused the domain.",
  REPLY_TO_INVALID: "The reply address is not an e-mail address.",
}

export function companyMailResponse(result: CompanyMailResult): NextResponse {
  if (result.ok) {
    return NextResponse.json({ success: true, data: { mail: result.view, available: companyMailProviderConfigured() } })
  }
  const { ok: _ok, status, ...refusal } = result
  return NextResponse.json({ error: REFUSAL_TEXT[refusal.code] ?? "Refused.", ...refusal }, { status })
}

