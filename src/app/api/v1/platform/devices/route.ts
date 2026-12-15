import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { platformAnswer, platformOpenRoute, platformRefusal, platformRoute, setPlatformCookie } from "@/lib/platform-admin/route"
import { PLATFORM_DEVICE_COOKIE, PLATFORM_STEP_COOKIE } from "@/lib/platform-admin/host"
import { rightToAddDevice } from "@/lib/platform-admin/devices"
import { startNewFinger } from "@/lib/platform-admin/passkeys"
import { isFresh } from "@/lib/platform-admin/session"

const bodySchema = z.object({ kind: z.enum(["this", "phone"]) })

/** POST — the question a new device answers with its first finger. */
export const POST = platformOpenRoute(async ({ req, origin, session }) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return platformRefusal("INVALID", 400)
  const fresh = !!session && isFresh(session)
  const right = await rightToAddDevice(session, fresh, req.cookies.get(PLATFORM_DEVICE_COOKIE)?.value)
  if (!right) return session?.passkeyId && !fresh ? platformRefusal("FINGER_AGAIN", 403) : platformRefusal("CODE_FIRST", 403)
  const { options, stepToken } = await startNewFinger(right.user, parsed.data.kind, origin)
  const response = platformAnswer({ options })
  setPlatformCookie(response, PLATFORM_STEP_COOKIE, stepToken, 300)
  return response
})

/** GET — the devices that may sign in, for «this one instead of which?». */
export const GET = platformRoute({}, async ({ session }) => platformAnswer({
  devices: await runWithRlsBypass(() => prisma.platformPasskey.findMany({
    where: { userId: session.userId, revokedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, label: true },
  })),
}))
