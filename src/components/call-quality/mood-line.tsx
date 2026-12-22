"use client"

/**
 * How a conversation went, drawn: the customer's mood by their words along the conversation, and below it
 * who was speaking. Width is words said, not seconds — a transcript without timings cannot say how long
 * anyone spoke, and the picture does not pretend to. A numbered mark is a turning point; a click on any
 * point goes to that place in the conversation.
 */
import type { CallTurn, Mood, MoodPoint, TurningPoint } from "@/lib/call-quality/types"
import { wordsOf } from "@/lib/call-quality/turns"

const DOT: Record<Mood, string> = {
  [-2]: "bg-red-500",
  [-1]: "bg-amber-500",
  0: "bg-slate-400",
  1: "bg-emerald-500",
  2: "bg-emerald-600",
}

/** Top of the chart is «very pleased», the bottom «very upset». Percent of the chart's height. */
const moodTop = (mood: number) => 50 - mood * 20

export function MoodLine({ turns, moods, turningPoints, labels, onPick }: {
  turns: CallTurn[]
  moods: MoodPoint[]
  turningPoints: TurningPoint[]
  labels: { pleased: string; neutral: string; upset: string; customer: string; operator: string; point: (turn: number) => string }
  /** Takes the reader to the turn and lights it up; without it the point is a plain link to the turn. */
  onPick?: (turn: number) => void
}) {
  const widths = turns.map((turn) => Math.max(wordsOf(turn.text), 1))
  const total = widths.reduce((sum, width) => sum + width, 0) || 1
  // Where each turn starts and how wide it is, in percent of the conversation.
  const spans = widths.reduce<Array<{ start: number; width: number }>>((done, width) => {
    const before = done.length > 0 ? done[done.length - 1].start + done[done.length - 1].width : 0
    return [...done, { start: before, width: (width / total) * 100 }]
  }, [])
  const points = moods
    .filter((point) => spans[point.turn])
    .map((point) => ({ ...point, left: spans[point.turn].start + spans[point.turn].width / 2, top: moodTop(point.mood) }))
  const turning = new Map(turningPoints.map((point, index) => [point.turn, index + 1]))

  return (
    <div data-testid="mood-line">
      <div className="relative h-36 ml-16">
        {[2, 0, -2].map((level) => (
          <span key={level} className="absolute -left-16 w-14 text-right text-[10px] text-muted-foreground -translate-y-1/2" style={{ top: `${moodTop(level)}%` }}>
            {level === 2 ? labels.pleased : level === 0 ? labels.neutral : labels.upset}
          </span>
        ))}
        <svg className="absolute inset-0 w-full h-full text-border" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {[2, 1, 0, -1, -2].map((level) => (
            <line key={level} x1="0" x2="100" y1={moodTop(level)} y2={moodTop(level)} stroke="currentColor" strokeWidth={level === 0 ? 1.5 : 0.75} strokeDasharray={level === 0 ? undefined : "2 3"} vectorEffect="non-scaling-stroke" />
          ))}
          {points.length > 1 && (
            <polyline className="text-foreground/60" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" points={points.map((point) => `${point.left},${point.top}`).join(" ")} />
          )}
        </svg>
        {points.map((point) => {
          const number = turning.get(point.turn)
          return (
            <a
              key={point.turn}
              href={`#turn-${point.turn}`}
              onClick={onPick ? (event) => {
                event.preventDefault()
                onPick(point.turn)
              } : undefined}
              title={labels.point(point.turn)}
              aria-label={labels.point(point.turn)}
              data-crm-color-role="status"
              data-testid={number ? `mood-turning-${number}` : `mood-point-${point.turn}`}
              className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card flex items-center justify-center text-[10px] font-bold text-white transition-transform hover:scale-150 ${DOT[point.mood]} ${number ? "w-5 h-5 z-10 hover:scale-125" : "w-2.5 h-2.5"}`}
              style={{ left: `${point.left}%`, top: `${point.top}%` }}
            >
              {number ?? ""}
            </a>
          )
        })}
      </div>
      <div className="flex h-2 rounded overflow-hidden ml-16 mt-2" aria-hidden="true">
        {spans.map((span, index) => (
          <div key={index} className={turns[index].speaker === "customer" ? "bg-sky-500/70" : "bg-slate-300 dark:bg-slate-600"} style={{ width: `${span.width}%` }} />
        ))}
      </div>
      <div className="flex gap-4 ml-16 mt-1.5 text-[11px] text-muted-foreground">
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-sky-500/70" />{labels.customer}</span>
        <span className="inline-flex items-center gap-1.5"><span className="w-3 h-2 rounded-sm bg-slate-300 dark:bg-slate-600" />{labels.operator}</span>
      </div>
    </div>
  )
}
