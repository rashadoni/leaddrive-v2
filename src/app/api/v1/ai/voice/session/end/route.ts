import { NextResponse } from "next/server"
import { prisma, logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { cancelUnfinishedSessionDrafts } from "@/lib/ai/voice/action-draft"
import { settleVoiceSeconds } from "@/lib/ai/voice/budget"
import { voiceScopedWhere } from "@/lib/ai/voice/scoped-where"
import { MAX_SESSION_SECONDS } from "@/lib/ai/voice/config"
import { voiceMarkerIsPreConnection } from "@/lib/ai/voice/session-marker"
import { parseLiveUsage } from "@/lib/ai/voice/live-usage"

/**
 * Confirmed end of a conversation: close the row and hand back the unused part
 * of the reservation.
 *
 * The close is a single guarded UPDATE off `status: "active"`, so a double
 * "end" (user clicks stop as the reaper fires) cannot refund twice.
 */
/** Код причины из консоли — или «unknown», если пришло что-то кроме короткого кода. */
function voiceEndReason(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9_]{1,40}$/.test(value) ? value : "unknown"
}

export const POST = withRlsAuth("ai", "read", async (req, auth) => {
  const body = await req.json().catch(() => null)
  const { voiceSessionId, elapsedSeconds, usage, reason } = (body ?? {}) as {
    voiceSessionId?: unknown
    elapsedSeconds?: unknown
    /** Gemini Live's token counts, as the console added up its turns (live-usage.ts). */
    usage?: unknown
    /** Why the console ended it: «user», «idle», «page_unload», «response_timeout»… */
    reason?: unknown
  }
  const liveUsage = parseLiveUsage(usage)
  if (typeof voiceSessionId !== "string" || !voiceSessionId) {
    return NextResponse.json({ error: "voiceSessionId required" }, { status: 400 })
  }

  // null -> minting -> issued -> connected may race with stop. Four bounded
  // exact-marker CAS attempts classify the state that actually won.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const session = await prisma.voiceSession.findFirst({
      where: voiceScopedWhere(auth.orgId, { id: voiceSessionId, userId: auth.userId }),
      select: {
        id: true,
        status: true,
        reservedSeconds: true,
        startedAt: true,
        elevenlabsConversationId: true,
      },
    })
    if (!session) {
      if (attempt === 0) {
        return NextResponse.json({ error: "Session not found" }, { status: 404 })
      }
      return NextResponse.json({ data: { alreadyClosed: true } })
    }
    if (session.status !== "active") {
      return NextResponse.json({ data: { alreadyClosed: true } })
    }

    const now = new Date()
    const marker = session.elevenlabsConversationId
    // Provider-neutral so a session that was in flight during a provider
    // migration still settles conservatively.
    const isPreConnection = voiceMarkerIsPreConnection(marker)
    const wallClock = Math.ceil((now.getTime() - session.startedAt.getTime()) / 1000)
    const clientClaim = typeof elapsedSeconds === "number" && elapsedSeconds >= 0 ? elapsedSeconds : 0
    const connectedBilled = Math.min(
      session.reservedSeconds || MAX_SESSION_SECONDS,
      Math.max(wallClock, clientClaim),
    )
    const billed = isPreConnection ? 0 : connectedBilled
    const terminalStatus = isPreConnection ? "never_connected" : "ended"

    const closed = await prisma.voiceSession.updateMany({
      where: voiceScopedWhere(auth.orgId, {
        id: voiceSessionId,
        userId: auth.userId,
        status: "active",
        elevenlabsConversationId: marker,
      }),
      data: { status: terminalStatus, endedAt: now, billedSeconds: billed },
    })
    if (closed.count !== 1) continue

    // Разговор кончился — кончился и его незавершённый черновик. Иначе он
    // остаётся висеть невидимым состоянием сессии, которое пользователь не
    // может ни увидеть, ни убрать (см. cancelUnfinishedSessionDrafts).
    const cancelledDrafts = await cancelUnfinishedSessionDrafts(auth.orgId, session.id, "session_ended", now)

    // Settle the same month in which the reservation was made. This matters
    // for a session that crosses a month boundary by a few minutes.
    if (liveUsage) await settleVoiceSeconds(auth.orgId, auth.userId, session.reservedSeconds, billed, session.startedAt, liveUsage)
    else await settleVoiceSeconds(auth.orgId, auth.userId, session.reservedSeconds, billed, session.startedAt)

    // Почему кончился разговор — рядом с остальными его следами. Консоль слала
    // причину всегда, а маршрут её выбрасывал: разбор показа 2026-12-07 пришлось
    // собирать по журналу nginx. Только короткий код, никакого текста.
    const endReason = voiceEndReason(reason)
    try {
      await prisma.voiceSessionTurn.create({
        data: {
          organizationId: auth.orgId,
          voiceSessionId: session.id,
          role: "tool",
          toolName: "voice_session_end",
          text: `${endReason} ${JSON.stringify({ seconds: billed })}`,
        },
      })
    } catch {
      // Пропавшая строка журнала не должна стоить человеку закрытия разговора.
    }

    await logAudit(auth.orgId, "voice_session_ended", "voice_session", session.id, undefined, {
      userId: auth.userId,
      newValue: { billedSeconds: billed, status: terminalStatus, cancelledDrafts, reason: endReason },
    })

    // Ответ не меняется: число отменённых черновиков нужно журналу, а не
    // клиенту, и контракт этого роута ломать незачем.
    return NextResponse.json({ data: { billedSeconds: billed } })
  }

  return NextResponse.json({ data: { alreadyClosed: true } })
})
