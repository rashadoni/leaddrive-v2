import { NextResponse } from "next/server"
import { OrderRefusal } from "@/lib/manufacturing/orders"

export const ok = (data: unknown, status = 200) => NextResponse.json({ success: true, data }, { status, headers: { "Cache-Control": "private, no-store" } })
/** The screen says it in the person's language by `code`; `error` is for an integration's log. */
export const refuse = (code: string, status: number) => NextResponse.json({ error: code, code }, { status })

export async function answer(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof OrderRefusal) return refuse(error.code, error.status)
    console.error("[manufacturing]", error)
    return refuse("FAILED", 500)
  }
}
