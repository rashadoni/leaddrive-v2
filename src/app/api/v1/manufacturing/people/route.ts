import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/manufacturing/http"
import { workshopPeople } from "@/lib/manufacturing/people"

/** Whom a stage or an order can be given to. */
export const GET = withRlsAuth("manufacturing", "read", (_req, { orgId }) => answer(async () => ok({ people: await workshopPeople(orgId) })))
