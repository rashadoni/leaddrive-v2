import { NextResponse } from "next/server"
import { SendRefusal } from "./store"

/** The answer of a route here: what it made, or why not, by a code the screen has words for. */
export async function answerSend(work: () => Promise<unknown>): Promise<NextResponse> {
  try {
    return NextResponse.json({ data: (await work()) ?? null })
  } catch (error) {
    if (error instanceof SendRefusal) return NextResponse.json({ error: error.code, code: error.code, ...error.details }, { status: error.status })
    throw error
  }
}
export const badRequest = () => NextResponse.json({ error: "Validation failed" }, { status: 400 })
