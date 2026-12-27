import { withRouteFieldWebRlsAuth } from "@/lib/with-mtm-rls-auth"
import { answerAddressSearch } from "@/lib/mtm/geocode-http"

/**
 * GET /api/v1/mtm/geocode?q=…&lat=…&lng=…&lang=…
 *
 * Address search for the organization's location picker: a typed address in,
 * up to five candidate points out. It reads and writes nothing of the tenant —
 * the manager picks a point, corrects it on the map, and the organization's
 * own form saves it. Web sessions only; the field app has the phone's GPS.
 */
export const GET = withRouteFieldWebRlsAuth("read", (req, auth) => answerAddressSearch(req, auth))
