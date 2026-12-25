/** What can be chosen in «Parametrlər»; the screen reads it too, so nothing of the server is imported here. */
export const REPLY_TONES = ["warm", "formal", "short"] as const
export type ReplyTone = (typeof REPLY_TONES)[number]
export const NOTICE_TIMES = ["now", "morning"] as const
export type NoticeTime = (typeof NOTICE_TIMES)[number]
