import type { NextRequest } from "next/server"

/**
 * Where the button of a WhatsApp reminder lands (src/lib/invoices/whatsapp/texts.ts). Meta lets a button's address end
 * with one value and nothing after it, so the language stands before the invoice's token here and the page gets both.
 */
export function GET(request: NextRequest): Response {
  const token = (request.nextUrl.searchParams.get("t") ?? "").slice(0, 100)
  const asked = request.nextUrl.searchParams.get("lang")
  const lang = asked === "ru" || asked === "en" ? asked : "az"
  // Relative on purpose: behind the proxy the request's own address is not the one the customer opened.
  return new Response(null, { status: 302, headers: { Location: `/portal/invoice/${encodeURIComponent(token || "none")}?lang=${lang}`, "Cache-Control": "no-store" } })
}
