/**
 * The platform administrator (`role = superadmin`) runs every customer's tenant, but the account is a
 * row of one ordinary organization, whose own administrators must not manage it.
 *
 * Only a platform administrator manages a platform administrator's account. Every route by which one
 * person changes ANOTHER person's login asks this; the routes under `users/me` are the owner's own.
 */
export function mayManageAccount(actorRole: string, targetRole: string, target?: { platformSupport?: boolean }): boolean {
  // The platform's visitor (lib/platform-admin/visits) is nobody's account to manage.
  if (target?.platformSupport) return false
  return targetRole !== "superadmin" || actorRole === "superadmin"
}

/** The 403 body; the screen says it in words (`settingsUsers.error_PLATFORM_ADMIN_PROTECTED`). */
export const PLATFORM_ADMIN_PROTECTED = {
  error: "Only a platform administrator can change this account",
  code: "PLATFORM_ADMIN_PROTECTED",
} as const
