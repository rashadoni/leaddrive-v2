"use client"

/** The message as the customer sees it, and the ticks of a message sent (docs/mockups/whatsapp-reminders). */
import type { ReactNode } from "react"
import { ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ReminderLocale } from "@/lib/invoices/reminder-words"
import { textButton, textFooter } from "@/lib/invoices/whatsapp/texts"

export function Ticks({ two, read, className }: { two?: boolean; read?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 22 14" aria-hidden className={cn("h-3.5 w-[22px] shrink-0 fill-none stroke-current stroke-[1.7] [stroke-linecap:round] [stroke-linejoin:round]", read && "text-[#0a7d92]", className)}>
      <path d="m2 7.5 4 4 8-9" />{two && <path d="m9.500 10.500 1.200 1 8-9" />}
    </svg>
  )
}

export function Bubble({ own, children, foot }: { own?: boolean; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className={cn("grid max-w-[94%] gap-1 px-3 pb-1.5 pt-2.5 text-[14.5px] leading-[1.45] text-[#1c1815] shadow-[0_1px_1px_rgb(40_25_10/0.14)] [overflow-wrap:anywhere]", own ? "justify-self-end rounded-[14px_4px_14px_14px] bg-[#dcf5d3]" : "justify-self-start rounded-[4px_14px_14px_14px] bg-white")}>
      {children}{foot && <span className="flex items-center justify-end gap-1.5 text-[12.5px] text-[#6a625b]">{foot}</span>}
    </div>
  )
}

export function CustomerPhone({ company, number, text, locale, label }: { company: string; number: string | null; text: string; locale: ReminderLocale; label: string }) {
  const letter = [...company.replace(/[«»"“”„\s]/g, "")][0]?.toLocaleUpperCase("az") ?? "?"
  return (
    <div role="img" aria-label={`${label}. ${text}`} data-testid="customer-phone" className="w-full max-w-[330px] rounded-[30px] bg-[#0d0a08] p-[9px] shadow-[0_0_0_1px_rgb(255_255_255/0.18),0_26px_44px_-26px_#000]">
      <div className="grid min-h-[310px] grid-rows-[auto_1fr] overflow-hidden rounded-[22px] bg-[#ece3d8] text-[#1c1815]">
        <div className="flex items-center gap-2.5 bg-[#0b6b57] px-3.5 py-2.5 text-[14.5px] font-semibold leading-tight text-white">
          <i aria-hidden className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full bg-white font-bold not-italic text-[#a83e06]">{letter}</i>
          <span className="min-w-0"><span className="block truncate">{company}</span>{number && <small className="block text-[12.5px] font-normal text-[#d3ece4]">{number}</small>}</span>
        </div>
        <div className="grid content-end px-3 py-3.5">
          <Bubble>
            <span data-testid="phone-text">{text}</span>
            <span className="text-[12.5px] text-[#6a625b]">{textFooter(locale)}</span>
            <span className="-mx-3 mt-1 flex items-center justify-center gap-2 border-t border-[#e6e2de] px-3 pb-1 pt-2 font-semibold text-[#0b6b57]"><ExternalLink aria-hidden className="h-4 w-4" />{textButton(locale)}</span>
          </Bubble>
        </div>
      </div>
    </div>
  )
}
