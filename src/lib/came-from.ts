/**
 * Which of our sites sent a company to register: `/start?from=staffdrive`, kept in its settings as `cameFrom`.
 * Only a site named here is remembered — the word comes from an address anybody can type.
 */
export const CAME_FROM_SETTING = "cameFrom"
export type CameFrom = "staffdrive"
export const readCameFrom = (value: unknown): CameFrom | null => (value === "staffdrive" ? "staffdrive" : null)
