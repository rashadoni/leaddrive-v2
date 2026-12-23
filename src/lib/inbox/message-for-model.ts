import { storedInstagramComment } from "@/lib/social/instagram-comments"

const CAPTION_CHARS = 300

/**
 * What the model reads for one stored message: a comment says it is a comment, and under which post.
 *
 * Its own file since 2026-12-22: the live reply engine (lib/social/ai-autoreply) reads the conversation
 * itself when the organization's AI remembers customers (lib/inbox/ai-memory), and it cannot import
 * lib/inbox/ai-suggest-reply — that one imports the engine.
 */
export function messageForModel(body: string, metadata: unknown): string {
  const text = String(body ?? "").trim()
  // A file from «Materiallar» is stored as «[Изображение]»: the model is told which one it was, beside whatever was written with it.
  const material = metadata && typeof metadata === "object" ? (metadata as { material?: { name?: unknown } | null }).material : null
  if (typeof material?.name === "string" && material.name.trim()) {
    const sent = `[Отправлен файл: ${material.name.replace(/[[\]\s]+/g, " ").trim().slice(0, 120)}]`
    return /^\[[^\]]*\]$/.test(text) || !text ? sent : `${text}\n${sent}`
  }
  const comment = storedInstagramComment(metadata)
  if (!comment) return text
  const caption = comment.caption?.replace(/\s+/g, " ").trim()
  const post = caption
    ? ` (текст поста: «${caption.length > CAPTION_CHARS ? `${caption.slice(0, CAPTION_CHARS)}…` : caption}»)`
    : ""
  return `[Комментарий клиента под постом Instagram${post}]\n${text}`
}
