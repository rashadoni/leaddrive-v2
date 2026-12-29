import { answerSend } from "@/lib/finance/e-qaime-send/http"
import { portalQueue } from "@/lib/finance/e-qaime-send/store"
import { withRlsAuth } from "@/lib/with-rls"

/** For the extension on the portal's page: what is to be written there and what waits for the signature. */
export const GET = withRlsAuth("finance", "read", async (_req, { orgId }) => answerSend(() => portalQueue(orgId)))
