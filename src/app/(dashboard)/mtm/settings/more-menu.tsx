"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { useTranslations } from "next-intl"
import { ChevronDown } from "lucide-react"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"

export interface MoreMenuItem {
  key: string
  label: ReactNode
  icon?: ReactNode
  onSelect: () => void
  disabled?: boolean
  danger?: boolean
  /** What the item does, under the pointer; a disabled item says why. */
  hint?: string | null
  ariaLabel?: string
  testId?: string
}

/**
 * «Daha çox ▾»: the rare actions of a row behind one worded button, so the row
 * itself keeps one action (owner, 2026-11-02 on Leadprocure and 2026-12-20 on
 * these settings: a row of four equal buttons reads as noise). The items stay
 * in the document while closed — only hidden — so the row works the same for
 * a keyboard, a screen reader and a test.
 */
export function MoreMenu({ items, testId, className }: { items: MoreMenuItem[]; testId?: string; className?: string }) {
  const t = useTranslations("mtmWords")
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  const listId = useId()

  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false) }
    document.addEventListener("mousedown", away)
    document.addEventListener("keydown", escape)
    return () => {
      document.removeEventListener("mousedown", away)
      document.removeEventListener("keydown", escape)
    }
  }, [open])

  return (
    <span ref={box} className={cn("relative inline-flex", className)} data-testid={testId}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((current) => !current)}
        className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-sm font-medium hover:bg-muted"
      >
        {t("moreActions")}<ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      <span
        id={listId}
        role="menu"
        hidden={!open}
        className="absolute right-0 top-full z-30 mt-1 min-w-[11rem] rounded-xl border border-border bg-card p-1 shadow-lg"
      >
        {items.map((item) => (
          <Hint key={item.key} wrap text={item.hint ?? null} side="left">
            <button
              type="button"
              role="menuitem"
              aria-label={item.ariaLabel}
              data-testid={item.testId}
              disabled={item.disabled}
              onClick={() => { setOpen(false); item.onSelect() }}
              className={cn(
                "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45",
                item.danger && "text-destructive",
              )}
            >
              {item.icon}{item.label}
            </button>
          </Hint>
        ))}
      </span>
    </span>
  )
}
