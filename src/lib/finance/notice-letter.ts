import type { FinanceLetterLine, FinanceLetterWords } from "@/lib/notifications/crm-notice-text"

/**
 * A finance notice drawn for the organization's chat and for its letter. The words — already in the organization's
 * language — come from `notifications/crm-notice-text.ts`.
 *
 * Names and purposes are what people typed, and both are HTML here: Telegram refuses a whole message over one stray
 * «<», so everything is escaped.
 */

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const lineHtml = (line: FinanceLetterLine) => `${escapeHtml(line.text)}${line.sum ? `<b>${escapeHtml(line.sum)}</b>` : ""}${escapeHtml(line.note ?? "")}`

export function financeTelegramText(words: FinanceLetterWords, icon: string, url?: string): string {
  return [
    `${icon} <b>${escapeHtml(words.title)}</b>`,
    ...words.groups.map((group) => [
      ...(group.heading ? [`<b>${escapeHtml(group.heading)}</b>`] : []),
      ...group.lines.map((line) => `${line.icon ?? "•"} ${lineHtml(line)}`),
    ].join("\n")),
    ...(url ? [`📎 <a href="${escapeHtml(url)}">${escapeHtml(words.open)}</a>`] : []),
  ].join("\n\n")
}

export function financeEmailHtml(words: FinanceLetterWords, url: string): string {
  return [
    `<h2>${escapeHtml(words.title)}</h2>`,
    ...words.groups.map((group) => `${group.heading ? `<h3>${escapeHtml(group.heading)}</h3>` : ""}<ul>${group.lines.map((line) => `<li>${lineHtml(line)}</li>`).join("")}</ul>`),
    `<p><a href="${escapeHtml(url)}">${escapeHtml(words.open)}</a></p>`,
  ].join("")
}
