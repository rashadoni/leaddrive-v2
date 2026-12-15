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
import { SIDE_PANEL_ID, placeNow, type PanelPlace } from "@/components/side-panel"
import { ActionTile } from "@/components/record-actions/record-actions"
import type { NewFeature } from "@/lib/new-features"
import { DiscussionPanel } from "./discussion-panel"
import { useDiscussion } from "./use-discussion"

/**
 * «Müzakirə» in a card's header: the button with its number — orange when colleagues wrote something new, quiet
 * otherwise — and the panel it opens. One line in a page: `<RecordDiscussion record="deal" recordId={id} title={name} />`.
 * `?talk=<message>` (a notification) opens the panel on that message.
 */
export function RecordDiscussion({ record, recordId, title, size = "sm", className, look = "button", feature }: {
  record: DiscussionRecord
  recordId: string
  title: string
  /** As the buttons it stands among. */
  size?: "sm" | "default"
  className?: string
  /** «tile» — a big tile among a card's actions (src/components/record-actions), with a line of what it is. */
  look?: "button" | "tile"
  /** «Yeni» on the tile while the feature is new (src/lib/new-features.ts). */
  feature?: NewFeature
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
  const toggle = () => (open ? close() : show(null))
  return (
    <>
      {look === "tile" ? (
        <ActionTile
          ref={button}
          testId="discussion-open"
          icon={<MessageCircle />}
          tint="orange"
          title={t("title")}
          sub={t(`tileSub.${record}`)}
          hint={t(`buttonHint.${record}`)}
          feature={feature}
          active={open}
          ariaExpanded={open}
          onClick={toggle}
          className={className}
          badge={unread > 0
            ? { value: unread, tone: "new", label: t("unread", { count: unread }), testId: "discussion-unread" }
            : total > 0 ? { value: total, tone: "count", testId: "discussion-total" } : undefined}
        />
      ) : (
      <Hint text={t(`buttonHint.${record}`)}>
        <Button
          ref={button}
          variant="outline"
          size={size}
          data-testid="discussion-open"
          aria-expanded={open}
          onClick={toggle}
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
      )}
      {/* Closed, the panel stays where it is, hidden: a half-written message waits in it. */}
      {focus.at > 0 && createPortal(
        <DiscussionPanel record={record} title={title} place={place} open={open} focus={focus} discussion={discussion} onClose={close} />,
        host ?? document.body,
      )}
    </>
  )
}
