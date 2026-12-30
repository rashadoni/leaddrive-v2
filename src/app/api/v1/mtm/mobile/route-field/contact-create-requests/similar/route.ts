/**
 * «Bu həkim deyil?» under v1 as well. Route Field 3.18.0 (Play, 2026-12-30)
 * asks for similar doctors under /api/v1 — its call passes 1 as the API
 * version — and every answer was a 404, so the question never came up and a
 * doctor of the base could be sent a second time. The same handler answers
 * here until no phone carries 3.18.0.
 */
export { POST } from "@/app/api/v2/mtm/mobile/route-field/contact-create-requests/similar/route"
