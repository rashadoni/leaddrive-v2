/**
 * Owner, 2026-12-24 («Да, переведи»): receipts, suppliers' bills and requisites are read by the cheap model. It refuses
 * `temperature` with a 400 and pays its thinking from `max_tokens`, so the whole request is held here, not only its name.
 */
import { beforeEach, expect, it, vi } from "vitest"

const create = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ai/gateway/anthropic", () => ({ anthropicFor: async () => ({ messages: { create } }) }))

import { SMALL_TASK_MODEL, SMALL_TASK_THINKING_TOKENS } from "@/lib/ai/small-task"
import { readRequisites } from "@/lib/clm/requisites-read-server"
import { readBillFile } from "@/lib/finance/bill-read-server"
import { readReceipt } from "@/lib/loyalty/campaign/read"

const answer = (name: string, input: unknown) => ({ stop_reason: "tool_use", content: [{ type: "thinking", thinking: "…" }, { type: "tool_use", name, input }] })
beforeEach(() => { create.mockReset() })

const READERS = [
  ["a receipt", 8000, "receipt", { readable: true, handwritten: false, total: "4.90", items: [{ text: "ÇAY", quantity: 1, product: 0 }] },
    () => readReceipt("org", { bytes: Buffer.from("x"), type: "image/jpeg" }, [], "2026-12-24"), { total: "4.90" }],
  ["a supplier's bill", 1024, "bill", { totalAmount: "2360.00" },
    () => readBillFile("org", { source: "pdf", bytes: Buffer.from("x") }, { name: "Nümunə MMC", voen: null }, "2026-12-24"), { values: { totalAmount: "2360.00" } }],
  ["requisites", 1024, "requisites", { voen: "1200000084" },
    () => readRequisites("org", { source: "text", text: "VÖEN: 1200000084" }, { kind: "theirs", ourName: "Nümunə MMC", ourVoen: null }), { values: { voen: "1200000084" } }],
] as const

it.each(READERS)("%s is read by the cheap model, the way it can be called", async (_, tokens, tool, input, read, expected) => {
  create.mockResolvedValue(answer(tool, input))
  expect(await read()).toMatchObject(expected)
  const request = create.mock.calls[0][0]
  expect(request).toMatchObject({ model: SMALL_TASK_MODEL, max_tokens: tokens + SMALL_TASK_THINKING_TOKENS, tool_choice: { type: "tool", name: tool } })
  expect(request).not.toHaveProperty("temperature")
})
