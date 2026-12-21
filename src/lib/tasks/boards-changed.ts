/**
 * A board was copied, put in «Архив» or brought back: the side menu reads the
 * boards again at once instead of waiting for its 30-second re-read
 * (sidebar-board-tree.tsx), so the menu never offers a board that just left it.
 */
export const BOARDS_CHANGED_EVENT = "leaddrive:boards-changed"

export function announceBoardsChanged(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BOARDS_CHANGED_EVENT))
}
