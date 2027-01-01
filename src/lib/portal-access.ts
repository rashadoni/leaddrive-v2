/**
 * Who a portal account belongs to is the e-mail on the contact: the password link goes there. So whoever writes that
 * e-mail decides who can sign in as the customer, and the sign-in must not outlive it.
 */

/** No password, no pending link; sessions die with the password (src/lib/portal-auth.ts compares its fingerprint). */
export const PORTAL_CREDENTIALS_CLEARED = {
  portalPasswordHash: null,
  portalVerificationToken: null,
  portalVerificationExpires: null,
  portalLastLoginAt: null,
} as const

/** The portal is opened by an administrator only, here and in «Settings → Portal users» (/api/v1/portal-users). */
export const managesPortalAccess = (role: string | null | undefined) => role === "admin" || role === "superadmin"

const mailbox = (email: string | null | undefined) => (email ?? "").trim().toLowerCase()

export const isOtherMailbox = (before: string | null | undefined, after: string | null | undefined) => mailbox(before) !== mailbox(after)

/**
 * What has to be written together with a contact's new e-mail. Every writer of `contacts.email` on an existing contact
 * adds this to the same statement. Clearing the password alone is not enough when the writer is not an administrator:
 * «Registration» would send a first-password link to the new address at once, so the access closes too.
 */
export function portalAfterEmailChange(before: string | null | undefined, after: string | null | undefined, byAdministrator: boolean) {
  if (!isOtherMailbox(before, after)) return {}
  return byAdministrator ? PORTAL_CREDENTIALS_CLEARED : { ...PORTAL_CREDENTIALS_CLEARED, portalAccessEnabled: false }
}
