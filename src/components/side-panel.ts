"use client"

/**
 * The panel that stands beside a page: «Müzakirə» of a deal, the card of a client in «Müştərilər». Its place is
 * the dashboard's own row (src/app/(dashboard)/layout.tsx): the page gives way to it, or it lies over the page
 * when they do not both fit, or takes the whole screen on a phone.
 */
import { useCallback, useSyncExternalStore } from "react"

export const SIDE_PANEL_ID = "dashboard-side-panel"
const PANEL_WIDTH = 420
/** A page keeps at least this much beside the panel; with less the panel lies over it. */
const PAGE_MIN_WIDTH = 700
const PHONE_WIDTH = 640

export type PanelPlace = "beside" | "over" | "full"

export function panelPlace(windowWidth: number, workspaceWidth: number, pageMinWidth = PAGE_MIN_WIDTH): PanelPlace {
  if (windowWidth < PHONE_WIDTH) return "full"
  return workspaceWidth - PANEL_WIDTH >= pageMinWidth ? "beside" : "over"
}

/** Measured before the panel is drawn, so it never shows in one place and jumps to another. */
export function placeNow(host: HTMLElement | null, pageMinWidth?: number): PanelPlace {
  const workspace = host?.previousElementSibling
  const menu = workspace instanceof HTMLElement ? workspace.offsetLeft : 0
  return panelPlace(window.innerWidth, (host?.parentElement?.clientWidth ?? window.innerWidth) - menu, pageMinWidth)
}

/** Where an open panel stands now; null while it is closed. Follows the window and the menu, which folds without it. */
export function usePanelPlace(open: boolean, pageMinWidth?: number): PanelPlace | null {
  const subscribe = useCallback((changed: () => void) => {
    if (!open) return () => {}
    const workspace = document.getElementById(SIDE_PANEL_ID)?.previousElementSibling
    const observer = typeof ResizeObserver === "undefined" || !workspace ? null : new ResizeObserver(changed)
    window.addEventListener("resize", changed)
    if (workspace) observer?.observe(workspace)
    return () => { window.removeEventListener("resize", changed); observer?.disconnect() }
  }, [open])
  return useSyncExternalStore(subscribe, () => open ? placeNow(document.getElementById(SIDE_PANEL_ID), pageMinWidth) : null, () => null)
}

export const PANEL_FRAME: Record<PanelPlace, string> = {
  beside: "relative h-full w-[420px]",
  over: "absolute inset-y-0 right-0 z-40 w-[420px] max-w-full shadow-[-12px_0_40px_rgba(15,27,45,0.18)]",
  full: "fixed inset-0 z-50 h-dvh border-0 shadow-none",
}
