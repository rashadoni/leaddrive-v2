/** What a WhatsApp message costs, as the reader counts money: qəpik and manat where the company does, dollars elsewhere. Pure. */
import { usdText } from "@/lib/whatsapp-price"

/** The central bank has kept the manat at this rate since 2017; the screen says «about». */
const AZN_PER_USD = 1.7

export function costWords(usd: number, currency: string, locale: string): string {
  if (currency !== "AZN") return usdText(usd, locale)
  const coins = Math.round(usd * AZN_PER_USD * 100)
  if (coins >= 100) return `${(coins / 100).toFixed(2).replace(".", locale === "en" ? "." : ",")}\u00a0₼`
  if (locale !== "ru") return `${coins}\u00a0qəpik`
  const last = coins % 10, teen = coins % 100 > 10 && coins % 100 < 20
  return `${coins}\u00a0${!teen && last === 1 ? "гяпик" : !teen && last > 1 && last < 5 ? "гяпика" : "гяпиков"}`
}
