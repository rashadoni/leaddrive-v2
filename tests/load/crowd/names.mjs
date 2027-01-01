/** Who is who in the made-up company: the seed, the recorder and the crowd name people by the same rules. */
export const ORG = "load-org", SLUG = "load-numune"
export const OFFICE = 140, AGENTS = 60, BOARDS = 8
export const userId = (i) => `load-user-${i}`
export const agentId = (i) => `load-agent-${i}`
export const boardId = (i) => `load-board-${i}`
export const customerId = (i) => `load-place-${i}`
export const emailOf = (kind, i) => `${kind}-${i}@load.example`
/** One in fourteen is an administrator, two are managers, the rest sell: only the first two open money and the map. */
export const officeRole = (i) => (i % 7 === 0 ? (i % 14 === 0 ? "admin" : "manager") : i % 7 === 1 ? "manager" : "sales")
/** Places stand a few hundred metres apart across Baku. */
export const customerAt = (i) => ({ latitude: 40.36 + (i % 30) * 0.003, longitude: 49.8 + Math.floor(i / 30) * 0.004 })
/** Every person has an address of their own, as in life: the limits of the application count by address. */
export const addressOf = (i) => `10.20.${Math.floor(i / 250)}.${(i % 250) + 1}`
