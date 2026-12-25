/**
 * What `User.passwordHash` holds for an employee added in Personnel who was never given a CRM password: they sign in
 * to the phone app and «Kabinetim» by a WhatsApp code. Not a bcrypt hash: no password compares equal to it, and
 * comparing does not throw.
 *
 * It is also what tells an employee from a CRM user when seats are counted (owner, 2026-12-25: «сотрудники не занимают
 * места»): nobody can open the CRM with it, so nobody pays for it. The first real password takes a seat — every route
 * that can write one asks `firstCrmPasswordRefusal` (src/lib/plan-limits.ts).
 */
export const NO_CRM_PASSWORD = "!personnel:sign-in-by-whatsapp-code"
