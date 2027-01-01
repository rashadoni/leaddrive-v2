import { CLOUDFLARE_COUNTRY_HEADER } from "./rules"

/**
 * The country a visitor comes from when it is not Azerbaijan, else null: a company abroad has no VÖEN
 * and is not asked for one (owner, 2027-01-01). Cloudflare names the country of every request, and the
 * site answers through Cloudflare only. No name, «XX» (unknown) and «T1» (Tor) count as home: there the
 * form asks for the VÖEN as before. The owner decides on every request anyway and sees the country.
 */
export function abroadCountry(headers: Pick<Headers, "get">): string | null {
  const country = headers.get(CLOUDFLARE_COUNTRY_HEADER)?.trim().toUpperCase() ?? ""
  return /^[A-Z]{2}$/.test(country) && country !== "AZ" && country !== "XX" ? country : null
}

/** A request without a VÖEN is taken from abroad only; one with digits is checked wherever it comes from. */
export const askedWithoutVoen = (voen: unknown, country: string | null): country is string =>
  country !== null && (voen === undefined || voen === null || (typeof voen === "string" && !voen.trim()))
