import { NextResponse } from "next/server"
import { ErpRefusal } from "@/lib/erp/legal-entity-store"

export const ok = (data: unknown, status = 200) => NextResponse.json({ success: true, data }, { status, headers: { "Cache-Control": "private, no-store" } })
/** The screen says it in the person's language by `code`. */
export const refuse = (code: string, status: number, more: Record<string, unknown> = {}) => NextResponse.json({ error: code, code, ...more }, { status })

export async function answer(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof ErpRefusal) return refuse(error.code, error.status, error.more)
    console.error("[erp]", error)
    return refuse("FAILED", 500)
  }
}
