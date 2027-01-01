"use client"

import type { MouseEventHandler } from "react"
import { markdownToHtml } from "@/lib/simple-markdown"
import { sanitizeRichHtml } from "@/lib/sanitize"

/** An answer of Da Vinci as it is read. Its own file: cleaning HTML is a third of a second of work on a weak computer. */
export function AnswerText({ text, className, onClick }: { text: string; className: string; onClick: MouseEventHandler<HTMLDivElement> }) {
  return <div className={className} onClick={onClick} dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(markdownToHtml(text)) }} />
}
