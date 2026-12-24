/**
 * Pictures of private files, a few at a time. The server gives one person no more than eight files at once
 * (`uploads:get` in /api/v1/uploads) and refuses the rest, and a page of thirty tiles asks for thirty: a third of them
 * came back broken (measured 2026-12-23). So a page takes turns — and leaves room for a file the person opens meanwhile.
 */
export const PICTURES_AT_ONCE = 4

let loading = 0
const waiting: Array<() => void> = []

const next = () => {
  while (loading < PICTURES_AT_ONCE && waiting.length > 0) {
    loading += 1
    waiting.shift()!()
  }
}

/** Calls `start` when it is this picture's turn; the returned function ends the turn, or gives up the place in the line. */
export function takePictureTurn(start: () => void): () => void {
  let state: "waiting" | "loading" | "over" = "waiting"
  const turn = () => { state = "loading"; start() }
  waiting.push(turn)
  next()
  return () => {
    if (state === "waiting") waiting.splice(waiting.indexOf(turn), 1)
    else if (state === "loading") loading -= 1
    state = "over"
    next()
  }
}
