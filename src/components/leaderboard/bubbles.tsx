"use client"

/**
 * The same percents as living bubbles (owner, 2026-12-29: «для интерактивности… с таким же спокойным фоном и такими же
 * цветами»): they float, make room for one another and can be dragged; the closer to the target, the bigger and the higher.
 * Whoever asked the computer for less motion gets them standing still.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react"
import { forceCollide, forceSimulation, forceX, forceY, type Simulation, type SimulationNodeDatum } from "d3-force"
import { cn } from "@/lib/utils"
import type { NormalizedAgent } from "@/lib/leaderboard/types"
import { firstName, moodOf, percent, TONE } from "./look"

interface Bubble extends SimulationNodeDatum { id: string; r: number; level: number; home: number; phase: number }
const GAP = 5, DRAG_FROM = 6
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
    const simulation = forceSimulation(list).stop().alphaDecay(0).alpha(0.3).velocityDecay(0.35)
      .force("room", forceCollide<Bubble>((one) => one.r + GAP).strength(0.7).iterations(3))
      .force("x", forceX<Bubble>((one) => one.home).strength(0.03)).force("y", forceY<Bubble>((one) => height * (0.2 + 0.6 * one.level)).strength(0.045))
    physics.current = simulation
    const step = () => {
      simulation.tick()
      for (const one of list) { one.x = Math.max(one.r + 4, Math.min(width - one.r - 4, one.x!)); one.y = Math.max(one.r + 4, Math.min(height - one.r - 4, one.y!)) }
    }
    const draw = () => { for (const one of list) { const item = items.current.get(one.id); if (item) item.style.transform = `translate(${(one.x! - one.r).toFixed(1)}px, ${(one.y! - one.r).toFixed(1)}px)` } }
    for (let turn = 0; turn < 160; turn++) step()
    draw()
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
    let frame = requestAnimationFrame(function float(at) {
      for (const one of list) { one.vx! += Math.cos(at / 1900 + one.phase) * 0.17; one.vy! += Math.sin(at / 2300 + one.phase * 1.7) * 0.17 }
      step(); draw()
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
    one.fx = Math.max(one.r + 4, Math.min(width - one.r - 4, event.clientX + hold.dx)); one.fy = Math.max(one.r + 4, Math.min(height - one.r - 4, event.clientY + hold.dy))
  }
  const release = () => { const one = held.current && nodes.current.get(held.current.id); if (one) { one.fx = null; one.fy = null } }

  return (
    <div ref={field} data-testid="arena-live-bubbles" className="relative overflow-hidden rounded-2xl bg-gradient-to-b from-sky-50 to-orange-50 dark:from-sky-950/40 dark:to-orange-950/30" style={{ height }}>
      {width > 0 && agents.map((agent) => {
        const r = radius(agent.attainmentPct, small), by = agent.previousPct == null ? 0 : Math.round(agent.attainmentPct) - Math.round(agent.previousPct)
        return (
          <button
            key={agent.id} type="button" data-person={agent.id} title={agent.name} ref={(node) => { if (node) items.current.set(agent.id, node); else items.current.delete(agent.id) }}
            onPointerDown={(event) => take(event, agent.id)} onPointerMove={drag} onPointerUp={release} onPointerCancel={() => { release(); held.current = null }}
            onClick={() => { const dragged = held.current?.moved; held.current = null; if (!dragged) onOpen(agent) }}
            className="group absolute left-0 top-0 cursor-grab select-none rounded-full will-change-transform hover:z-10 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
            style={{ width: r * 2, height: r * 2 }}
          >
            <span className={cn("flex h-full w-full flex-col items-center justify-center rounded-full border-[3px] border-white p-1.5 text-center shadow-[0_6px_18px_#7a5a4022] transition-transform duration-300 group-hover:scale-[1.07] motion-reduce:transition-none dark:border-neutral-800", TONE[moodOf(agent)].fill)}>
              <b className="font-extrabold leading-tight tabular-nums" style={{ fontSize: r * 0.38 }}>{percent(agent.attainmentPct)}</b>
              <span className="max-w-full truncate text-[13px] font-semibold leading-tight">{firstName(agent.name)}</span>
              {by !== 0 && r >= 52 && <span className="text-[13px] leading-tight opacity-75">{by > 0 ? `▲ ${by}` : `▼ ${-by}`}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
