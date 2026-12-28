"use client"

/**
 * The path under the band: the few turns between the first day and today. It is a line on a wide card and a column on a
 * phone: nothing is scrolled sideways.
 */
import { useTranslations } from "next-intl"
import { cn } from "@/lib/utils"
import type { CardTouch, PathPoint } from "@/lib/person-card/model"
import { channelName, useMoments } from "./kit"

export interface HeadPoint { title: string; sub: string; tone: "done" | "now" | "bad" | "todo"; /** The turn can be made here: the lead's stages are pressed. */ press?: { hint: string; run: () => void; disabled?: boolean; testId?: string } }

export function touchWords(t: ReturnType<typeof useTranslations>, touch: CardTouch, when: string): string {
  const what = touch.kind === "message" ? t(touch.inbound ? "touch.messageIn" : "touch.messageOut", { when, channel: channelName(touch.channel) }) : t(`touch.${touch.kind}`, { when })
  return touch.by ? `${what}, ${touch.by}` : what
}

/** The contact's own path, with the turns that have not happened yet drawn empty for somebody new. */
export function usePathPoints(path: readonly PathPoint[]): HeadPoint[] {
  const t = useTranslations("personCard")
  const { day, amount } = useMoments()
  const points = path.map((point): HeadPoint => ({
    title: t(`path.${point.code}`, { score: point.score ?? 0 }),
    sub: [day(point.at), point.amount ? amount(point.amount, point.currency ?? "AZN") : null].filter(Boolean).join(" · "),
    tone: point.tone,
  }))
  if (path.length === 1) points.push({ title: t("path.nextTalk"), sub: "", tone: "todo" }, { title: t("path.nextDeal"), sub: "", tone: "todo" })
  return points
}

const DOT: Record<HeadPoint["tone"], string> = {
  done: "border-[#5fce97] bg-[#5fce97]",
  now: "border-[#ffb98f] bg-[#ffb98f]",
  bad: "border-[#ff8a6b] bg-[#ff8a6b]",
  todo: "border-white/40 bg-transparent",
}

function Turn({ point }: { point: HeadPoint }) {
  return (
    <span className="flex min-w-0 gap-3 text-left @[720px]:flex-col @[720px]:gap-2">
      <span aria-hidden className={cn("relative mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 @[720px]:mt-0", DOT[point.tone])} />
      <span className="min-w-0">
        <span className={cn("block text-sm font-semibold leading-snug", point.tone === "todo" && "font-medium text-[#dcc9ba]", point.tone === "bad" && "text-[#ffb3a8]")}>{point.title}</span>
        {point.sub && <span className="block text-[13px] leading-snug text-[#dcc9ba]">{point.sub}</span>}
      </span>
    </span>
  )
}

export function PersonPath({ points, label }: { points: readonly HeadPoint[]; label: string }) {
  return (
    <ol aria-label={label} data-testid="card-path" className="flex flex-col gap-0 bg-black/20 px-4 py-4 sm:px-6 @[720px]:flex-row">
      {points.map((point, index) => (
        <li key={index} aria-current={point.tone === "now" || point.tone === "bad" ? "step" : undefined} className="relative flex min-w-0 gap-3 pb-3 last:pb-0 @[720px]:flex-1 @[720px]:flex-col @[720px]:gap-2 @[720px]:pb-0 @[720px]:pr-3">
          {index < points.length - 1 && (
            <span aria-hidden className={cn("absolute left-[6px] top-4 h-[calc(100%-8px)] w-0.5 @[720px]:left-4 @[720px]:top-[6px] @[720px]:h-0.5 @[720px]:w-[calc(100%-20px)]", points[index + 1].tone === "todo" ? "bg-white/20" : "bg-[#5fce97]/45")} />
          )}
          <Turn point={point} />
        </li>
      ))}
    </ol>
  )
}
