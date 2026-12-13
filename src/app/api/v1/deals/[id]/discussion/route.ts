import { discussionRoutes } from "@/lib/discussions/routes"

/** «Müzakirə»: the staff talk about the deal in its card (src/lib/discussions/routes.ts). */
const routes = discussionRoutes("deal").discussion

export const GET = routes.GET
export const POST = routes.POST
export const PATCH = routes.PATCH
