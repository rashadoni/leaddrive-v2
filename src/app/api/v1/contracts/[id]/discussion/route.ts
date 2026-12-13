import { discussionRoutes } from "@/lib/discussions/routes"

/** «Müzakirə»: the staff talk about the contract in its card (src/lib/discussions/routes.ts). */
const routes = discussionRoutes("contract").discussion

export const GET = routes.GET
export const POST = routes.POST
export const PATCH = routes.PATCH
