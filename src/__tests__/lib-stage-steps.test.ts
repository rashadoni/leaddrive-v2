import { describe, expect, it } from "vitest"
import {
  STAGE_STEPS_MAX, checkStageSteps, readStageSteps, readStepTicks, stageStepStates, stepFieldFilled,
} from "@/lib/deals/stage-steps"

let n = 0
const newId = () => `generated${String(++n).padStart(4, "0")}`

describe("stage steps (src/lib/deals/stage-steps.ts)", () => {
  it("reads only well-formed steps, at most eight, without repeating an id", () => {
    const raw = [
      { id: "abc123def", text: "  Позвонить ЛПР  ", field: null },
      { id: "abc123def", text: "Повтор id" },
      { id: "BAD ID", text: "Плохой id" },
      { id: "zzz999zzz", text: "   " },
      { id: "qqq111qqq", text: "Указать срок поставки", field: "own:delivery" },
      "not a step",
    ]
    expect(readStageSteps(raw)).toEqual([
      { id: "abc123def", text: "Позвонить ЛПР", field: null },
      { id: "qqq111qqq", text: "Указать срок поставки", field: "own:delivery" },
    ])
    expect(readStageSteps(null)).toEqual([])
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `stepid${i}xx`, text: `Step ${i}` }))
    expect(readStageSteps(many)).toHaveLength(STAGE_STEPS_MAX)
  })

  it("checks what an administrator sent: words, length, a field the deal has; ids kept or made", () => {
    const ok = checkStageSteps(
      [{ id: "keepme1234", text: "Позвонить ЛПР" }, { text: "Указать дату закрытия", field: "expectedClose" }, { text: "Срок", field: "own:delivery" }],
      ["delivery"],
      newId,
    )
    expect(ok).toEqual({
      steps: [
        { id: "keepme1234", text: "Позвонить ЛПР", field: null },
        { id: "generated0001", text: "Указать дату закрытия", field: "expectedClose" },
        { id: "generated0002", text: "Срок", field: "own:delivery" },
      ],
    })
    expect(checkStageSteps([{ text: " " }], [], newId)).toEqual({ problem: { code: "TEXT_EMPTY", index: 0 } })
    expect(checkStageSteps([{ text: "x".repeat(121) }], [], newId)).toEqual({ problem: { code: "TEXT_TOO_LONG", index: 0, max: 120 } })
    expect(checkStageSteps([{ text: "Регион", field: "own:region" }], ["delivery"], newId))
      .toEqual({ problem: { code: "UNKNOWN_FIELD", index: 0, field: "own:region" } })
    expect(checkStageSteps([{ text: "Заметки", field: "notes" }], [], newId))
      .toEqual({ problem: { code: "UNKNOWN_FIELD", index: 0, field: "notes" } })
    expect(checkStageSteps(Array.from({ length: 9 }, () => ({ text: "Addım" })), [], newId))
      .toEqual({ problem: { code: "TOO_MANY", max: 8 } })
    // The same id twice: the second step gets a new one rather than sharing a tick.
    const twice = checkStageSteps([{ id: "same123456", text: "A" }, { id: "same123456", text: "B" }], [], newId)
    expect("steps" in twice && twice.steps.map((s) => s.id)).toEqual(["same123456", "generated0003"])
  })

  it("a field step is done while its field is filled; a sum only above zero; a flag only when yes", () => {
    const deal = { contactId: "ct-1", companyId: null, valueAmount: 0, expectedClose: "2026-12-20", customFields: { delivery: "2027-01-10", vip: false, note: "  " } }
    expect(stepFieldFilled("contactId", deal)).toBe(true)
    expect(stepFieldFilled("companyId", deal)).toBe(false)
    expect(stepFieldFilled("valueAmount", deal)).toBe(false)
    expect(stepFieldFilled("valueAmount", { ...deal, valueAmount: "1500.00" })).toBe(true)
    expect(stepFieldFilled("expectedClose", deal)).toBe(true)
    expect(stepFieldFilled("own:delivery", deal)).toBe(true)
    expect(stepFieldFilled("own:vip", deal)).toBe(false)
    expect(stepFieldFilled("own:note", deal)).toBe(false)
    expect(stepFieldFilled("own:missing", deal)).toBe(false)
  })

  it("states: a hand step by its tick, a field step by its field — a tick never makes a field step done", () => {
    const steps = readStageSteps([
      { id: "hand111111", text: "Позвонить ЛПР" },
      { id: "hand222222", text: "Отправить КП" },
      { id: "field33333", text: "Указать срок", field: "own:delivery" },
    ])
    const ticks = readStepTicks({ hand111111: "2026-12-07T08:00:00.000Z", field33333: "2026-12-07T08:00:00.000Z", junk: 5 })
    expect(ticks).toEqual({ hand111111: "2026-12-07T08:00:00.000Z", field33333: "2026-12-07T08:00:00.000Z" })
    expect(stageStepStates(steps, { customFields: {} }, ticks).map((s) => [s.id, s.done, s.tickedAt])).toEqual([
      ["hand111111", true, "2026-12-07T08:00:00.000Z"],
      ["hand222222", false, null],
      ["field33333", false, null],
    ])
    expect(readStepTicks(["x"])).toEqual({})
  })
})
