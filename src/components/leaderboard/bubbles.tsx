"use client"

/**
 * The same percents as living bubbles (owner, 2026-12-29: «для интерактивности… с таким же спокойным фоном и такими же
 * цветами», «трёхмерно и в движении»): balls lit by one lamp above the field, they hang in still air, make room for one another and can be dragged; the closer to the target, the bigger and the higher.
 * Whoever asked the computer for less motion gets them standing still.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { forceCollide, forceSimulation, type Simulation, type SimulationNodeDatum } from "d3-force"
import type { NormalizedAgent } from "@/lib/leaderboard/types"
import { firstName, moodOf, percent, type Mood } from "./look"

interface Bubble extends SimulationNodeDatum { id: string; r: number; level: number; home: number; phase: number }
/** Lit side, body, rim: the colours of the track, with volume. The letters on them are dark in both themes. */
const BALL: Record<Mood, [string, string, string]> = {
  done: ["#f1fff8", "#9aecc6", "#3dae80"], near: ["#f1fff8", "#9aecc6", "#3dae80"], behind: ["#fffbe6", "#fddf7d", "#d99c25"], help: ["#fff3f2", "#fcbcba", "#d66a6a"],
}
const GAP = 9, EDGE = 14, STEP = 1000 / 60, DRAG_FROM = 6
const radius = (pct: number, small: boolean) => (small ? 34 : 41) + Math.min(pct, 120) * (small ? 0.2 : 0.36)

