// @vitest-environment jsdom
/**
 * «Şəhər və ya rayon» on «Müştərilər» and «Müəssisələr» (owner 2026-12-25: not
 * typed by hand, a choice from the districts there are, with the whole list of
 * regions). The real field in jsdom, in Azerbaijani.
 */
import { readFileSync } from "node:fs"
import { act, createElement, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { MtmFilterAreaField } from "@/components/mtm/filter-bar"
import type { AreaFacets } from "@/lib/mtm/az-areas"

;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const az = JSON.parse(readFileSync("messages/az.json", "utf8"))

let root: Root, container: HTMLDivElement
let chosen: string[]

function Field({ facets, start = "" }: { facets: AreaFacets; start?: string }) {
  const [value, setValue] = useState(start)
  return createElement(MtmFilterAreaField, {
    testId: "area", label: "Şəhər və ya rayon", value, facets, allLabel: "Hamısı", clearLabel: "Təmizlə",
    onChange: (next: string) => { chosen.push(next); setValue(next) },
  })
}

async function show(facets: AreaFacets, start?: string) {
  await act(async () => {
    root.render(createElement(NextIntlClientProvider, { locale: "az", messages: az }, createElement(Field, { facets, start })))
  })
}
const trigger = () => container.querySelector<HTMLButtonElement>('[data-testid="area"]')!
const options = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].map((option) => option.textContent?.trim())
const headings = () => [...document.querySelectorAll('[role="listbox"] li[role="presentation"]')].map((heading) => heading.textContent)
async function open() { await act(async () => { trigger().click() }) }
async function type(text: string) {
  const input = document.querySelector<HTMLInputElement>('[data-testid="area-search"]')!
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
    setter.call(input, text)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

beforeEach(() => {
  chosen = []
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  document.body.innerHTML = ""
})

describe("the «Şəhər və ya rayon» field", () => {
  it("is a choice, not a box to type in: the clients' districts first, then every district", async () => {
    await show({ known: ["Bakı", "Yasamal", "Quba"], other: ["Bakıxanov"] })
    expect(container.querySelector('input[type="text"]')).toBeNull()
    expect(trigger().textContent).toContain("Hamısı")
    await open()
    expect(headings()).toEqual(["Siyahınızda var", "Digər rayon və şəhərlər"])
    const all = options()
    expect(all.slice(0, 5)).toEqual(["Hamısı", "Bakı", "YasamalBakı", "Quba", "Bakıxanov"])
    expect(all).toContain("ŞərurNaxçıvan")
    expect(all).toContain("Zərdab")
  })

  it("narrows by what is typed, with or without the Azerbaijani letters, or in Russian", async () => {
    await show({ known: [], other: [] })
    await open()
    expect(headings()).toEqual(["Bütün rayon və şəhərlər"])
    await type("xetai")
    expect(options()).toEqual(["XətaiBakı"])
    await type("Ясамал")
    expect(options()).toEqual(["YasamalBakı"])
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')][0].click() })
    expect(chosen).toEqual(["Yasamal"])
    expect(trigger().textContent).toContain("Yasamal · Bakı")
  })

  it("still looks for a place the list does not hold, as written", async () => {
    await show({ known: [], other: [] })
    await open()
    await type("Mərdəkan")
    expect(options()).toEqual(["«Mərdəkan» — yazıldığı kimi axtar"])
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')][0].click() })
    expect(chosen).toEqual(["Mərdəkan"])
  })

  it("shows a value from a saved link and clears it", async () => {
    await show({ known: [], other: [] }, "Nəsimi")
    expect(trigger().textContent).toContain("Nəsimi · Bakı")
    await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Şəhər və ya rayon: Təmizlə"]')!.click() })
    expect(chosen).toEqual([""])
    expect(trigger().textContent).toContain("Hamısı")
  })
})
