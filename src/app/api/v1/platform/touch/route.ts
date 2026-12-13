import { platformAnswer, platformRoute } from "@/lib/platform-admin/route"

/** POST — the person is working in an open page: reading the session has counted it. */
export const POST = platformRoute({}, async () => platformAnswer({ ok: true }))
