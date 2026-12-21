"use client"

import { createContext, useContext, useLayoutEffect, type ReactNode } from "react"
import Image from "next/image"
import { Logo } from "@/components/logo"
import { demoBrandText, type DemoBrand } from "@/lib/demo-center/brand"
import { cn } from "@/lib/utils"

const DemoBrandContext = createContext<DemoBrand | null>(null)

/** The partner whose demo is on the page (src/lib/demo-center/brand.ts); null — LeadDrive's own. */
export function useDemoBrand(): DemoBrand | null {
  return useContext(DemoBrandContext)
}

/** What a reader or a screen reader gets besides the text itself. */
const SPOKEN_ATTRIBUTES = ["alt", "aria-label", "title", "placeholder"] as const

/**
 * The page of a partner's demo, with the last net under it: whatever a scene,
 * the product's own messages or a toast writes on the page is read as it lands
 * and said the partner's way. The demo's screens are the product's own
 * components, and any of them may name LeadDrive; asking every one of them to
 * know about partners would hold until the next sentence.
 *
 * Only the characters of a text node change, never the nodes: React keeps its
 * own (a browser's translator, which wraps them, is what breaks it). The
 * observer runs before the browser paints, so nothing flashes. The value of a
 * field is not on the page as text and React writes it back on every render:
 * a scene that shows sample text in a field brands the text itself
 * (ai-agent-scene.tsx).
 */
export function DemoBrandProvider({ brand, children }: { brand: DemoBrand | null; children: ReactNode }) {
  useLayoutEffect(() => {
    if (!brand) return
    const say = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const said = demoBrandText(node.nodeValue ?? "", brand)
        if (said !== node.nodeValue) node.nodeValue = said
        return
      }
      if (!(node instanceof Element) || node instanceof HTMLScriptElement || node instanceof HTMLStyleElement) return
      for (const name of SPOKEN_ATTRIBUTES) {
        const value = node.getAttribute(name)
        if (value === null) continue
        const said = demoBrandText(value, brand)
        if (said !== value) node.setAttribute(name, said)
      }
      node.childNodes.forEach(say)
    }
    say(document.body)
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "childList") change.addedNodes.forEach(say)
        else say(change.target)
      }
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...SPOKEN_ATTRIBUTES] })
    return () => observer.disconnect()
  }, [brand])

  return <DemoBrandContext.Provider value={brand}>{children}</DemoBrandContext.Provider>
}

/** The mark at the top of the demo: the partner's, or LeadDrive's. */
export function DemoLogo({ className, width, height }: { className?: string; width: number; height: number }) {
  const brand = useDemoBrand()
  if (!brand) return <Image src="/logo.svg" alt="LeadDrive CRM" width={width} height={height} priority className={cn("w-auto", className)} />
  return (
    <span className="inline-flex shrink-0 items-center gap-2.5">
      <Image src={brand.logo} alt="" width={height} height={height} priority className={cn("w-auto", className)} />
      <span className="text-lg font-bold tracking-tight text-[#0a2540]">{brand.company}</span>
    </span>
  )
}

/** The mark in the product's dark sidebar: the product under the partner's name. */
export function DemoSidebarLogo({ collapsed = false }: { collapsed?: boolean }) {
  const brand = useDemoBrand()
  if (!brand) return <Logo size="sm" sidebar collapsed={collapsed} />
  return (
    <span className="flex items-center gap-2">
      <Image src={brand.logo} alt={collapsed ? brand.product : ""} width={28} height={28} className="size-7 shrink-0" />
      {collapsed ? null : <span className="text-base font-bold leading-none tracking-tight text-white">{brand.product}</span>}
    </span>
  )
}
