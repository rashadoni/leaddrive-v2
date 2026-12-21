"use client"

/**
 * «Уйти без сохранения?» — one guard for the contract screens a person types a lot into: the template
 * page (where it was written, owner 2026-12-03), a price protocol or an act, an amendment and the
 * «Новый договор» steps (audit 2026-12-05). Any link of this site asks first; a closed or reloaded tab
 * gets the browser's own question. Navigation the screen does itself (after «Сохранить», «Создать») is
 * `router.push` and is not asked about.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { ConfirmDialog } from "@/components/delete-confirm-dialog"

export interface LeaveGuard {
  /** Where the person was going when they were stopped; null — nobody is leaving. */
  leaveTo: string | null
  stay: () => void
  /** Leaves for `leaveTo` without another question. */
  leave: () => void
}

export function useLeaveGuard(dirty: boolean | (() => boolean)): LeaveGuard {
  const router = useRouter()
  const [leaveTo, setLeaveTo] = useState<string | null>(null)
  const read = useRef(dirty)
  // the person said «leave»: neither the click that follows nor the tab's own question stops them again
  const released = useRef(false)
  useEffect(() => {
    read.current = dirty
  })

  useEffect(() => {
    const isDirty = () => {
      if (released.current) return false
      const value = read.current
      return typeof value === "function" ? value() : value
    }
    const onUnload = (e: BeforeUnloadEvent) => {
      if (!isDirty()) return
      e.preventDefault()
      e.returnValue = ""
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return
      const url = new URL(link.href, window.location.href)
      if (url.origin !== window.location.origin) return
      if (url.pathname === window.location.pathname && url.search === window.location.search) return
      if (!isDirty()) return
      e.preventDefault()
      e.stopPropagation()
      setLeaveTo(`${url.pathname}${url.search}${url.hash}`)
    }
    window.addEventListener("beforeunload", onUnload)
    document.addEventListener("click", onClick, true)
    return () => {
      window.removeEventListener("beforeunload", onUnload)
      document.removeEventListener("click", onClick, true)
    }
  }, [])

  const stay = useCallback(() => setLeaveTo(null), [])
  const leave = useCallback(() => {
    const to = leaveTo
    released.current = true
    setLeaveTo(null)
    if (to) router.push(to)
  }, [leaveTo, router])
  return { leaveTo, stay, leave }
}

/** The question itself; a screen with its own words passes them, the rest use the contracts' common ones. */
export function LeaveGuardDialog({
  guard,
  title,
  description,
  confirmLabel,
}: {
  guard: LeaveGuard
  title?: string
  description?: string
  confirmLabel?: string
}) {
  const t = useTranslations("contracts")
  return (
    <ConfirmDialog
      open={guard.leaveTo !== null}
      onOpenChange={(open) => !open && guard.stay()}
      title={title ?? t("leaveTitle")}
      description={description ?? t("leaveBody")}
      confirmLabel={confirmLabel ?? t("leaveConfirm")}
      onConfirm={async () => guard.leave()}
    />
  )
}
