import { redirect } from "next/navigation"

/**
 * «Обучение ИИ» is part of the one «AI agent» page since 2026-12-07 (owner, by the mock-up:
 * «Давай»). A link made before that — a notification, a bookmark — lands on the same channel and row.
 */
export default async function InboxAiTrainingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams
  const query = new URLSearchParams()
  for (const key of ["channel", "item"] as const) {
    const value = params[key]
    if (typeof value === "string" && value) query.set(key, value)
  }
  const rest = query.toString()
  redirect(rest ? `/inbox/ai-agent?${rest}` : "/inbox/ai-agent")
}
