import { authorizationServer } from "@/lib/mcp/http"

export const dynamic = "force-dynamic"
export const GET = () => authorizationServer()
