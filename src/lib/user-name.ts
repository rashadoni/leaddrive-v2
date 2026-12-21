/**
 * A person's name is not an e-mail address.
 *
 * Zeytun, 2026-12-02: wanting to add a new employee, Nazrin pressed the pencil
 * next to a colleague on a team's «Üzvlər» tab and typed the newcomer's e-mail
 * into the name — the colleague's account (557 tasks, 378 messages) was renamed
 * to «sabina.f.hasanova@…», and nobody new was made. A new person is made with
 * «Yeni işçi əlavə et»; the name field refuses an address (screen and server).
 */
export function nameLooksLikeEmail(name: string): boolean {
  return name.includes("@")
}

export const NAME_IS_EMAIL = "NAME_IS_EMAIL"
