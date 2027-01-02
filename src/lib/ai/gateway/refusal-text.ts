/**
 * The words for a gateway refusal — no key, or the monthly budget used up.
 * Pure, so a browser component can recognise them and show them as they are.
 */
export type AiRefusal = "not_connected" | "budget_exceeded"

const TEXT: Record<AiRefusal, Record<"ru" | "az" | "en", string>> = {
  not_connected: {
    ru: "ИИ не подключён для вашей организации. Напишите в LeadDrive.",
    az: "Təşkilatınız üçün AI qoşulmayıb. LeadDrive-a yazın.",
    en: "AI is not connected for your organization. Write to LeadDrive.",
  },
  budget_exceeded: {
    ru: "Месячный лимит ИИ исчерпан. Напишите в LeadDrive, чтобы его поднять.",
    az: "AI-ın aylıq limiti bitib. Artırmaq üçün LeadDrive-a yazın.",
    en: "The monthly AI limit is used up. Write to LeadDrive to raise it.",
  },
}

export function aiRefusalText(reason: AiRefusal, locale?: string | null): string {
  const lang = locale === "az" ? "az" : locale === "en" ? "en" : "ru"
  return TEXT[reason][lang]
}

/** Whether a server error is one of these refusals (any language). */
export function isAiRefusalText(message: string): boolean {
  return Object.values(TEXT).some((byLang) => Object.values(byLang).includes(message))
}
