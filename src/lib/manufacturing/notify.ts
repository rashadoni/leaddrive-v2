import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"
import type { ProductionProblem } from "@/lib/manufacturing/order-state"

/**
 * Who in the workshop hears what, each in their own language. The bell and a
 * push, no e-mail. Errors never reach the caller: a stage is finished whether or
 * not a notice could be written.
 */
type Lang = "ru" | "az" | "en"

export type ProductionEvent =
  | { kind: "order.assigned"; number: string; name: string; due: string }
  | { kind: "stage.next"; number: string; name: string; stage: string }
  | { kind: "order.problem"; number: string; name: string; stage: string; who: string; problem: ProductionProblem; note: string | null }
  | { kind: "order.ready"; number: string; name: string }
  | { kind: "order.overdue"; number: string; name: string; due: string }

const PROBLEM_WORDS: Record<ProductionProblem, Record<Lang, string>> = {
  no_material: { az: "material çatmır", ru: "не хватает материала", en: "material is missing" },
  broken_machine: { az: "dəzgah xarabdır", ru: "станок сломан", en: "the machine is broken" },
  unclear_size: { az: "ölçü aydın deyil", ru: "размер непонятен", en: "the size is unclear" },
  other: { az: "iş dayanıb", ru: "работа остановилась", en: "work has stopped" },
}

const day = (iso: string) => iso.split("-").reverse().join(".")

function words(lang: Lang, event: ProductionEvent): { title: string; message: string; type: "info" | "warning" | "success" } {
  const pick = (az: string, ru: string, en: string) => ({ az, ru, en })[lang]
  switch (event.kind) {
    case "order.assigned":
      return { type: "info", title: pick(`Yeni istehsal sifarişi ${event.number}`, `Новый заказ в работу ${event.number}`, `New production order ${event.number}`), message: pick(`${event.name}, ${day(event.due)} tarixinə`, `${event.name}, к ${day(event.due)}`, `${event.name}, due ${day(event.due)}`) }
    case "stage.next":
      return { type: "info", title: pick(`Növbə sizdədir: ${event.stage}`, `Ваша очередь: ${event.stage}`, `Your turn: ${event.stage}`), message: `${event.name} · ${event.number}` }
    case "order.problem": {
      const problem = PROBLEM_WORDS[event.problem][lang]
      return { type: "warning", title: `${event.number}: ${problem}`, message: [`${event.who} · ${event.stage}`, event.note].filter(Boolean).join(". ") }
    }
    case "order.ready":
      return { type: "success", title: pick(`Sifariş ${event.number} hazırdır`, `Заказ ${event.number} готов`, `Order ${event.number} is ready`), message: event.name }
    case "order.overdue":
      return { type: "warning", title: pick(`Sifariş ${event.number} gecikir`, `Заказ ${event.number} опаздывает`, `Order ${event.number} is late`), message: pick(`${event.name}, müddət ${day(event.due)} idi`, `${event.name}, срок был ${day(event.due)}`, `${event.name}, due ${day(event.due)}`) }
  }
}

export async function notifyProduction(input: {
  orgId: string
  orderId: string
  recipients: Iterable<string | null | undefined>
  /** Never told about their own action. */
  actorId?: string | null
  event: ProductionEvent
}): Promise<void> {
  const ids = [...new Set([...input.recipients].filter((id): id is string => !!id && id !== input.actorId))]
  if (ids.length === 0) return
  try {
    const people: { id: string; preferredLanguage: string | null }[] = await prisma.user.findMany({
      where: { organizationId: input.orgId, id: { in: ids }, isActive: true },
      select: { id: true, preferredLanguage: true },
    })
    await Promise.all(people.map((person) => {
      const lang: Lang = person.preferredLanguage === "ru" || person.preferredLanguage === "en" ? person.preferredLanguage : "az"
      const text = words(lang, input.event)
      return createNotification({
        organizationId: input.orgId,
        userId: person.id,
        type: text.type,
        title: text.title,
        message: text.message,
        // The worker's notice opens their own list; everybody else's — the order.
        entityType: input.event.kind === "stage.next" ? "production_stage" : "production_order",
        entityId: input.orderId,
        push: true,
        kind: `manufacturing.${input.event.kind}`,
      }).catch(() => undefined)
    }))
  } catch {
    // A notice is never a reason to fail the work that caused it.
  }
}
