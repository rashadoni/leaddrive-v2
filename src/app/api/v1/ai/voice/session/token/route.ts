import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"
import { consoleSpeechConfig } from "@/lib/ai/voice/console-speech"
import { z } from "zod"
import { withRlsAuth } from "@/lib/with-rls"
import { prisma } from "@/lib/prisma"
import { checkRateLimit } from "@/lib/rate-limit"
import { checkVoicePilotAccess } from "@/lib/ai/voice/gate"
import { getOrgModuleContext } from "@/lib/api-auth"
import { accessibleVoiceSectionKeys } from "@/lib/ai/voice/read-access"
import { MAX_SESSION_SECONDS, voiceWritesEnabled } from "@/lib/ai/voice/config"
import { aiKeyOrRefusal, isAiUnavailable } from "@/lib/ai/gateway"
import {
  createGeminiLiveToken,
  GEMINI_LIVE_API_VERSION,
} from "@/lib/ai/voice/gemini-live"
import { guardInteractiveJsonMutation } from "@/lib/social/review-apply-request"
import { geminiVoiceMarker } from "@/lib/ai/voice/session-marker"
import { VOICE_AUDIO_MODES } from "@/lib/ai/voice/audio-policy"

const bodySchema = z.object({
  voiceSessionId: z.string().min(6).max(64),
  /**
   * Which room the user is in. A closed enum, not a set of tuning knobs: the
   * browser picks between two policies this file owns, and cannot loosen the
   * detector, the model, the prompt or the tools by editing a request.
   */
  audioMode: z.enum(VOICE_AUDIO_MODES).optional(),
}).strict()

/**
 * Mint the browser a one-use Gemini Live credential.
 *
 * The authenticated user, tenant, RBAC sections, model, voice, system prompt,
 * tools, VAD and transcription settings are all derived or locked server-side.
 * The long-lived Gemini API key never crosses this boundary.
 */
export const POST = withRlsAuth("ai", "read", async (req, auth) => {
  const mutationGuard = guardInteractiveJsonMutation(req)
  if (mutationGuard) return mutationGuard
  const gate = await checkVoicePilotAccess(auth)
  if (!gate.ok) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  if (!checkRateLimit(`voice:token:${auth.orgId}:${auth.userId}`, { maxRequests: 6, windowMs: 60_000 })) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 })
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })

  const session = await prisma.voiceSession.findFirst({
    where: {
      id: parsed.data.voiceSessionId,
      organizationId: auth.orgId,
      userId: auth.userId,
      status: "active",
    },
    select: { locale: true, expiresAt: true },
  })
  if (!session || session.expiresAt <= new Date()) {
    return NextResponse.json({ error: "Session expired" }, { status: 409 })
  }

  // The organization's own Gemini key or the platform's (src/lib/ai/gateway);
  // on the platform's, its monthly AI limit must not be spent.
  const access = await aiKeyOrRefusal(auth.orgId, "gemini", "voice-assistant")
  if (isAiUnavailable(access)) return NextResponse.json({ error: "Voice provider unavailable", reason: access.reason }, { status: 503 })
  const apiKey = access.apiKey

  const [me, orgCtx] = await Promise.all([
    prisma.user.findFirst({
      where: { id: auth.userId, organizationId: auth.orgId },
      select: { name: true },
    }),
    getOrgModuleContext(auth.orgId),
  ])
  const allowedSections = accessibleVoiceSectionKeys(auth.role, orgCtx)

  // This nullable legacy provider-id column is the durable one-shot latch. Its
  // historical name is retained to avoid a risky schema migration for a value
  // that is never exposed as a provider conversation id.
  const nonce = randomUUID()
  const mintingMarker = geminiVoiceMarker("minting", nonce)
  const issuedMarker = geminiVoiceMarker("issued", nonce)
  const claimed = await prisma.voiceSession.updateMany({
    where: {
      id: parsed.data.voiceSessionId,
      organizationId: auth.orgId,
      userId: auth.userId,
      status: "active",
      expiresAt: { gt: new Date() },
      elevenlabsConversationId: null,
    },
    data: { elevenlabsConversationId: mintingMarker },
  })
  if (claimed.count !== 1) {
    return NextResponse.json({ error: "Session already connecting or connected" }, { status: 409 })
  }

  try {
    const credential = await createGeminiLiveToken({
      apiKey,
      locale: session.locale,
      firstName: (me?.name ?? "").trim().split(/\s+/)[0] ?? "",
      allowedSections,
      maxSessionSeconds: MAX_SESSION_SECONDS,
      ...(parsed.data.audioMode ? { audioMode: parsed.data.audioMode } : {}),
      // Resolved here and sealed into the token: the tools and the prompt the
      // model receives must agree with the switch, or it will offer to prepare
      // actions the server then refuses.
      writesEnabled: voiceWritesEnabled(),
      // Голос линии: вкладка озвучивает текст ответа (console-speech.ts).
      speechRelay: consoleSpeechConfig() !== null,
    })

    const finalized = await prisma.voiceSession.updateMany({
      where: {
        id: parsed.data.voiceSessionId,
        organizationId: auth.orgId,
        userId: auth.userId,
        status: "active",
        elevenlabsConversationId: mintingMarker,
      },
      data: { elevenlabsConversationId: issuedMarker },
    })
    if (finalized.count !== 1) {
      return NextResponse.json({ error: "Session is no longer active" }, { status: 409 })
    }

    return NextResponse.json(
      {
        data: {
          token: credential.token,
          expiresAt: credential.expiresAt,
          // The id sealed into this token, not a second read of the env.
          model: credential.model,
          apiVersion: GEMINI_LIVE_API_VERSION,
          connectionId: nonce,
        },
      },
      { headers: { "Cache-Control": "no-store, private" } },
    )
  } catch {
    // A failed mint remains claimed. Whether Google received the request is not
    // safely knowable for transport/time-out failures; reopening the same CRM
    // session could mint a second paid credential. The client's bounded /end
    // call settles this attempt, and a new click starts a new CRM session.
    console.error("[voice] Gemini Live token mint failed")
    return NextResponse.json({ error: "Voice provider unavailable" }, { status: 502 })
  }
})
