/**
 * A customer's voice message, as text — on every messenger, whether or not an AI answers there.
 *
 * Until 2026-11-10 only Instagram and TikTok transcribed a voice note, and only when the channel's
 * replies were set to AI: on WhatsApp, Telegram and Facebook Messenger the manager had to play it,
 * and the AI never heard it at all (owner: «Да» to «расшифровку для всех мессенджеров, и текст
 * под голосовым всегда»). The text goes into the message's own `body` — «[Səsli mesaj]» and the
 * words — so the inbox, the AI, the rules and the ticket all read it like any typed message, and
 * `metadata.transcription` keeps who transcribed it and how long the audio was.
 *
 * Never throws and never blocks the message: no key, a spent limit, a slow or failed provider —
 * the voice note stays as it arrived, playable, with its placeholder.
 */

import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { resolveTranscriptionClient } from "@/lib/transcription/transcribe"

export const VOICE_MESSAGE_PREFIX = "[Səsli mesaj]"

/** Long enough for a minute of speech; short enough that the platform's webhook is answered in time. */
const TRANSCRIBE_WAIT_MS = 15_000

export type VoiceTranscription = {
  text: string
  provider: string
  language: string | null
  durationSeconds: number | null
}

export type VoiceAudio =
  | { audioUrl: string; audio?: undefined }
  | { audioUrl?: undefined; audio: { bytes: Uint8Array; contentType?: string; filename?: string } }

/** «[Səsli mesaj]» and the words — what the message's body becomes. */
export function voiceMessageBody(text: string): string {
  return `${VOICE_MESSAGE_PREFIX}\n${text}`
}

/** What Whisper is told about the audio: who speaks and in which languages. */
export function transcriptionPrompt(source: string): string {
  return `Müştəri ${source} vasitəsilə şirkətə Azərbaycan, rus və ya türk dilində müraciət edir.`
}

/** Four words of the prompt in a row are an echo; a customer saying «rus və ya» is not. */
const PROMPT_ECHO_MIN_WORDS = 4

function comparable(text: string): string {
  return text.toLocaleLowerCase("az").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}

/**
 * The words with our own prompt taken out.
 *
 * On a quiet or unclear voice note Whisper hands the prompt back as the transcript (prod, 2026-11-29
 * and 11-30: «Müştəri WhatsApp vasitəsilə şirkətə Azərbaycan, rus və ya türk dilində müraciət edir»
 * as the customer's words, and the order line answered it). Those are our words, not the customer's:
 * the echo — whole, or any run of four of its words in a row — is removed, and what is left decides.
 */
export function withoutPromptEcho(transcript: string, prompt: string): string {
  const promptWords = comparable(prompt).split(" ").filter(Boolean)
  // Punctuation on its own («—», «...») is not a word either way.
  const words = transcript.trim().split(/\s+/).filter((word) => comparable(word) !== "")
  const keys = words.map((word) => comparable(word))
  const keep = words.map(() => true)
  for (let start = 0; start < keys.length; start += 1) {
    // The longest run of transcript words, from here, that is also a run of the prompt's words.
    let best = 0
    for (let at = 0; at < promptWords.length; at += 1) {
      let length = 0
      while (start + length < keys.length && at + length < promptWords.length && keys[start + length] === promptWords[at + length]) length += 1
      best = Math.max(best, length)
    }
    if (best >= PROMPT_ECHO_MIN_WORDS) {
      for (let i = start; i < start + best; i += 1) keep[i] = false
      start += best - 1
    }
  }
  return words.filter((_, i) => keep[i]).join(" ").trim()
}

export async function transcribeInboundVoice(
  input: { organizationId: string; source: string; waitMs?: number } & VoiceAudio,
): Promise<VoiceTranscription | null> {
  try {
    const client = await resolveTranscriptionClient(input.organizationId, "inbox-audio")
    if (!client) return null
    const prompt = transcriptionPrompt(input.source)
    const work = client.transcribe({
      audioUrl: input.audioUrl ?? "",
      audio: input.audio,
      prompt,
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), input.waitMs ?? TRANSCRIBE_WAIT_MS) })
    const result = await Promise.race([work, timeout]).finally(() => clearTimeout(timer))
    if (!result) {
      console.warn(`[voice transcript] ${input.source}: no answer in time`)
      work.catch(() => {})
      return null
    }
    const heard = result.transcript.trim()
    const text = withoutPromptEcho(heard, prompt)
    if (!/[\p{L}\p{N}]/u.test(text)) {
      if (heard) console.warn(`[voice transcript] ${input.source}: only the prompt came back`)
      return null
    }
    return {
      text,
      provider: result.provider,
      language: result.language || null,
      durationSeconds: result.durationSeconds ?? null,
    }
  } catch (error) {
    console.error(`[voice transcript] ${input.source} failed:`, error instanceof Error ? error.message : "unknown error")
    return null
  }
}

/** Writes the words into a message already saved. */
export async function storeVoiceTranscript(input: {
  organizationId: string
  messageId: string
  metadata: Prisma.InputJsonObject
  transcription: VoiceTranscription
}): Promise<void> {
  await prisma.channelMessage.updateMany({
    where: { id: input.messageId, organizationId: input.organizationId },
    data: {
      body: voiceMessageBody(input.transcription.text),
      metadata: { ...input.metadata, transcription: input.transcription },
    },
  })
}

/** Transcribe a saved voice message from its URL and write the words into it. The text, or null. */
export async function transcribeAndStoreInboundVoice(input: {
  organizationId: string
  messageId: string
  audioUrl: string
  /** The file itself when we already keep it (lib/inbox/meta-media); then the URL is not fetched. */
  audio?: { bytes: Uint8Array; contentType?: string; filename?: string }
  metadata: Prisma.InputJsonObject
  source: string
}): Promise<string | null> {
  const transcription = await transcribeInboundVoice(input.audio
    ? { organizationId: input.organizationId, source: input.source, audio: input.audio }
    : { organizationId: input.organizationId, source: input.source, audioUrl: input.audioUrl })
  if (!transcription) return null
  try {
    await storeVoiceTranscript({ organizationId: input.organizationId, messageId: input.messageId, metadata: input.metadata, transcription })
  } catch (error) {
    console.error(`[voice transcript] ${input.source}: saving failed:`, error instanceof Error ? error.message : "unknown error")
    return null
  }
  return transcription.text
}
