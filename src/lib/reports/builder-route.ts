import { NextResponse, type NextRequest } from "next/server"
import { FieldPermissionsUnavailableError } from "@/lib/field-filter"
import { defaultLocale, locales, type Locale } from "@/i18n/routing"
import { ReportError, type ReportProblem } from "./fields"

const REFUSED: readonly ReportProblem[] = ["FORBIDDEN", "FIELD_HIDDEN", "PHONES_HIDDEN"]

/** The builder's routes answer a report that cannot run the same way: a code the screen has words for. */
export function reportFailure(error: unknown): NextResponse {
  if (error instanceof ReportError) {
    return NextResponse.json({ error: "Report not run", code: error.code, field: error.field }, { status: REFUSED.includes(error.code) ? 403 : 400 })
  }
  if (error instanceof FieldPermissionsUnavailableError) return NextResponse.json({ error: "Try again", code: "UNAVAILABLE" }, { status: 503 })
  console.error("[reports] builder failed", error instanceof Error ? error.name : typeof error)
  return NextResponse.json({ error: "Report not run", code: "FAILED" }, { status: 500 })
}

/** The language of the reader's screen. */
export function requestLocale(req: NextRequest): Locale {
  const cookie = req.cookies.get("NEXT_LOCALE")?.value
  return (locales as readonly string[]).includes(cookie ?? "") ? cookie as Locale : defaultLocale
}
