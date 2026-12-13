import { platformAnswer, platformOpenRoute, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_STEP_COOKIE } from "@/lib/platform-admin/host"
import { startFinger } from "@/lib/platform-admin/passkeys"

/** POST — the question a device answers with a finger. */
export const POST = platformOpenRoute(async ({ origin }) => {
  const { options, stepToken } = await startFinger(origin)
  const response = platformAnswer({ options })
  setPlatformCookie(response, PLATFORM_STEP_COOKIE, stepToken, 300)
  return response
})
