/**
 * «This card changed» to the iPhones that keep it (Apple's pass update push):
 * an empty notification to APNs over HTTP/2, authenticated by the same Pass
 * Type ID certificate that signs the pass. The phone then asks our web service
 * for the new pass (apple-service.ts).
 *
 * `gone` — Apple says the token no longer belongs to a device (410), and the
 * registration is dropped.
 */
import { connect, constants } from "node:http2"
import type { AppleWalletConfig } from "./config"

const APNS_HOST = "https://api.push.apple.com"
const PUSH_TIMEOUT_MS = 10_000

export type PushOutcome = "sent" | "gone" | "failed"
export type PassPusher = (config: AppleWalletConfig, pushTokens: string[]) => Promise<Map<string, PushOutcome>>

export const pushPassUpdates: PassPusher = async (config, pushTokens) => {
  const outcomes = new Map<string, PushOutcome>()
  if (pushTokens.length === 0) return outcomes
  let session: ReturnType<typeof connect> | null = null
  try {
    session = connect(APNS_HOST, {
      cert: config.certPem,
      key: config.keyPem,
      ...(config.keyPassword ? { passphrase: config.keyPassword } : {}),
    })
    session.on("error", () => {})
    const open = session
    await Promise.all(
      pushTokens.map(
        (token) =>
          new Promise<void>((resolve) => {
            const settle = (outcome: PushOutcome) => {
              if (!outcomes.has(token)) outcomes.set(token, outcome)
              resolve()
            }
            try {
              const stream = open.request({
                [constants.HTTP2_HEADER_METHOD]: "POST",
                [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
                "apns-topic": config.passTypeId,
                "apns-push-type": "background",
                "apns-priority": "5",
                "content-type": "application/json",
              })
              stream.setTimeout(PUSH_TIMEOUT_MS, () => {
                stream.close()
                settle("failed")
              })
              stream.on("response", (headers) => {
                const status = Number(headers[constants.HTTP2_HEADER_STATUS])
                settle(status === 200 ? "sent" : status === 410 ? "gone" : "failed")
              })
              stream.on("error", () => settle("failed"))
              stream.on("close", () => settle("failed"))
              stream.resume()
              stream.end("{}")
            } catch {
              settle("failed")
            }
          }),
      ),
    )
  } catch {
    for (const token of pushTokens) if (!outcomes.has(token)) outcomes.set(token, "failed")
  } finally {
    session?.close()
  }
  return outcomes
}
