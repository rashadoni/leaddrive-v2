"use client"

import { articleHtml } from "@/lib/ticketing/article-text"
import { sanitizeRichHtml } from "@/lib/sanitize"
import { cn } from "@/lib/utils"

/** A knowledge-base article as people read it: the employee's page, the portal and the ready answer draw the same. */
export function ArticleText({ content, className }: { content: string; className?: string }) {
  return (
    <div
      data-testid="article-text"
      className={cn(
        "max-w-[72ch] space-y-3 break-words text-sm leading-6 [&>:first-child]:mt-0",
        "[&_h1]:mt-5 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:font-semibold [&_h4]:mt-4 [&_h4]:font-medium",
        "[&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5",
        "[&_a]:font-medium [&_a]:underline [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_img]:max-w-full",
        "[&_table]:w-full [&_td]:border [&_td]:p-2 [&_th]:border [&_th]:p-2 [&_th]:text-left",
        className,
      )}
      dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(articleHtml(content)) }}
    />
  )
}
