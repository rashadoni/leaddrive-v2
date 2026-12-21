"use client"

import { contractTextBlocks } from "@/lib/clm/contract-text-blocks"
import { cn } from "@/lib/utils"

/**
 * A contract's text as a sheet (audit 2026-12-03): «Просмотр документа» drew it in a typewriter font in a 600 px
 * box. The name centred, clause headings in bold, paragraphs in the type of the template page's sheet. The text is
 * the signed one, line for line — only how it is drawn changes.
 */
export function ContractTextSheet({ text, className }: { text: string; className?: string }) {
  const blocks = contractTextBlocks(text)
  return (
    <div
      className={cn("mx-auto max-w-[48rem] rounded-md border bg-card px-5 py-6 shadow-sm sm:px-10 sm:py-10", className)}
      data-testid="contract-text-sheet"
    >
      {blocks.map((block, i) =>
        block.kind === "title" ? (
          <h2 key={i} className="mb-4 text-center text-base font-bold tracking-wide">
            {block.text}
          </h2>
        ) : block.kind === "heading" ? (
          <h3 key={i} className="mb-1 mt-5 text-[15px] font-bold leading-7">
            {block.text}
          </h3>
        ) : (
          <p key={i} className="text-[15px] leading-7">
            {block.text}
          </p>
        ),
      )}
    </div>
  )
}
