"use client"

/** What the customer sees on the portal: pictures for what it is about, the way of a request as of a parcel, five faces. */
import { useTranslations } from "next-intl"
import { Picture } from "@/components/support/desk/parts"
import { cn } from "@/lib/utils"

export function KindTile({ picture, name, onClick, testId }: { picture: string; name: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" data-testid={testId} onClick={onClick} className="grid min-h-11 content-center justify-items-center gap-2.5 rounded-[20px] border bg-card px-3 py-6 text-center text-[15px] font-bold leading-tight transition-colors hover:border-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none">
      <Picture name={picture} className="h-14 w-14" /><span className="[overflow-wrap:anywhere]">{name}</span>
    </button>
  )
}

const STEPS = ["sent", "looked", "answered", "solved"] as const

export function ParcelPath({ step, quiet }: { step: 0 | 1 | 2 | 3; quiet?: boolean }) {
  const t = useTranslations("serviceDesk.portal")
  return (
    <ol aria-label={t("path")} data-testid="portal-path" data-step={step} className="grid grid-cols-4 gap-1.5">
      {STEPS.map((name, index) => (
        <li key={name} aria-current={index === step ? "step" : undefined} className={cn("grid content-start gap-1.5 text-center text-[13px] font-semibold leading-tight", index > step && "text-muted-foreground")}>
          <span aria-hidden className={cn("h-2 rounded-full", index > step ? "bg-muted" : index === step && step < 3 ? "bg-orange-600" : "bg-emerald-600")} />
          <span className={quiet && index !== step ? "sr-only" : undefined}>{t(`step.${name}`)}</span>
        </li>
      ))}
    </ol>
  )
}

const FACE = [
  { fill: "#e5695f", mouth: "M13 34c5-7 17-7 22 0" },
  { fill: "#f0975a", mouth: "M14 32c5-3 15-3 20 0" },
  { fill: "#f6c453", mouth: "M14 31h20" },
  { fill: "#9ccc6c", mouth: "M14 28c5 5 15 5 20 0" },
  { fill: "#46a86b", mouth: "M12 26c5 10 19 10 24 0" },
]

export function RateFace({ rating, className }: { rating: number; className?: string }) {
  const face = FACE[Math.min(4, Math.max(0, rating - 1))]
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" className={cn("h-12 w-12", className)}>
      <circle cx="24" cy="24" r="21" fill={face.fill} /><circle cx="17" cy="20" r="2.6" fill="#2a1f18" /><circle cx="31" cy="20" r="2.6" fill="#2a1f18" />
      <path d={face.mouth} fill="none" stroke="#2a1f18" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}
