"use client"

/** One setting of the loyalty program: its picture, what it is, what it changes for a customer, and its switch. */
import type { LucideIcon } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { IconTile, type Tint } from "./guided"

export function SettingCard({ icon, tint, title, text, badge, toggle, children, testId, tourId }: {
  icon: LucideIcon
  tint: Tint
  title: string
  text: React.ReactNode
  badge?: React.ReactNode
  /** `locked` keeps the switch where it is, and still readable: somebody else sets it, or it is not loaded yet. */
  toggle?: { on: boolean; label: string; locked?: boolean; onToggle: () => void; testId?: string }
  children?: React.ReactNode
  testId?: string
  tourId?: string
}) {
  return (
    <section className="min-w-0 rounded-2xl border border-border bg-card p-4 sm:p-5" data-testid={testId} data-tour-id={tourId}>
      <div className="flex items-start gap-3.5">
        <IconTile icon={icon} tint={tint} />
        <div className="min-w-0 flex-1 self-center">
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-base font-semibold leading-snug">{title}{badge}</h3>
        </div>
        {toggle && <Switch className="mt-2.5" checked={toggle.on} aria-label={toggle.label} aria-disabled={toggle.locked || undefined} onCheckedChange={() => { if (!toggle.locked) toggle.onToggle() }} style={toggle.locked ? { opacity: 0.5, cursor: "not-allowed" } : undefined} data-testid={toggle.testId} />}
      </div>
      <div className="mt-3 text-sm leading-6 text-muted-foreground">{text}</div>
      {children}
    </section>
  )
}
