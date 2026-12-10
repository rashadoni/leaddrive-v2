/**
 * How tall the inbox reply box may be so the whole composer stays on screen (owner, 2026-12-10, on a
 * laptop: «нет фото и нет кнопки отправить»). The box grows with its text up to its CSS cap, and the
 * conversation above is what gives way — in a short window a long reply plus the comment-answer lines
 * squeezed the conversation to nothing and pushed the row with the send button below the column's edge,
 * where nobody could press it.
 *
 * So the box stops growing at the room that is left: the composer's bottom stays inside the column, and
 * the conversation keeps a few lines of its own. Past that the box scrolls inside, as it already does at
 * its CSS cap. The box keeps about three lines while the conversation gives way; in a window too short
 * even for that, the send row still wins and the box goes down to about one line.
 */

/** What the conversation keeps of its height while the reply box grows: its newest message stays in view. */
export const MIN_THREAD_PX = 120
/** The reply box keeps about three lines: the conversation gives way before it does. */
export const MIN_REPLY_BOX_PX = 76
/** The last resort in a very short window: about one line, so the send row is still in reach. */
export const MIN_REPLY_LINE_PX = 40

export interface ReplyBoxLayout {
  /** The box's height now, as drawn (its text's height, already within its CSS cap). */
  current: number
  /** Where the composer ends and where the conversation column ends, on the same axis. */
  composerBottom: number
  columnBottom: number
  /** The conversation's height now, and whether its messages are cut by it (it has given way). */
  threadHeight: number
  threadSqueezed: boolean
}

/** The height the reply box should have: `current`, or less when the composer would not fit. */
export function replyBoxHeight(layout: ReplyBoxLayout): number {
  const { current } = layout
  // The part of the composer below the column's edge — the send row is there.
  const cut = Math.max(0, layout.composerBottom - layout.columnBottom)
  // The conversation squeezed below its few lines: give it those back too.
  const threadShort = layout.threadSqueezed ? Math.max(0, MIN_THREAD_PX - layout.threadHeight) : 0
  if (cut === 0 && threadShort === 0) return current
  // Everything fits — or the box keeps its three lines and the conversation takes less …
  const preferred = Math.max(current - cut - threadShort, MIN_REPLY_BOX_PX)
  // … but never so much that the composer still runs past the column's bottom.
  const height = Math.min(preferred, current - cut)
  return Math.min(current, Math.max(height, Math.min(current, MIN_REPLY_LINE_PX)))
}
