import { defaultLocale, type Locale } from "@/i18n/routing"
import type { NoticeText, NoticeWords } from "@/lib/notifications/crm-notice-text"

/** What the office and the agent are told about an order an agent took on his phone (src/lib/pharmacy-orders/agent-orders.ts). */

const say = (texts: Record<Locale, NoticeWords>): NoticeText => (locale) => texts[locale] ?? texts[defaultLocale]

export function newAgentOrderNotice(order: { label: string; agent: string; client: string; total: string }): NoticeText {
  const message = [order.agent, order.client, order.total].filter(Boolean).join(" · ")
  return say({
    az: { title: `Agentdən yeni sifariş ${order.label}`, message },
    ru: { title: `Новый заказ от агента ${order.label}`, message },
    en: { title: `New order from an agent ${order.label}`, message },
  })
}

/** `in1c` — 1C has the document; without 1C a confirmed order is simply confirmed. */
export function agentOrderDecidedNotice(order: { label: string; client: string; decision: "confirmed" | "rejected"; in1c: boolean; reason: string | null }): NoticeText {
  const message = [order.client, order.decision === "rejected" ? order.reason?.trim() : null].filter(Boolean).join(" · ")
  if (order.decision === "rejected") {
    return say({
      az: { title: `Sifariş ${order.label} rədd edildi`, message },
      ru: { title: `Заказ ${order.label} отклонён`, message },
      en: { title: `Order ${order.label} was rejected`, message },
    })
  }
  return order.in1c
    ? say({
        az: { title: `Sifariş ${order.label} 1C-yə yazıldı`, message },
        ru: { title: `Заказ ${order.label} записан в 1С`, message },
        en: { title: `Order ${order.label} was written to 1C`, message },
      })
    : say({
        az: { title: `Sifariş ${order.label} təsdiqləndi`, message },
        ru: { title: `Заказ ${order.label} подтверждён`, message },
        en: { title: `Order ${order.label} was confirmed`, message },
      })
}
