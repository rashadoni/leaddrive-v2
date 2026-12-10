/**
 * How tall the inbox reply box may be so the composer's send row stays inside the conversation column
 * (owner, 2026-12-10: «нет кнопки отправить» on a laptop). The rule alone; the page wiring is checked in
 * inbox-reply-box-grows-ui.test.ts.
 */
import { describe, expect, it } from "vitest"
import { MIN_REPLY_BOX_PX, MIN_REPLY_LINE_PX, MIN_THREAD_PX, replyBoxHeight } from "@/lib/inbox/reply-box-fit"

const fits = { composerBottom: 580, columnBottom: 600, threadHeight: 300, threadSqueezed: true }

describe("replyBoxHeight", () => {
  it("leaves the box as its text wants when the composer fits and the conversation has room", () => {
    expect(replyBoxHeight({ current: 200, ...fits })).toBe(200)
  })

  it("takes back what runs past the column's bottom", () => {
    expect(replyBoxHeight({ current: 300, ...fits, composerBottom: 680 })).toBe(220)
  })

  it("gives the squeezed conversation its few lines back too", () => {
    expect(replyBoxHeight({ current: 300, ...fits, composerBottom: 650, threadHeight: 0 })).toBe(300 - 50 - MIN_THREAD_PX)
  })

  it("does not count a short conversation as squeezed when all of it is in view", () => {
    expect(replyBoxHeight({ current: 200, ...fits, threadHeight: 40, threadSqueezed: false })).toBe(200)
  })

  it("keeps three lines of the box while the conversation can give way", () => {
    // 300 − 120 run past − 120 for the conversation = 60: the box keeps 76, the conversation gets 104.
    expect(replyBoxHeight({ current: 300, ...fits, composerBottom: 720, threadHeight: 0 })).toBe(MIN_REPLY_BOX_PX)
  })

  it("in a window too short even for that, the send row wins: the box goes down to one line", () => {
    expect(replyBoxHeight({ current: 300, ...fits, composerBottom: 856, threadHeight: 0 })).toBe(44)
    expect(replyBoxHeight({ current: 300, ...fits, composerBottom: 1000, threadHeight: 0 })).toBe(MIN_REPLY_LINE_PX)
  })

  it("never makes the box taller than its text", () => {
    expect(replyBoxHeight({ current: 38, ...fits, composerBottom: 1000, threadHeight: 0 })).toBe(38)
  })
})
