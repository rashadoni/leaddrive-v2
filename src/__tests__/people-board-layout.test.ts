// @vitest-environment jsdom
/**
 * «Operatorlar»: the table lays itself out by its own width (found 2026-12-22 while filming the help videos).
 *
 * The columns used to appear by the WINDOW's width (`md:`), and the chosen operator's card stood beside the table
 * from 1024 px of the window (`lg:`). The table itself was then 300–556 px wide on every laptop up to 1440 px with
 * the menu open: six columns of 52 px, «+30» standing on the next column, the heading «Keyfiyyət siyahısı» on
 * «Çətin zənglər», names cut to «Nigar Səf…» — in all three languages. A browser measured 268 such places over
 * five window widths; with the layout below it measures none.
 *
 * jsdom draws nothing, so this file does the arithmetic the browser does, on the classes the component really
 * renders: where the columns appear they fit, every line stands under the heading, the card stands beside the
 * table only where the table keeps its columns, and each column is at least as wide as the longest word it has to
 * show. The words' widths are the browser's own (Chromium, the dashboard's font), written down in DRAWN: a heading
 * reworded in `messages/*.json` fails here until its new words are measured too.
 */
import { act, createElement, type ComponentProps } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { PeopleBoard } from "@/components/call-quality/people-board"
import az from "../../messages/az.json"
import ru from "../../messages/ru.json"
import en from "../../messages/en.json"

/**
 * How wide the page's font draws each word, in px, rounded up: headings at 12 px, «too few calls» at 14 px.
 * Measured 2026-12-22 in Chromium on the built app (a `whitespace-nowrap` span of class `text-xs` / `text-sm`
 * inside the table, `getBoundingClientRect().width`).
 */
const DRAWN: { head: Record<string, number>; value: Record<string, number> } = {
  head: {
    Zəng: 31, Keyfiyyət: 55, siyahısı: 43, Çətin: 33, zənglər: 45, Narazı: 37, ayrılan: 37, Xilas: 27, edib: 28, Söz: 24, kəsmə: 41, "/": 5, zəng: 30,
    Звонки: 43, "Чек-лист": 54, Трудные: 50, звонки: 41, Ушли: 33, недовольными: 89, Спасено: 49, Перебиваний: 80, на: 15, звонок: 41,
    Calls: 30, Checklist: 58, Difficult: 47, calls: 28, Left: 24, dissatisfied: 73, Saved: 38, Interruptions: 77, per: 20, call: 21,
  },
  value: { zəng: 32, azdır: 32, мало: 36, звонков: 56, few: 25, calls: 29 },
}
/** The widest value a column shows, in px: «3000» calls (a period reads at most 3 000), «100% −100», «99,9». */
const WIDEST_VALUE = { calls: 35, mark: 42 + 6 + 26, share: 42, saved: 35, decimal: 28 }

const REM = 16
const CARD_PADDING = 2 * 16 // the table card's p-4
const CARD_BESIDE = 340

const row = (key: string, name: string | null, over: Record<string, unknown> = {}) => ({
  key, name, calls: 7, checkedCalls: 6, yes: 27, no: 1, share: 96, enough: true, difficultShare: 86, leftUpsetShare: 14, saved: 2, abusive: 0,
  interruptionsPerCall: 0.9, disputes: { open: 0, accepted: 0, declined: 0 }, ...over,
})
const card = (key: string) => ({ key, strengths: [], workOn: [], signals: [], interruptions: null, ownCall: null, examples: [] })
const PEOPLE = {
  days: 30, whole: true, mine: "u-rauf", capped: false,
  rows: [
    row("u-aysel", "Aysel Həsənova"),
    row("u-rauf", "Rauf Qasımov", { share: 33 }),
    row("ai", null, { share: null, enough: false, interruptionsPerCall: null }),
    row("unknown", null, { share: null, enough: false, checkedCalls: 0 }),
  ],
  team: { calls: 14, share: 67, enough: true, difficultShare: 79, leftUpsetShare: 7, saved: 2, interruptionsPerCall: 1.2 },
  examples: [], disputesOpen: 0, disputes: [],
  cards: { "u-aysel": card("u-aysel"), "u-rauf": card("u-rauf"), ai: card("ai"), unknown: card("unknown") },
}

