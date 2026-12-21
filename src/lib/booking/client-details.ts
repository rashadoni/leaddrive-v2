/**
 * What a business may keep about its client besides the number — every bit of it optional (owner,
 * 2026-12-13: «еще добавь некоторые строки не обязательные, такие как день рождение»; mockup «Давай»).
 * The birthday is lib/contacts/birthday; the fields a business invents itself («тип волос», «группа
 * крови») are the contact's own fields (lib/custom-fields), so a salon and a clinic use one screen.
 *
 * Pure: the form and the server check with the same functions.
 */

/** «Bizi haradan tanıyıb». A closed list, so the answers add up to «what brings clients». */
export const HEARD_FROM = ["friend", "instagram", "facebook", "tiktok", "google", "passing", "other"] as const
export type HeardFrom = (typeof HEARD_FROM)[number]

export function isHeardFrom(value: unknown): value is HeardFrom {
  return HEARD_FROM.some((item) => item === value)
}

/**
 * An Instagram handle as people paste it — «@gunay», «instagram.com/gunay/», the link out of the app —
 * kept as «gunay». Null: this is not a handle.
 */
export function instagramHandle(value: string): string | null {
  const written = value.trim().replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, "").replace(/[/?#].*$/, "").replace(/^@/, "")
  return /^[a-z0-9._]{1,30}$/i.test(written) ? written.toLowerCase() : null
}
