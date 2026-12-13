"use client"

import { CalendarDays, MessageSquareText, ReceiptText, ShoppingCart, Workflow, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

const ICONS: Record<string, { icon: LucideIcon; color: string }> = {
  leave: { icon: CalendarDays, color: "text-blue-600 dark:text-blue-400" },
  expense: { icon: ReceiptText, color: "text-orange-700 dark:text-orange-400" },
  purchase: { icon: ShoppingCart, color: "text-emerald-700 dark:text-emerald-400" },
  free: { icon: MessageSquareText, color: "text-violet-600 dark:text-violet-400" },
}

export function TypeIcon({ typeKey, className }: { typeKey: string; className?: string }) {
  const { icon: Icon, color } = ICONS[typeKey] ?? { icon: Workflow, color: "text-slate-600 dark:text-slate-400" }
  return <Icon className={cn("h-5 w-5 shrink-0", color, className)} aria-hidden />
}

/** A status is a word in its colour. */
export const REQUEST_STATUS_CLASS: Record<string, string> = {
  pending: "text-amber-700 dark:text-amber-400",
  approved: "text-green-700 dark:text-green-400",
  rejected: "text-red-700 dark:text-red-400",
  withdrawn: "text-muted-foreground",
}

export const REQUESTS_CHANGED = "leaddrive:requests-changed"
/** A decision here changes the number in the menu at once. */
export const announceRequestsChanged = () => window.dispatchEvent(new Event(REQUESTS_CHANGED))
