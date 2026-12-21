"use client"

/**
 * What is missing or wrong is said at the field itself (owner 2026-12-09: «нужно внимание было прямо на той строке
 * или ячейке, в которой либо чего-то не хватает, либо неправильно, чтоб не искать»): the field is outlined in red and
 * one line under it says what to do. «Davam et» and «N yer qalıb — birincisinə keç» bring the first such field into
 * view, focus it and make it flash (`jumpToProblem`).
 */
import { AlertCircle } from "lucide-react"

/** The outline of a field that keeps the step from going on. */
export const PROBLEM_FIELD = "border-destructive ring-2 ring-destructive/25 focus-visible:border-destructive focus-visible:ring-destructive/30"

/** The line under a field that says what it lacks. */
export function FieldProblem({ text, testId }: { text: string; testId?: string }) {
  return (
    <p className="mt-1 flex items-start gap-1 text-xs font-medium text-destructive" role="alert" data-testid={testId ?? "field-problem"}>
      <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  )
}

const FLASH = "animate-[pulse_0.5s_ease-in-out_3]"

/** The element a problem names: by its id, else by its test id (the parts' cells are named that way). */
function problemElement(target: string): HTMLElement | null {
  const byId = document.getElementById(target)
  if (byId) return byId
  // the names are this code's own (`parts-monthly-price-1`): nothing in them to escape, anything else is not looked up
  return /^[\w-]+$/.test(target) ? document.querySelector<HTMLElement>(`[data-testid="${target}"]`) : null
}

/** Bring the field into view, put the cursor in it and make it flash; false — it is not on the screen. */
export function jumpToProblem(target: string): boolean {
  const element = problemElement(target)
  if (!element) return false
  const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  element.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "center" })
  element.focus?.({ preventScroll: true })
  if (!still) {
    element.classList.remove(FLASH)
    // a second jump to the same field flashes again
    void element.offsetWidth
    element.classList.add(FLASH)
    window.setTimeout(() => element.classList.remove(FLASH), 1600)
  }
  return true
}
