import { prisma } from "@/lib/prisma"
import { createNotification } from "@/lib/notifications"

/**
 * Who hears about a purchase, and in their own language
 * (docs/sales-procurement/README.md, task 6.3).
 *
 * Each event names its recipients by user id; the notice is written per person,
 * in the person's `preferredLanguage` (ru / az / en, Azerbaijani when unset), to
 * the bell with a push. Errors never reach the caller: a purchase is saved
 * whether or not a notice could be written.
 */
type Lang = "ru" | "az" | "en"

export type ProcurementEvent =
  | { kind: "request.submitted"; number: string; title: string }
  | { kind: "order.pending_approval"; number: string; supplier: string }
  | { kind: "order.approved"; number: string; supplier: string }
  | { kind: "order.rejected"; number: string; supplier: string; reason?: string | null }
  | { kind: "order.sent"; number: string; supplier: string }
  | { kind: "order.status"; number: string; supplier: string; status: "in_production" | "in_transit" }
  | { kind: "order.received"; number: string; supplier: string; partial: boolean }
  | { kind: "order.delivery_moved"; number: string; supplier: string; date: string }
  | { kind: "order.overdue"; number: string; supplier: string; date: string }
  | { kind: "order.cancelled"; number: string; supplier: string }
  | { kind: "offer.received" | "offer.changed" | "offer.declined"; number: string; supplier: string }
  | { kind: "offer.all" | "offer.ended"; number: string; answered: number; asked: number }
  | { kind: "supplier.confirmed" | "supplier.refused" | "supplier.shipped"; number: string; supplier: string; note?: string | null }
  | { kind: "supplier.other_day"; number: string; supplier: string; date: string }
  | { kind: "tender.ended"; number: string; answered: number; asked: number }
  | { kind: "tender.question" | "tender.pause_over"; number: string; title: string }
  | { kind: "auction.ended" | "info.ended"; number: string; answered: number; asked: number }
  | { kind: "info.answered"; number: string; supplier: string; waits: number }
  | { kind: "paper.sent"; supplier: string }
  | { kind: "paper.expiring"; supplier: string; date: string }
  | { kind: "deal.changed"; number: string; deal: string; change: string }

const STATUS_WORDS: Record<Lang, Record<"in_production" | "in_transit", string>> = {
  ru: { in_production: "в производстве", in_transit: "в пути" },
  az: { in_production: "istehsaldadır", in_transit: "yoldadır" },
  en: { in_production: "in production", in_transit: "in transit" },
}

