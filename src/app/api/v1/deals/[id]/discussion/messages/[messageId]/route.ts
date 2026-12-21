import { discussionRoutes } from "@/lib/discussions/routes"

const routes = discussionRoutes("deal").message

export const PATCH = routes.PATCH
export const DELETE = routes.DELETE
