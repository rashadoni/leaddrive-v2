"use client"

/** The lists of requests and orders look the same: a drawing and the name of the page, pills of what is shown, tiles. */
import { useState, useSyncExternalStore, type ReactNode } from "react"
import Link from "next/link"
import { ChevronRight, Loader2 } from "lucide-react"
import { BLOCK, Picture, Pill } from "@/components/erp/work-parts"
import { cn } from "@/lib/utils"

export function ListHead({ picture, title, text, side }: { picture: string; title: ReactNode; text: ReactNode; side?: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3.5"><Picture name={picture} size="lg" /><div className="min-w-0"><h1 className="text-2xl font-extrabold leading-tight">{title}</h1><p className="text-muted-foreground">{text}</p></div></div><div className="flex flex-wrap items-center gap-2">{side}</div></div>
}
export function ListPills<T extends string>({ tabs, value, onChange, label }: { tabs: readonly { id: T; label: string }[]; value: T; onChange: (value: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="flex flex-wrap gap-2">{tabs.map((tab) => <Pill key={tab.id} on={tab.id === value} onPress={() => onChange(tab.id)} testId={`tab-${tab.id}`}>{tab.label}</Pill>)}</div>
}
export const ListWaits = () => <div className="flex justify-center py-16"><Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden /></div>
export function ListEmpty({ picture, title, text, act }: { picture: string; title: ReactNode; text: ReactNode; act?: ReactNode }) {
  return <div className={cn(BLOCK, "grid justify-items-center gap-3 py-10 text-center")} data-testid="list-empty"><Picture name={picture} size="lg" /><b className="text-lg">{title}</b><p className="max-w-[60ch] text-muted-foreground">{text}</p>{act}</div>
}
export const LIST = "grid grid-cols-[minmax(0,1fr)] gap-3 @[640px]:grid-cols-2 @[1050px]:grid-cols-3"
export function ListTile({ href, over, side, name, lines, foot, hot, testId }: { href: string; over: ReactNode; side: ReactNode; name: ReactNode; lines: ReactNode; foot: ReactNode; hot?: boolean; testId: string }) {
  return (
    <Link href={href} data-testid={testId} className={cn(BLOCK, "grid h-full grid-rows-[auto_auto_1fr_auto] gap-2 transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", hot && "border-destructive/50")}>
      <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground"><span>{over}</span><span className="flex flex-wrap gap-1">{side}</span></span>
      <b className="text-[17px] leading-snug [overflow-wrap:anywhere]">{name}</b>
      <span className="grid content-start gap-0.5 text-sm text-muted-foreground">{lines}</span>
      <span className="flex items-center justify-between gap-2">{foot}<ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden /></span>
    </Link>
  )
}
const never = () => () => {}
/** The panel opens a list at the shelf it counted (`?tab=`); the server does not know the address's query, so it is read in the browser. */
export function useTab<T extends string>(tabs: readonly T[], first: T): [T, (value: T) => void] {
  const [picked, setPicked] = useState<T | null>(null), asked = useSyncExternalStore(never, () => new URLSearchParams(window.location.search).get("tab"), () => null)
  return [picked ?? tabs.find((one) => one === asked) ?? first, setPicked]
}
