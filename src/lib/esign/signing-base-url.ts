/**
 * Where a signing link points — one answer for every route that sends one (the contract's envelope,
 * a protocol's or act's, «Напомнить» and «Исправить номер»).
 *
 * The host comes from configuration: NEXT_PUBLIC_BASE_URL (what the reminder cron already uses), then
 * the names the rest of the app reads for public links — NEXT_PUBLIC_APP_URL, APP_URL, NEXTAUTH_URL.
 * The request's own headers are the last resort, for a machine with none of them set: each route had
 * its own copy that fell straight back to `X-Forwarded-Host`, so whoever sent the request chose the
 * host the counterparty's personal token was mailed to (audit 2026-12-05).
 */
const CONFIGURED = ["NEXT_PUBLIC_BASE_URL", "NEXT_PUBLIC_APP_URL", "APP_URL", "NEXTAUTH_URL"] as const

/** The first configured origin that reads as an http(s) address, without a trailing slash. */
export function configuredSigningBaseUrl(env: Record<string, string | undefined> = process.env): string | null {
  for (const name of CONFIGURED) {
    const raw = (env[name] ?? "").trim()
    if (!raw) continue
    try {
      const url = new URL(raw)
      if (url.protocol === "https:" || url.protocol === "http:") return raw.replace(/\/+$/, "")
    } catch {
      // not an address: the next name
    }
  }
  return null
}

export function signingBaseUrl(
  req: { headers: { get(name: string): string | null } },
  env: Record<string, string | undefined> = process.env,
): string {
  const configured = configuredSigningBaseUrl(env)
  if (configured) return configured
  const proto = req.headers.get("x-forwarded-proto") ?? "https"
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost:3000"
  return `${proto}://${host}`
}
