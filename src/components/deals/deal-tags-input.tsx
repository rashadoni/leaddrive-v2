"use client"

import { useState } from "react"
import { X } from "lucide-react"
import { cn } from "@/lib/utils"

const TAG_COLORS = [
  "bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  "bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  "bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
  "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
]

/**
 * A deal's tags: the same chips under the deal's name and in the edit window (owner 2026-12-20: «Да, добавить»).
 * Enter or leaving the field adds the typed tag; × takes one off. `size="form"` is the window's larger field.
 */
export function DealTagsInput({ tags, onChange, addTagLabel, removeLabel, size = "inline", id }: {
  tags: string[]
  onChange: (tags: string[]) => void
  addTagLabel: string
  removeLabel?: (tag: string) => string
  size?: "inline" | "form"
  id?: string
}) {
  const [input, setInput] = useState("")
  const form = size === "form"

  const addTag = () => {
    const trimmed = input.trim()
    if (trimmed && !tags.includes(trimmed)) onChange([...tags, trimmed])
    setInput("")
  }

  return (
    <div className={cn("flex flex-wrap items-center", form ? "gap-2" : "gap-1.5")} data-deal-tags>
      {tags.map((tag, i) => (
        <span
          key={tag}
          className={cn(
            "inline-flex items-center gap-1 rounded-full font-medium",
            form ? "px-2.5 py-1 text-xs" : "px-2 py-0.5 text-[11px]",
            TAG_COLORS[i % TAG_COLORS.length],
          )}
        >
          {tag}
          {/* type="button": inside the edit window's form a bare button would save it. */}
          <button
            type="button"
            aria-label={removeLabel ? removeLabel(tag) : tag}
            onClick={() => onChange(tags.filter(t => t !== tag))}
            className="hover:opacity-70"
          >
            <X className={form ? "h-3 w-3" : "h-2.5 w-2.5"} />
          </button>
        </span>
      ))}
      <input
        id={id}
        className={cn(
          "border border-input bg-background focus:outline-none focus:ring-2 focus:ring-ring/30",
          form ? "h-8 w-40 rounded-md px-2.5 text-sm" : "h-5 w-20 rounded-full px-2 text-[11px]",
        )}
        placeholder={`+ ${addTagLabel}`}
        value={input}
        onChange={e => setInput(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addTag() } }}
        onBlur={addTag}
      />
    </div>
  )
}
