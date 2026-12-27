// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { NextIntlClientProvider } from "next-intl"
import { afterEach, describe, expect, it, vi } from "vitest"
import { TaskHero, type HeroTask } from "@/components/tasks/card/task-hero"
import { localDay } from "@/components/invoices/board/kit"
import az from "../../messages/az.json"
import en from "../../messages/en.json"
import ru from "../../messages/ru.json"

const ALL = { az, en, ru } as unknown as Record<string, Record<string, unknown>>
const STAGES = [{ key: "pending", label: "To do" }, { key: "in_progress", label: "In progress" }, { key: "completed", label: "Done" }]
const show = (task: Partial<HeroTask>, extra: Partial<Parameters<typeof TaskHero>[0]> = {}, locale = "en") => {
  const props = { onStage: vi.fn(), onWrite: vi.fn(), onDue: vi.fn(async () => true) }
  render(
    <NextIntlClientProvider locale={locale} messages={ALL[locale]} timeZone="Asia/Baku" onError={(error) => { throw error }}>
      <TaskHero task={{ title: "Measure", status: "in_progress", dueDate: localDay(3), completedAt: null, createdAt: `${localDay(-2)}T09:00:00Z`, ...task }} checklist={[]} stages={STAGES} stageLabel="In progress" link={null} repeats={null} busy={false} {...props} {...extra} />
    </NextIntlClientProvider>,
  )
  return props
}
afterEach(cleanup)

describe("the band of a task", () => {
  it("puts forward the one thing to do now", () => {
    const work = show({})
    expect(screen.getByTestId("task-state").textContent).toBe("In progress, 3 days left")
    fireEvent.click(screen.getByTestId("task-finish"))
    expect(work.onStage).toHaveBeenCalledWith("completed")
    cleanup()
    const fresh = show({ status: "pending" })
    fireEvent.click(screen.getByTestId("task-start"))
    expect(fresh.onStage).toHaveBeenCalledWith("in_progress")
    cleanup()
    show({ dueDate: localDay(-2) })
    expect(screen.getByTestId("task-hero").dataset.group).toBe("late")
    expect(screen.getByTestId("task-state").textContent).toBe("2 days overdue")
    cleanup()
    show({ status: "completed", completedAt: `${localDay(-1)}T08:00:00Z` })
    expect(screen.queryByTestId("task-finish")).toBeNull()
    expect(screen.getByTestId("task-back")).toBeTruthy()
  })

  it("moves the day in two presses, and keeps the form when it was refused", async () => {
    const taken = show({})
    fireEvent.click(screen.getByTestId("task-due"))
    fireEvent.click(screen.getByTestId("due-tomorrow"))
    expect(taken.onDue).toHaveBeenCalledWith(localDay(1))
    await waitFor(() => expect(screen.queryByTestId("task-due-form")).toBeNull())
    cleanup()
    const refused = vi.fn(async () => false)
    show({}, { onDue: refused })
    fireEvent.click(screen.getByTestId("task-due"))
    fireEvent.click(screen.getByTestId("due-inWeek"))
    await waitFor(() => expect(screen.getByTestId<HTMLButtonElement>("due-inWeek").disabled).toBe(false))
    expect(screen.getByTestId("task-due-form")).toBeTruthy()
  })

  it.each(["az", "ru", "en"])("says every state in %s", (locale) => {
    for (const task of [{ status: "pending" }, { status: "pending", dueDate: null }, { dueDate: localDay(-1) }, { dueDate: localDay(0) }, { dueDate: null }, { status: "completed", completedAt: `${localDay(0)}T08:00:00Z` }, { status: "cancelled" }]) {
      show(task, { checklist: [{ id: "1", title: "a", completed: false }] }, locale)
      expect(screen.getByTestId("task-state").textContent).toBeTruthy()
      cleanup()
    }
  })
})
