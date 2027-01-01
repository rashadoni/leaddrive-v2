/**
 * gemini-live-1 for the order line's listed callers (owner, 2027-01-01:
 * «тогда её», «Да, готовь»): it answers in about a second with its own voice
 * and costs less, and it was silent twice that evening for every call at
 * once — so it is tried on named numbers only, and the station goes back to
 * the older model by itself when it fails.
 *
 * Which calls: those whose caller is listed in a private file beside the
 * line's grant, `zeytun-live-model.json`: { "phones": ["+994…"] }.
 *
 * No file, a file of another shape, a caller not listed, any failure: nothing
 * is added to the session and the call runs exactly as before.
 */
import { dirname, join } from "node:path"

import { readPrivate } from "./pharmacy/zeytun-private-file"
import { stationCaller } from "./station-live-chain"

/** What a station says, among its capabilities, when it can hold a call with the new model. */
export const STATION_LIVE_MODEL_CAPABILITY = "live-model-1"
export const LIVE_MODEL_FILE = "zeytun-live-model.json"
/** The one model a station with that capability knows by name. */
export const STATION_NEW_LIVE_MODEL = "gemini-live-1"

const PHONE = /^\+[1-9]\d{7,14}$/
const PHONES_MAX = 50

export function parseLiveModel(raw: unknown): string[] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const { phones } = raw as Record<string, unknown>
  if (!Array.isArray(phones) || phones.length > PHONES_MAX || !phones.every((phone) => typeof phone === "string" && PHONE.test(phone))) return null
  return phones as string[]
}

export type LiveModelDependencies = {
  config: () => Promise<unknown>
  /** The number the call came from, or null when the call is not known or is not one inbound call. */
  callerOf: (callId: string) => Promise<string | null>
}

const defaults: LiveModelDependencies = {
  async config() {
    const grant = process.env.ZEYTUN_INBOUND_PILOT_FILE
    return grant ? readPrivate(join(dirname(grant), LIVE_MODEL_FILE), 8192) : null
  },
  callerOf: stationCaller,
}

/** The model for this call, or null — the ordinary call. Never throws. */
export function createStationLiveModel(dependencies: LiveModelDependencies = defaults) {
  return async (callId: string): Promise<string | null> => {
    try {
      const phones = parseLiveModel(await dependencies.config())
      if (!phones?.length) return null
      const caller = await dependencies.callerOf(callId)
      return caller && phones.includes(caller) ? STATION_NEW_LIVE_MODEL : null
    } catch {
      return null
    }
  }
}