/** `@[680px]:grid-cols-[minmax(10rem,2.4fr)_…]` → from which width, and each column's least width in px. */
function columnsOf(element: Element): { from: number; template: string; least: number[]; gap: number } {
  const classes = [...element.classList]
  const rule = classes.find((name) => /^@\[\d+px\]:grid-cols-\[minmax/.test(name))
  if (!rule) throw new Error(`no column template on ${element.getAttribute("data-testid")}: ${element.className}`)
  const from = Number(/^@\[(\d+)px\]/.exec(rule)![1])
  const template = rule.slice(rule.indexOf("[", 2) + 1, -1)
  const least = template.split("_").map((track) => {
    const rem = /^minmax\(([\d.]+)rem,[\d.]+fr\)$/.exec(track)
    if (!rem) throw new Error(`a column that is not minmax(<rem>,<fr>): ${track}`)
    return Number(rem[1]) * REM
  })
  const gapRule = classes.find((name) => name.startsWith(`@[${from}px]:gap-`))
  if (!gapRule) throw new Error(`no gap beside the columns on ${element.getAttribute("data-testid")}`)
  return { from, template, least, gap: Number(gapRule.split("gap-")[1]) * 4 }
}

describe("«Operatorlar»: the table fits the room it really has", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: PEOPLE }) })))
    await act(async () => {
      root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az, children: createElement(PeopleBoard, { days: 30 }) } as ComponentProps<typeof NextIntlClientProvider>))
    })
    await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve() })
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  const byTest = (id: string) => container.querySelector(`[data-testid="${id}"]`) as HTMLElement
  const lines = () => [...container.querySelectorAll('[data-testid^="people-row-"], [data-testid="people-team"]')] as HTMLElement[]

  it("is laid out by the width of the table and of the board, never of the window", () => {
    expect([...byTest("people-board").classList]).toContain("@container")
    expect([...byTest("people-table").classList]).toContain("@container")
    // Everything that takes part in the layout: the two-column frame, the table, its heading and lines with their
    // cells, the card's place and the block under the table.
    const laidOut = [byTest("people-layout"), byTest("people-table"), byTest("people-head"), byTest("people-fair"), container.querySelector("aside")!, ...lines(), ...lines().flatMap((line) => [...line.querySelectorAll("*")])]
    const byWindow = laidOut.flatMap((element) => [...element.classList].filter((name) => /^(sm|md|lg|xl|2xl|max-(sm|md|lg|xl)):/.test(name)))
    expect(byWindow).toEqual([])
  })

  it("stands every line under the heading: one column template for all of them", () => {
    const head = columnsOf(byTest("people-head"))
    expect(lines()).toHaveLength(5)
    for (const line of lines()) expect(columnsOf(line)).toEqual(head)
    // Seven columns: the name and the six figures.
    expect(head.least).toHaveLength(7)
    // A line is as wide as the heading: the row's button used to be 16 px narrower, and its columns stood aside.
    for (const line of lines()) {
      const classes = [...line.classList]
      expect(classes).toContain("-mx-2")
      expect(classes).toContain("px-2")
      if (line.tagName === "BUTTON") expect(classes).toContain("w-[calc(100%+1rem)]")
    }
  })

  it("shows the columns only where all of them fit, with room for a name", () => {
    const { from, least, gap } = columnsOf(byTest("people-head"))
    expect([...byTest("people-table").classList]).toContain("p-4")
    const needed = least.reduce((sum, width) => sum + width, 0) + gap * (least.length - 1) + CARD_PADDING
    expect(needed).toBeLessThanOrEqual(from)
    // The name: a 32 px picture, a 10 px gap and at least «Nigar Səfərova» (100 px) beside them.
    expect(least[0]).toBeGreaterThanOrEqual(32 + 10 + 100)
    // Below that width the heading is not shown and each figure carries its own heading instead.
    expect([...byTest("people-head").classList]).toEqual(expect.arrayContaining(["hidden", `@[${from}px]:grid`]))
    for (const line of lines()) {
      const cells = [...line.children].slice(1)
      expect(cells).toHaveLength(6)
      for (const cell of cells) expect([...cell.children[0].classList]).toContain(`@[${from}px]:hidden`)
    }
  })

  it("writes the narrower layouts in px too, so that the columns' rule comes last and wins", () => {
    // Tailwind orders container rules by size only within one unit: with `@md:grid-cols-2` (rem) beside
    // `@[680px]:grid-cols-[…]` the two-column rule came later in the stylesheet and held at every width.
    const { from } = columnsOf(byTest("people-head"))
    for (const line of lines()) {
      const widths = [...line.classList].filter((name) => name.startsWith("@"))
      expect(widths.filter((name) => !/^@\[\d+px\]:/.test(name))).toEqual([])
      const pairs = widths.find((name) => /^@\[\d+px\]:grid-cols-2$/.test(name))
      expect(pairs).toBeDefined()
      expect(Number(/\d+/.exec(pairs!)![0])).toBeLessThan(from)
    }
  })

  it("puts the operator's card beside the table only where the table keeps its columns", () => {
    const { from } = columnsOf(byTest("people-head"))
    const frame = [...byTest("people-layout").classList]
    const beside = frame.find((name) => /^@\[\d+px\]:grid-cols-\[minmax\(0,1fr\)_\d+px\]$/.test(name))
    expect(beside).toBeDefined()
    const [boardFrom, cardWidth] = [...beside!.matchAll(/(\d+)px/g)].map((match) => Number(match[1]))
    expect(cardWidth).toBe(CARD_BESIDE)
    expect(frame).toContain("gap-4")
    expect(boardFrom - cardWidth - 16).toBeGreaterThanOrEqual(from)
    // The card and the two blocks of the first column take their places at the same width.
    expect([...container.querySelector("aside")!.classList]).toEqual(expect.arrayContaining([`@[${boardFrom}px]:col-start-2`, `@[${boardFrom}px]:row-start-1`]))
    expect([...byTest("people-table").classList]).toContain(`@[${boardFrom}px]:col-start-1`)
    expect([...byTest("people-fair").classList]).toContain(`@[${boardFrom}px]:col-start-1`)
  })

  it("makes each column at least as wide as the longest word it shows, in az, ru and en", () => {
    const { least } = columnsOf(byTest("people-head"))
    const headings = ["colCalls", "colChecklist", "colDifficult", "colLeftUpset", "colSaved", "colInterruptions"] as const
    const values = [WIDEST_VALUE.calls, WIDEST_VALUE.mark, WIDEST_VALUE.share, WIDEST_VALUE.share, WIDEST_VALUE.saved, WIDEST_VALUE.decimal]
    for (const [language, messages] of [["az", az], ["ru", ru], ["en", en]] as const) {
      const people = messages.slice2.callQuality.people
      headings.forEach((key, index) => {
        for (const word of people[key].split(/\s+/)) {
          // A word nobody measured: draw it in a browser and write its width into DRAWN.head.
          expect(DRAWN.head[word], `${language} ${key}: «${word}» has no measured width`).toBeTypeOf("number")
          expect(DRAWN.head[word], `${language} ${key}: «${word}» is wider than its column`).toBeLessThanOrEqual(least[index + 1])
        }
        expect(values[index]).toBeLessThanOrEqual(least[index + 1])
      })
      // «Too few calls» stands in the checklist's column and wraps by words.
      for (const word of people.fewCalls.split(/\s+/)) {
        expect(DRAWN.value[word], `${language} fewCalls: «${word}» has no measured width`).toBeTypeOf("number")
        expect(DRAWN.value[word]).toBeLessThanOrEqual(least[2])
      }
    }
  })

  it("keeps a name whole and the mark in one piece", () => {
    const aysel = byTest("people-row-u-aysel")
    const name = [...aysel.querySelectorAll("span")].find((span) => span.textContent === "Aysel Həsənova")!
    // The whole name on as many lines as it needs — not «Aysel Həs…».
    expect([...name.classList]).not.toContain("truncate")
    expect([...name.classList].some((cls) => cls.startsWith("line-clamp"))).toBe(false)
    expect([...name.classList]).toContain("break-words")
    // «96% +29» does not break between the mark and how far it stands from the team's.
    const mark = [...aysel.querySelectorAll("span")].find((span) => span.textContent === "96%+29")!
    expect([...mark.classList]).toContain("whitespace-nowrap")
  })
})
