import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { answerPinAddress } from "@/lib/mtm/geocode-http"

/**
 * GET /api/v1/mtm/geocode/reverse?lat=…&lng=…&lang=…
 *
 * The address under the pin of the organization's location picker, so the
 * manager can write it into the card after moving the pin. Reads and writes
 * nothing of the tenant; the card's own form saves what the manager accepts.
 */
export const GET = withRouteFieldWebRlsAuth("read", (req, auth) => answerPinAddress(req, auth))
