/**
 * POST /api/v1/public/company-check  body: { voen }  →  { success, state, name }
 *
 * What the demo and the trial forms ask while the person types: is there such a company at the tax
 * registry, and does it work (src/lib/access-gate/company.ts). The answer is the company's name and
 * one word — the address, the director and the rest the registry knows are not given to a public page.
 *
 * GET → { success, voen }: does this visitor have a VÖEN to ask for? One who comes from abroad does not
 * (src/lib/access-gate/abroad.ts), and the form asks for the company's name instead.
 *
 * The registry is somebody else's public site, asked through the station in Baku, so the questions are
 * counted: this address may ask fifteen in ten minutes, the whole platform three hundred a day. An
 * answer kept from the last minutes costs nothing and is not counted. Past a limit the form is told
 * `unchecked`, and the request may still go: the owner decides on every one.
 */
import { NextRequest, NextResponse } from "next/server"
import { abroadCountry } from "@/lib/access-gate/abroad"
import { checkCompany, keptCompany } from "@/lib/access-gate/company"
import { voenDigits, VOEN_LENGTH, type CompanyAnswer } from "@/lib/access-gate/rules"
import { DEMO_REQUEST_ALLOWED_HEADERS, DEMO_REQUEST_ALLOWED_METHODS, DEMO_REQUEST_PREFLIGHT_MAX_AGE_SECONDS, withDemoRequestCors } from "@/lib/demo-request-cors"
import { consumePublicRateLimit } from "@/lib/public-abuse-guard"
import { clientIp } from "@/lib/request-ip"

export const dynamic = "force-dynamic"

const PER_ADDRESS = { maxRequests: 15, windowSeconds: 10 * 60 }
const PER_PLATFORM = { maxRequests: 300, windowSeconds: 24 * 60 * 60 }

function answer(request: NextRequest, status: number, body: Record<string, unknown>) {
  return withDemoRequestCors(request, NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" } }))
}

export function OPTIONS(request: NextRequest) {
  return withDemoRequestCors(request, new NextResponse(null, {
    status: 204,
    headers: {
      Allow: DEMO_REQUEST_ALLOWED_METHODS,
      "Access-Control-Allow-Methods": DEMO_REQUEST_ALLOWED_METHODS,
      "Access-Control-Allow-Headers": DEMO_REQUEST_ALLOWED_HEADERS,
      "Access-Control-Max-Age": String(DEMO_REQUEST_PREFLIGHT_MAX_AGE_SECONDS),
    },
  }))
}

export function GET(request: NextRequest) {
  return answer(request, 200, { success: true, voen: abroadCountry(request.headers) === null })
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { voen?: unknown } | null
  const voen = typeof body?.voen === "string" ? voenDigits(body.voen) : ""
  if (voen.length !== VOEN_LENGTH) return answer(request, 400, { success: false, code: "VOEN_REQUIRED" })
  const said = (company: CompanyAnswer) => answer(request, 200, { success: true, state: company.state, name: company.name })

  const known = keptCompany(voen)
  if (known) return said(known)
  const mayAsk = (await consumePublicRateLimit("company-check", clientIp(request), PER_ADDRESS)).allowed
    && (await consumePublicRateLimit("company-check-all", "platform", PER_PLATFORM)).allowed
  if (!mayAsk) return said({ state: "unchecked", name: null })
  const company = await checkCompany(voen)
  return said(company ?? { state: "unchecked", name: null })
}
