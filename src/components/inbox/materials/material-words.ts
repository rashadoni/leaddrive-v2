"use client"

/** How «Materiallar» are said on a screen: the kind, the weight, and which channel carries what and why not. */
import { useLocale, useTranslations } from "next-intl"
import { MATERIAL_CHANNELS, materialExtension, materialGoes, type MaterialChannel, type MaterialShape } from "@/lib/inbox/materials/limits"
import type { MaterialView } from "@/lib/inbox/materials/store"

const KB = 1024
const MB = 1024 * KB

/** Names of the channels, as everywhere in the inbox; Facebook's is the one people write in. */
export const MATERIAL_CHANNEL_NAMES: Record<MaterialChannel, string> = { whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Messenger", telegram: "Telegram" }

export type ShownMaterial = MaterialShape & Pick<MaterialView, "name" | "thumbUrl" | "linkUrl"> & { originalName?: string | null; fileUrl?: string | null }

export function useMaterialWords() {
  const t = useTranslations("inboxMaterials")
  const locale = useLocale()
  const decimal = (value: number) => (locale === "en" ? String(value) : String(value).replace(".", ","))
  /** `up` — for a file that is over a limit: 16,04 MB must not read as «16 of 16». */
  const weight = (bytes: number, up = false): string => {
    if (bytes < 0.1 * MB) return t("kb", { n: Math.max(1, Math.round(bytes / KB)) })
    const tenths = (bytes / MB) * 10
    return t("mb", { n: decimal((up ? Math.ceil(tenths) : Math.round(tenths)) / 10) })
  }
  const kindOf = (material: ShownMaterial): string => {
    if (material.kind !== "document") return t(`kind.${material.kind as "image" | "video" | "link"}`)
    return materialExtension(material.fileUrl || material.originalName || "").toUpperCase() || t("kind.document")
  }
  const verdict = (material: MaterialShape, channel: string): { goes: boolean; text: string } => {
    const answer = materialGoes(material, channel)
    if (answer.ok) return { goes: true, text: t(answer.as === "link" ? "goes.link" : "goes.ok") }
    if (answer.why === "too_big") return { goes: false, text: t("goes.big", { max: weight(answer.maxBytes), size: weight(material.sizeBytes ?? 0, true) }) }
    return { goes: false, text: t(`goes.${answer.why}`) }
  }
  /** One line for a tile: everywhere, nowhere, or the channels it does not reach. */
  const reach = (material: MaterialShape): { everywhere: boolean; text: string } => {
    const refused = MATERIAL_CHANNELS.filter((channel) => !materialGoes(material, channel).ok)
    if (refused.length === 0) return { everywhere: true, text: t("everywhere") }
    if (refused.length === MATERIAL_CHANNELS.length) return { everywhere: false, text: t("nowhere") }
    return { everywhere: false, text: t("notTo", { channels: refused.map((channel) => MATERIAL_CHANNEL_NAMES[channel]).join(", ") }) }
  }
  return { t, locale, weight, kindOf, verdict, reach }
}