export function ArenaLiveBubbles({ agents, onOpen }: { agents: NormalizedAgent[]; onOpen: (agent: NormalizedAgent) => void }) {
  const field = useRef<HTMLDivElement>(null), nodes = useRef(new Map<string, Bubble>()), items = useRef(new Map<string, HTMLButtonElement>())
  const physics = useRef<Simulation<Bubble, undefined> | null>(null), held = useRef<{ id: string; x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const node = field.current
    if (!node) return
    const measure = () => setWidth(node.clientWidth || 800)
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const small = width < 640
  // Room for everybody and as much again to float in.
  const height = useMemo(() => Math.round(Math.max(small ? 420 : 440, agents.reduce((sum, agent) => sum + Math.PI * (radius(agent.attainmentPct, small) + GAP) ** 2, 0) / ((small ? 0.6 : 0.52) * Math.max(width, 280)))), [agents, small, width])

  useEffect(() => {
    if (!width) return
    const top = Math.max(...agents.map((agent) => agent.attainmentPct), 1), low = Math.min(...agents.map((agent) => agent.attainmentPct)), known = nodes.current
    // After a quiet refresh everybody goes on from where they float.
    const list = agents.map((agent, index): Bubble => {
      const old = known.get(agent.id), home = width * (0.1 + 0.8 * ((0.3 + index * 0.618) % 1)), r = radius(agent.attainmentPct, small), level = (top - agent.attainmentPct) / Math.max(top - low, 1)
      return old ? Object.assign(old, { r, level, home }) : { id: agent.id, r, level, home, phase: index * 2.4, x: home, y: height * (0.15 + 0.7 * level) }
    })
    nodes.current = new Map(list.map((one) => [one.id, one]))
    const simulation = forceSimulation(list).stop().alphaDecay(0).alpha(0.3).velocityDecay(0.11)
      .force("room", forceCollide<Bubble>((one) => one.r + GAP).strength(0.22).iterations(2))
    physics.current = simulation
    // Still air: everybody keeps a place of their own and bobs about it, each in their own slow time and mostly up and down.
    // One rhythm for all looked like a gust of wind (owner, 2026-12-29).
    const step = (at: number, pull = 0.0022) => {
      for (const one of list) {
        const own = 1 + 0.32 * Math.sin(one.phase * 5.3), beat = (seconds: number, shift: number) => Math.sin((at / 1000) * ((2 * Math.PI) / (seconds * own)) + one.phase * shift)
        const x = one.home + 5 * beat(17, 1.9) + 3 * beat(10.7, 4.1), y = height * (0.2 + 0.6 * one.level) + 16 * beat(8.6, 1) + 5 * beat(5.3, 2.7)
        one.vx = (one.vx ?? 0) + (x - one.x!) * pull; one.vy = (one.vy ?? 0) + (y - one.y!) * pull
      }
      simulation.tick()
      for (const one of list) { one.x = Math.max(one.r + EDGE, Math.min(width - one.r - EDGE, one.x!)); one.y = Math.max(one.r + EDGE, Math.min(height - one.r - EDGE, one.y!)) }
    }
    // Nearer is bigger and throws its shadow farther; the glint looks to the lamp, which hangs over the middle.
    const draw = (at: number) => {
      for (const one of list) {
        const item = items.current.get(one.id)
        if (!item) continue
        const near = Math.sin(at / (2300 + 500 * Math.sin(one.phase * 3.1)) + one.phase * 1.3), lampX = (width / 2 - one.x!) / width, lampY = one.y! / height
        item.style.transform = `translate3d(${(one.x! - one.r).toFixed(1)}px, ${(one.y! - one.r).toFixed(1)}px, 0) scale(${(1 + near * 0.025).toFixed(3)})`
        item.style.setProperty("--lx", `${(38 + lampX * 30).toFixed(1)}%`); item.style.setProperty("--ly", `${(30 - lampY * 12).toFixed(1)}%`)
        item.style.setProperty("--drop", `${(15 + near * 4).toFixed(1)}px`); item.style.setProperty("--side", `${(-lampX * 22).toFixed(1)}px`)
      }
    }
    for (let turn = 0; turn < 900; turn++) step(0, turn < 300 ? 0.01 : undefined)
    draw(0)
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    // Sixty steps a second on any screen; a tab that was away does not catch up.
    let clock = 0, last = 0, owed = 0
    let frame = requestAnimationFrame(function float(at) {
      owed += Math.min(last ? at - last : STEP, 60)
      last = at
      for (; owed >= STEP; owed -= STEP) { clock += STEP; step(clock) }
      draw(clock)
      frame = requestAnimationFrame(float)
    })
    return () => cancelAnimationFrame(frame)
  }, [agents, height, small, width])

  // A finger scrolls the page and opens by a tap; a mouse may also drag.
  const take = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    const one = nodes.current.get(id)
    if (event.pointerType === "touch" || event.button !== 0 || !one) return
    held.current = { id, x: event.clientX, y: event.clientY, dx: one.x! - event.clientX, dy: one.y! - event.clientY, moved: false }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const drag = (event: PointerEvent<HTMLButtonElement>) => {
    const hold = held.current, one = hold && nodes.current.get(hold.id)
    if (!hold || !one || event.buttons === 0) return
    if (!hold.moved && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) < DRAG_FROM) return
    hold.moved = true
    one.fx = Math.max(one.r + EDGE, Math.min(width - one.r - EDGE, event.clientX + hold.dx)); one.fy = Math.max(one.r + EDGE, Math.min(height - one.r - EDGE, event.clientY + hold.dy))
  }
  const release = () => { const one = held.current && nodes.current.get(held.current.id); if (one) { one.fx = null; one.fy = null } }

  return (
    <div ref={field} data-testid="arena-live-bubbles" className="relative overflow-hidden rounded-2xl bg-gradient-to-b from-sky-50 to-orange-50 dark:from-sky-950/40 dark:to-orange-950/30" style={{ height }}>
      {width > 0 && agents.map((agent) => {
        const r = radius(agent.attainmentPct, small), [lit, body, rim] = BALL[moodOf(agent)], by = agent.previousPct == null ? 0 : Math.round(agent.attainmentPct) - Math.round(agent.previousPct)
        return (
          <button
            key={agent.id} type="button" data-person={agent.id} title={agent.name} ref={(node) => { if (node) items.current.set(agent.id, node); else items.current.delete(agent.id) }}
            onPointerDown={(event) => take(event, agent.id)} onPointerMove={drag} onPointerUp={release} onPointerCancel={() => { release(); held.current = null }}
            onClick={() => { const dragged = held.current?.moved; held.current = null; if (!dragged) onOpen(agent) }}
            className="group absolute left-0 top-0 cursor-grab select-none rounded-full will-change-transform hover:z-10 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
            style={{ width: r * 2, height: r * 2 }}
          >
            <span aria-hidden className="absolute inset-x-[12%] bottom-0 h-[34%] rounded-[50%] opacity-45 blur-md" style={{ background: rim, transform: "translate(var(--side, 0px), var(--drop, 15px))" }} />
            <span
              className="relative flex h-full w-full flex-col items-center justify-center rounded-full p-1.5 text-center text-[#1c1a22] transition-[filter] duration-300 group-hover:brightness-105 motion-reduce:transition-none"
              style={{ background: `radial-gradient(circle at var(--lx, 38%) var(--ly, 28%), ${lit} 0%, ${body} 46%, ${body} 62%, ${rim} 108%)`, boxShadow: `inset 0 -${Math.round(r * 0.14)}px ${Math.round(r * 0.3)}px ${rim}66, inset 0 ${Math.round(r * 0.05)}px ${Math.round(r * 0.12)}px #ffffffcc` }}
            >
              <span aria-hidden className="absolute inset-0 overflow-hidden rounded-full"><span className="absolute h-[15%] w-[30%] -translate-x-1/2 -rotate-[18deg] rounded-[50%] bg-white/85 blur-[2px]" style={{ left: "calc(var(--lx, 38%) - 2%)", top: "7%" }} /></span>
              <b className="relative font-extrabold leading-tight tabular-nums" style={{ fontSize: r * 0.38 }}>{percent(agent.attainmentPct)}</b>
              <span className="relative max-w-full truncate text-[13px] font-semibold leading-tight">{firstName(agent.name)}</span>
              {by !== 0 && r >= 52 && <span className="relative text-[13px] leading-tight opacity-75">{by > 0 ? `▲ ${by}` : `▼ ${-by}`}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