function words(lang: Lang, event: ProcurementEvent): { title: string; message: string; type: "info" | "warning" | "success" } {
  const ru = lang === "ru"
  const az = lang === "az"
  const pick = (r: string, a: string, e: string) => (ru ? r : az ? a : e)
  switch (event.kind) {
    case "request.submitted":
      return { type: "info", title: pick(`Заявка на закупку ${event.number}`, `Satınalma sorğusu ${event.number}`, `Purchase request ${event.number}`), message: event.title }
    case "order.pending_approval":
      return { type: "info", title: pick(`Согласуйте заказ ${event.number}`, `${event.number} sifarişini təsdiqləyin`, `Approve order ${event.number}`), message: event.supplier }
    case "order.approved":
      return { type: "success", title: pick(`Заказ ${event.number} согласован`, `${event.number} sifarişi təsdiqləndi`, `Order ${event.number} approved`), message: event.supplier }
    case "order.rejected":
      return { type: "warning", title: pick(`Заказ ${event.number} отклонён`, `${event.number} sifarişi rədd edildi`, `Order ${event.number} rejected`), message: event.reason ? `${event.supplier}: ${event.reason}` : event.supplier }
    case "order.sent":
      return { type: "info", title: pick(`Заказ ${event.number} отправлен поставщику`, `${event.number} sifarişi təchizatçıya göndərildi`, `Order ${event.number} sent to the supplier`), message: event.supplier }
    case "order.status":
      return { type: "info", title: pick(`Заказ ${event.number}: ${STATUS_WORDS.ru[event.status]}`, `${event.number} sifarişi ${STATUS_WORDS.az[event.status]}`, `Order ${event.number}: ${STATUS_WORDS.en[event.status]}`), message: event.supplier }
    case "order.received":
      return event.partial
        ? { type: "info", title: pick(`Заказ ${event.number} принят частично`, `${event.number} sifarişi qismən qəbul edildi`, `Order ${event.number} partly received`), message: event.supplier }
        : { type: "success", title: pick(`Заказ ${event.number} принят`, `${event.number} sifarişi qəbul edildi`, `Order ${event.number} received`), message: event.supplier }
    case "order.delivery_moved":
      return { type: "warning", title: pick(`Новый срок заказа ${event.number}: ${event.date}`, `${event.number} sifarişinin yeni müddəti: ${event.date}`, `New date for order ${event.number}: ${event.date}`), message: event.supplier }
    case "order.overdue":
      return { type: "warning", title: pick(`Заказ ${event.number} опаздывает`, `${event.number} sifarişi gecikir`, `Order ${event.number} is late`), message: pick(`${event.supplier}, срок был ${event.date}`, `${event.supplier}, müddət ${event.date} idi`, `${event.supplier}, due ${event.date}`) }
    case "order.cancelled":
      return { type: "warning", title: pick(`Заказ ${event.number} отменён`, `${event.number} sifarişi ləğv edildi`, `Order ${event.number} cancelled`), message: event.supplier }
    case "offer.received":
      return { type: "success", title: pick(`${event.supplier} прислал цены`, `${event.supplier} qiymətlərini göndərdi`, `${event.supplier} sent their prices`), message: pick(`Заявка ${event.number}: уже в сравнении`, `${event.number} sorğusu: müqayisədə görünür`, `Request ${event.number}: already in the comparison`) }
    case "offer.changed":
      return { type: "info", title: pick(`${event.supplier} изменил цены`, `${event.supplier} qiymətlərini dəyişdi`, `${event.supplier} changed their prices`), message: pick(`Заявка ${event.number}`, `${event.number} sorğusu`, `Request ${event.number}`) }
    case "offer.declined":
      return { type: "warning", title: pick(`${event.supplier} не участвует`, `${event.supplier} iştirak etmir`, `${event.supplier} does not take part`), message: pick(`Заявка ${event.number}`, `${event.number} sorğusu`, `Request ${event.number}`) }
    case "offer.all":
      return { type: "success", title: pick(`Все поставщики ответили: ${event.number}`, `Bütün təchizatçılar cavab verdi: ${event.number}`, `Every supplier has answered: ${event.number}`), message: pick(`Цены прислали: ${event.answered} из ${event.asked}`, `Qiymət göndərən: ${event.asked} təchizatçıdan ${event.answered}`, `Prices from ${event.answered} of ${event.asked}`) }
    case "offer.ended":
      return { type: "info", title: pick(`Сбор цен закончен: ${event.number}`, `Qiymət toplanması bitdi: ${event.number}`, `The time for prices is over: ${event.number}`), message: pick(`Ответили: ${event.answered} из ${event.asked}`, `Cavab verən: ${event.asked} təchizatçıdan ${event.answered}`, `Answered: ${event.answered} of ${event.asked}`) }
    case "supplier.confirmed":
      return { type: "success", title: pick(`${event.supplier} подтвердил заказ ${event.number}`, `${event.supplier} ${event.number} sifarişini təsdiqlədi`, `${event.supplier} confirmed order ${event.number}`), message: event.note ?? pick("Привезёт к названному дню", "Deyilən günə gətirəcək", "Will deliver by the named day") }
    case "supplier.other_day":
      return { type: "warning", title: pick(`${event.supplier} просит другой день: ${event.date}`, `${event.supplier} başqa gün istəyir: ${event.date}`, `${event.supplier} asks for another day: ${event.date}`), message: pick(`Заказ ${event.number}: согласитесь или договоритесь`, `${event.number} sifarişi: razılaşın və ya danışın`, `Order ${event.number}: agree or talk it over`) }
    case "supplier.refused":
      return { type: "warning", title: pick(`${event.supplier} не может выполнить заказ ${event.number}`, `${event.supplier} ${event.number} sifarişini yerinə yetirə bilmir`, `${event.supplier} cannot fulfil order ${event.number}`), message: event.note ?? pick("Выберите другого поставщика", "Başqa təchizatçı seçin", "Choose another supplier") }
    case "supplier.shipped":
      return { type: "info", title: pick(`${event.supplier} отгрузил заказ ${event.number}`, `${event.supplier} ${event.number} sifarişini göndərdi`, `${event.supplier} shipped order ${event.number}`), message: event.note ?? pick("Товар в пути", "Mal yoldadır", "The goods are on the way") }
    case "tender.ended":
      return event.answered
        ? { type: "success", title: pick(`Тендер ${event.number}: можно вскрыть конверты`, `${event.number} tenderi: zərfləri açmaq olar`, `Tender ${event.number}: the envelopes can be opened`), message: pick(`Цены прислали: ${event.answered} из ${event.asked}`, `Qiymət göndərən: ${event.asked} təchizatçıdan ${event.answered}`, `Prices from ${event.answered} of ${event.asked}`) }
        : { type: "warning", title: pick(`Тендер ${event.number}: никто не ответил`, `${event.number} tenderi: heç kim cavab vermədi`, `Tender ${event.number}: nobody answered`), message: pick("Позовите других или продлите новым тендером", "Başqalarını çağırın və ya yeni tender açın", "Invite others in a new tender") }
    case "tender.question":
      return { type: "info", title: pick(`Вопрос в тендере ${event.number}`, `${event.number} tenderində sual`, `A question in tender ${event.number}`), message: event.title }
    case "tender.pause_over":
      return { type: "success", title: pick(`Тендер ${event.number}: можно делать заказ`, `${event.number} tenderi: sifariş vermək olar`, `Tender ${event.number}: the order can be made`), message: event.title }
    case "auction.ended":
      return event.answered
        ? { type: "success", title: pick(`Аукцион ${event.number} закончился`, `${event.number} auksionu bitdi`, `Auction ${event.number} is over`), message: pick(`Участвовали: ${event.answered} из ${event.asked}. Выберите победителя`, `${event.asked} təchizatçıdan ${event.answered} iştirak edib. Qalibi seçin`, `${event.answered} of ${event.asked} took part. Choose the winner`) }
        : { type: "warning", title: pick(`Аукцион ${event.number}: никто не пришёл`, `${event.number} auksionu: heç kim gəlmədi`, `Auction ${event.number}: nobody came`), message: pick("Позовите других или запросите цены", "Başqalarını çağırın və ya qiymət istəyin", "Invite others or ask for prices") }
    case "info.answered":
      return { type: "success", title: pick(`${event.supplier} ответил на вопросы`, `${event.supplier} suallara cavab verdi`, `${event.supplier} answered the questions`), message: event.waits ? pick(`${event.number}: ждём ещё ${event.waits}`, `${event.number}: daha ${event.waits} cavab gözlənilir`, `${event.number}: ${event.waits} more to come`) : pick(`${event.number}: ответили все`, `${event.number}: hamı cavab verdi`, `${event.number}: everybody has answered`) }
    case "info.ended":
      return { type: event.answered ? "success" : "warning", title: pick(`Запрос информации ${event.number} закончился`, `${event.number} məlumat sorğusu bitdi`, `Information request ${event.number} is over`), message: pick(`Ответили: ${event.answered} из ${event.asked}`, `Cavab verən: ${event.asked} təchizatçıdan ${event.answered}`, `Answered: ${event.answered} of ${event.asked}`) }
    case "paper.sent":
      return { type: "success", title: pick(`${event.supplier} прислал документы`, `${event.supplier} sənədlərini göndərdi`, `${event.supplier} sent their papers`), message: pick("Посмотрите их и примите решение", "Baxın və qərar verin", "Look at them and decide") }
    case "paper.expiring":
      return { type: "warning", title: pick(`Документ поставщика кончается ${event.date}`, `Təchizatçının sənədi ${event.date} tarixində bitir`, `A supplier's paper runs out on ${event.date}`), message: event.supplier }
    case "deal.changed":
      return { type: "warning", title: pick(`Сделка изменилась — проверьте ${event.number}`, `Sövdələşmə dəyişdi — ${event.number} yoxlayın`, `The deal changed — check ${event.number}`), message: `${event.deal}: ${event.change}` }
  }
}

