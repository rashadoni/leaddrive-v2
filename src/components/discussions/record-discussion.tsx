"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useSearchParams } from "next/navigation"
import { useSession } from "next-auth/react"
import { useTranslations } from "next-intl"
import { MessageCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import { DISCUSSION_PARAM, type DiscussionRecord } from "@/lib/discussions/model"
import { DiscussionPanel } from "./discussion-panel"
import { useDiscussion } from "./use-discussion"

/** Where the panel is drawn: beside the page, in the dashboard's own row (src/app/(dashboard)/layout.tsx). */
export const SIDE_PANEL_ID = "dashboard-side-panel"
const PANEL_WIDTH = 420
/** The card keeps at least this much beside the panel; with less the panel lies over it. */
const CARD_MIN_WIDTH = 700
const PHONE_WIDTH = 640

export type PanelPlace = "beside" | "over" | "full"

/** Beside the card when both fit, over it when they do not, the whole screen on a phone. */
export function panelPlace(windowWidth: number, workspaceWidth: number): PanelPlace {
  if (windowWidth < PHONE_WIDTH) return "full"
  return workspaceWidth - PANEL_WIDTH >= CARD_MIN_WIDTH ? "beside" : "over"
}

/** Measured before the panel is drawn, so it never shows in one place and jumps to another. */
function placeNow(host: HTMLElement | null): PanelPlace {
  const workspace = host?.previousElementSibling
  const menu = workspace instanceof HTMLElement ? workspace.offsetLeft : 0
  return panelPlace(window.innerWidth, (host?.parentElement?.clientWidth ?? window.innerWidth) - menu)
}

/**
 * «Müzakirə» in a card's header: the button with its number — orange when colleagues wrote something new, quiet
 * otherwise — and the panel it opens. One line in a page: `<RecordDiscussion record="deal" recordId={id} title={name} />`.
 * `?talk=<message>` (a notification) opens the panel on that message.
 */
export function RecordDiscussion({ record, recordId, title, size = "sm", className }: {
  record: DiscussionRecord
  recordId: string
  title: string
  /** As the buttons it stands among. */
  size?: "sm" | "default"
  className?: string
}) {
  const t = useTranslations("discussion")
  const { data: session } = useSession()
  const role = session?.user?.role
  // What the staff say to each other is not for an outside reviewer; the server refuses too.
  const enabled = Boolean(recordId) && role !== "reviewer"
  const [open, setOpen] = useState(false)
  const [focus, setFocus] = useState<{ messageId: string | null; at: number }>({ messageId: null, at: 0 })
  const [host, setHost] = useState<HTMLElement | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const discussion = useDiscussion(record, recordId, open, enabled)
  const [place, setPlace] = useState<PanelPlace>("over")
  const { load } = discussion

  useEffect(() => {
    if (!open) return
    const measure = () => setPlace(placeNow(host))
    window.addEventListener("resize", measure)
    // The menu opens and folds without the window changing.
    const workspace = host?.previousElementSibling
    const observer = typeof ResizeObserver === "undefined" || !workspace ? null : new ResizeObserver(measure)
    if (workspace) observer?.observe(workspace)
    return () => { window.removeEventListener("resize", measure); observer?.disconnect() }
  }, [host, open])

  const show = useCallback((messageId: string | null) => {
    const target = document.getElementById(SIDE_PANEL_ID)
    setHost(target)
    setPlace(placeNow(target))
    setFocus({ messageId, at: Date.now() })
    setOpen(true)
    // Opened before, the panel still holds what it read then: it goes to the message once that one has come.
    void load(messageId).then(() => {
      if (messageId) setFocus((now) => (now.messageId === messageId ? { messageId, at: now.at + 1 } : now))
    })
  }, [load])
  const close = useCallback(() => {
    setOpen(false)
    button.current?.focus()
  }, [])

  const asked = useSearchParams()?.get(DISCUSSION_PARAM) ?? null
  useEffect(() => {
    if (!asked || !enabled) return
    // Taken out of the address: the same notification pressed again opens the panel again, and a refresh does not.
    const url = new URL(window.location.href)
    url.searchParams.delete(DISCUSSION_PARAM)
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`)
    show(asked === "open" ? null : asked)
  }, [asked, enabled, show])

  if (!enabled) return null
  const { summary } = discussion
  const unread = open ? 0 : summary?.unread ?? 0
  const total = summary?.total ?? 0
  return (
    <>
      <Hint text={t(`buttonHint.${record}`)}>
        <Button
          ref={button}
          variant="outline"
          size={size}
          data-testid="discussion-open"
          aria-expanded={open}
          onClick={() => (open ? close() : show(null))}
          className={cn("h-9 gap-1.5", open && "border-primary ring-1 ring-inset ring-primary", className)}
        >
          <MessageCircle className="h-4 w-4" /> {t("title")}
          {unread > 0 ? (
            <span data-testid="discussion-unread" aria-label={t("unread", { count: unread })} className="inline-grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs font-bold text-white">{unread > 99 ? "99+" : unread}</span>
          ) : total > 0 ? (
            <span data-testid="discussion-total" className="inline-grid h-5 min-w-5 place-items-center rounded-full bg-muted px-1.5 text-xs font-semibold text-muted-foreground">{total > 99 ? "99+" : total}</span>
          ) : null}
        </Button>
      </Hint>
      {/* Closed, the panel stays where it is, hidden: a half-written message waits in it. */}
      {focus.at > 0 && createPortal(
        <DiscussionPanel record={record} title={title} place={place} open={open} focus={focus} discussion={discussion} onClose={close} />,
        host ?? document.body,
      )}
    </>
  )
}
