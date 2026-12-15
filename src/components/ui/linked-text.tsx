"use client"

/**
 * Plain text with its addresses as links (lib/text-links.ts): a task's description and its
 * messages (client of Zeytun via the owner, 2026-12-15: «при открытии не бывают гиперссылкой»).
 * The text is shown exactly as written; only the addresses become clickable, and they open in a
 * new tab so the card stays where it was.
 */
import { Fragment } from "react"
import { findTextLinks, TEXT_LINK_CLASSES } from "@/lib/text-links"

export function LinkedText({ text }: { text: string }) {
  const links = findTextLinks(text)
  if (links.length === 0) return <>{text}</>
  const parts: React.ReactNode[] = []
  let from = 0
  links.forEach((link, index) => {
    if (link.start > from) parts.push(<Fragment key={`t${index}`}>{text.slice(from, link.start)}</Fragment>)
    const mail = link.href.startsWith("mailto:")
    parts.push(
      <a
        key={`a${index}`}
        href={link.href}
        {...(mail ? {} : { target: "_blank", rel: "noopener noreferrer" })}
        data-testid="text-link"
        className={TEXT_LINK_CLASSES}
      >
        {link.text}
      </a>,
    )
    from = link.end
  })
  if (from < text.length) parts.push(<Fragment key="tail">{text.slice(from)}</Fragment>)
  return <>{parts}</>
}