function langOf(value: string | null | undefined): Lang {
  return value === "ru" || value === "en" ? value : "az"
}

export async function notifyProcurement(input: {
  orgId: string
  recipients: Iterable<string | null | undefined>
  /** Never notified about their own action. */
  actorId?: string | null
  event: ProcurementEvent
  entityType: "purchase_request" | "purchase_order" | "procurement_tender" | "procurement_supplier" | "procurement_auction" | "procurement_info"
  entityId: string
}): Promise<void> {
  const ids = [...new Set([...input.recipients].filter((id): id is string => !!id && id !== input.actorId))]
  if (ids.length === 0) return
  try {
    const people = await prisma.user.findMany({
      where: { organizationId: input.orgId, id: { in: ids }, isActive: true },
      select: { id: true, preferredLanguage: true },
    })
    await Promise.all(people.map((person) => {
      const text = words(langOf(person.preferredLanguage), input.event)
      return createNotification({
        organizationId: input.orgId,
        userId: person.id,
        type: text.type,
        title: text.title,
        message: text.message,
        entityType: input.entityType,
        entityId: input.entityId,
        push: true,
        kind: `procurement.${input.event.kind}`,
      }).catch(() => undefined)
    }))
  } catch {
    // A notice is never a reason to fail the purchase that caused it.
  }
}

/** Everyone holding one of these roles in the organization. */
export async function usersWithRoles(orgId: string, roles: readonly string[]): Promise<string[]> {
  const rows = await prisma.user.findMany({
    where: { organizationId: orgId, role: { in: [...roles] }, isActive: true },
    select: { id: true },
  })
  return rows.map((row) => row.id)
}

/**
 * Who works purchases: people with the role «Закупки»; an organization that has
 * none yet is run by its managers, and failing those by its administrators.
 */
export async function purchasersOf(orgId: string): Promise<string[]> {
  for (const roles of [["procurement"], ["manager"], ["admin"]]) {
    const ids = await usersWithRoles(orgId, roles)
    if (ids.length > 0) return ids
  }
  return []
}
