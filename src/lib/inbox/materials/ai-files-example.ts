/**
 * What the card «AI fayl göndərir» shows beside its switch: a customer's message, and what would follow it.
 *
 * The example decides nothing itself: which materials are looked at, whether the message asks for a file, whether the
 * channel carries it and the words the code writes are the functions of the live reply (lib/inbox/materials/ai-files).
 * Only the model is missing — here the best match stands for its choice, which the card says. Pure and client-safe.
 */
import { detectOmnichannelReplyLocale } from "@/lib/inbox/omnichannel-commitment-rules"
import {
  asksForFile, pickMaterials, SAYS_NAMED, SAYS_NOT_HERE, SAYS_OFFER, AI_FILES_PER_REPLY, type AiMaterial, type FileLanguage, type ShownMaterial,
} from "@/lib/inbox/materials/ai-files"

export type ExampleState = "sent" | "offered" | "not_here" | "failed" | "other"

export type ExampleEvent<T> =
  | { kind: "customer"; text: string }
  /** The customer's «yes» the example waits for: pressing it goes on. */
  | { kind: "accept"; text: string }
  | { kind: "answer"; text: string }
  | { kind: "file"; material: T; failed: boolean }
  /** The inbox team is told; `off` — nobody is, a person has to see to the file. */
  | { kind: "team"; because: "no_file" | "not_here" | "failed" | "off"; material?: T }
  /** An ordinary answer in the AI's own words: no file is in it. */
  | { kind: "plain" }

export interface FilesExample<T extends AiMaterial> { seen: Array<ShownMaterial<T> & { state: ExampleState }>; events: ExampleEvent<T>[]; language: FileLanguage }

const YES: Record<FileLanguage, string> = { az: "Bəli, göndərin", ru: "Да, пришлите", en: "Yes, please" }
/** A match the example dares to take for the model's choice. */
const MATCHES = 1

/** «Kataloq və qiymət siyahısı» asks for two files: the best of each half. */
function bestOf<T extends AiMaterial>(input: { materials: readonly T[]; channel: string; text: string; language: FileLanguage }): string[] {
  const parts = input.text.split(/\s+(?:və|и|and)\s+|,\s*/iu).filter((part) => part.trim())
  const best = (text: string) => pickMaterials({ materials: input.materials, channel: input.channel, customerText: text, language: input.language })[0]
  const picks = (parts.length > 1 ? parts : [input.text]).map(best).filter((entry) => entry && entry.score >= MATCHES)
  return [...new Set(picks.map((entry) => entry.material.id))].slice(0, AI_FILES_PER_REPLY)
}

export function filesExample<T extends AiMaterial>(input: {
  enabled: boolean
  materials: readonly T[]
  channel: string
  text: string
  /** The customer pressed «yes» to the offer. */
  accepted: boolean
  /** Show the case where the channel refuses the file. */
  refused: boolean
}): FilesExample<T> {
  const text = input.text.trim()
  const language = detectOmnichannelReplyLocale(text)
  const events: ExampleEvent<T>[] = [{ kind: "customer", text }]
  const asks = asksForFile(text)
  if (!input.enabled) return { seen: [], events: [...events, { kind: "plain" }, ...(asks ? [{ kind: "team" as const, because: "off" as const }] : [])], language }

  const shown = pickMaterials({ materials: input.materials, channel: input.channel, customerText: text, language })
  const state = new Map<string, ExampleState>()
  const seen = () => shown.map((entry) => ({ ...entry, state: state.get(entry.material.id) ?? (entry.goes ? "other" as const : "not_here" as const) }))
  const chosen = bestOf({ materials: input.materials, channel: input.channel, text, language }).flatMap((id) => shown.find((entry) => entry.material.id === id) ?? [])
  const going = chosen.filter((entry) => entry.goes)

  if (going.length === 0) {
    if (chosen.length > 0 && asks) events.push({ kind: "answer", text: SAYS_NOT_HERE[language] }, { kind: "team", because: "not_here", material: chosen[0].material })
    else if (asks) events.push({ kind: "answer", text: SAYS_NOT_HERE[language] }, { kind: "team", because: "no_file" })
    else events.push({ kind: "plain" })
    return { seen: seen(), events, language }
  }
  let files = going
  if (!asks) {
    files = going.slice(0, 1)
    state.set(files[0].material.id, "offered")
    events.push({ kind: "answer", text: SAYS_OFFER[language](files[0].material.name) })
    if (!input.accepted) return { seen: seen(), events: [...events, { kind: "accept", text: YES[language] }], language }
    events.push({ kind: "customer", text: YES[language] })
  }
  events.push({ kind: "answer", text: SAYS_NAMED[language](files.map((entry) => `«${entry.material.name}»`).join(", ")) })
  files.forEach((entry, index) => {
    const failed = input.refused && index === 0
    state.set(entry.material.id, failed ? "failed" : "sent")
    events.push({ kind: "file", material: entry.material, failed })
  })
  if (input.refused) events.push({ kind: "team", because: "failed", material: files[0].material })
  return { seen: seen(), events, language }
}
