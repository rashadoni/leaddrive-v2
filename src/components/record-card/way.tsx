"use client"

/** The way of a record at the foot of its dark band: arrows from the first step to the last, the present one lit and kept in sight. */
import { useEffect, useRef } from "react"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

export interface WayStage { key: string; label: string; day?: string; passed: boolean }

export function RecordWay({ label, stages, current }: { label: string; stages: WayStage[]; current: number }) {
  const way = useRef<HTMLOListElement>(null)
  useEffect(() => { const list = way.current, here = list?.querySelector<HTMLElement>("[aria-current]"); if (list && here) list.scrollLeft = here.offsetLeft - (list.clientWidth - here.offsetWidth) / 2 }, [current])
  return (
    <ol ref={way} className="relative flex gap-[3px] overflow-x-auto bg-black/20 [scrollbar-width:none]" aria-label={label}>
      {stages.map((stage, index) => {
        const here = index === current
        return (
          <li
            key={stage.key} aria-current={here ? "step" : undefined} data-stage={stage.key} data-passed={stage.passed || undefined}
            className={cn(
              "-mr-[11px] flex min-h-[56px] min-w-[7.4rem] flex-1 flex-col items-center justify-center bg-white/[0.07] px-4 py-1.5 text-center text-[12px] font-semibold leading-tight text-[#dcc9ba] last:mr-0 @[760px]:text-sm",
              index === 0 ? "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%)]" : index === stages.length - 1 ? "[clip-path:polygon(0_0,100%_0,100%_100%,0_100%,11px_50%)]" : "[clip-path:polygon(0_0,calc(100%-11px)_0,100%_50%,calc(100%-11px)_100%,0_100%,11px_50%)]",
              here && "bg-[#ffdcc4] text-[#6b2703]",
            )}
          >
            <span className="flex items-center gap-1.5">{stage.passed && <Check className="h-4 w-4 shrink-0" aria-hidden />}{stage.label}</span>
            {stage.day && <span className="text-[11px] font-medium opacity-85 @[760px]:text-xs">{stage.day}</span>}
          </li>
        )
      })}
    </ol>
  )
}
