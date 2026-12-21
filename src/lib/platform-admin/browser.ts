/**
 * The browser's half of the finger (lib/platform-admin/passkeys.ts). WebAuthn speaks in buffers and
 * the routes in base64url, so everything here is the translation between the two.
 */

import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server"

const toBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const text = atob(value.replace(/-/g, "+").replace(/_/g, "/"))
  const bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  return bytes
}
const fromBytes = (buffer: ArrayBuffer): string =>
  btoa(Array.from(new Uint8Array(buffer), (byte) => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

const descriptors = (list?: { id: string; transports?: string[] }[]): PublicKeyCredentialDescriptor[] | undefined =>
  list?.map(({ id, transports }) => ({ type: "public-key", id: toBytes(id), transports: transports as AuthenticatorTransport[] | undefined }))

export class PlatformError extends Error {
  constructor(public readonly code: string) { super(code) }
}

export async function callPlatform<T = unknown>(path: string, method: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/v1/platform/${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new PlatformError("OFFLINE")
  }
  const answer = await response.json().catch(() => null)
  if (!response.ok) throw new PlatformError(answer?.code ?? "FAILED")
  return answer as T
}

/** What the browser says when the person closed the window, waited too long or has no such device. */
function browserRefusal(error: unknown): PlatformError {
  const name = error instanceof Error ? error.name : ""
  if (name === "InvalidStateError") return new PlatformError("ALREADY_ADDED")
  if (name === "NotAllowedError" || name === "AbortError") return new PlatformError("CANCELLED")
  return new PlatformError("NO_FINGER_HERE")
}

export const fingerSupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential

/** Asks for the finger and has it checked: opens the session, or confirms the one that is open. */
export async function giveFinger(): Promise<void> {
  if (!fingerSupported()) throw new PlatformError("NO_FINGER_HERE")
  const { options } = await callPlatform<{ options: PublicKeyCredentialRequestOptionsJSON }>("finger", "POST", {})
  let credential: PublicKeyCredential
  try {
    credential = await navigator.credentials.get({
      publicKey: { ...options, challenge: toBytes(options.challenge), allowCredentials: descriptors(options.allowCredentials) } as PublicKeyCredentialRequestOptions,
    }) as PublicKeyCredential
  } catch (error) {
    throw browserRefusal(error)
  }
  const answer = credential.response as AuthenticatorAssertionResponse
  await callPlatform("finger/check", "POST", {
    response: {
      id: credential.id,
      rawId: credential.id,
      type: credential.type,
      authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
      clientExtensionResults: {},
      response: {
        authenticatorData: fromBytes(answer.authenticatorData),
        clientDataJSON: fromBytes(answer.clientDataJSON),
        signature: fromBytes(answer.signature),
        userHandle: answer.userHandle ? fromBytes(answer.userHandle) : undefined,
      },
    },
  })
}

/** `this` — the device the page is open on; `phone` — another one, by the square code it is shown. */
export async function addFinger(kind: "this" | "phone", replaces?: string | null): Promise<{ first: boolean }> {
  if (!fingerSupported()) throw new PlatformError("NO_FINGER_HERE")
  const { options } = await callPlatform<{ options: PublicKeyCredentialCreationOptionsJSON }>("devices", "POST", { kind })
  let credential: PublicKeyCredential
  try {
    credential = await navigator.credentials.create({
      publicKey: {
        ...options,
        challenge: toBytes(options.challenge),
        user: { ...options.user, id: toBytes(options.user.id) },
        excludeCredentials: descriptors(options.excludeCredentials),
      } as PublicKeyCredentialCreationOptions,
    }) as PublicKeyCredential
  } catch (error) {
    throw browserRefusal(error)
  }
  const answer = credential.response as AuthenticatorAttestationResponse
  return callPlatform("devices/check", "POST", {
    kind,
    replaces: replaces ?? null,
    response: {
      id: credential.id,
      rawId: credential.id,
      type: credential.type,
      authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
      clientExtensionResults: {},
      response: {
        attestationObject: fromBytes(answer.attestationObject),
        clientDataJSON: fromBytes(answer.clientDataJSON),
        transports: answer.getTransports?.() ?? [],
      },
    },
  })
}

/** A change of who may sign in: when the last finger is old, the page asks for it and repeats. */
export async function callWithFinger<T = unknown>(path: string, method: string, body?: unknown): Promise<T> {
  try {
    return await callPlatform<T>(path, method, body)
  } catch (error) {
    if (!(error instanceof PlatformError) || error.code !== "FINGER_AGAIN") throw error
    await giveFinger()
    return callPlatform<T>(path, method, body)
  }
}

const WORDS: Record<string, string> = {
  CANCELLED: "Отпечаток не получен. Нажмите ещё раз и приложите палец.",
  ALREADY_ADDED: "Это устройство уже добавлено. Войдите отпечатком.",
  NO_FINGER_HERE: "Этот браузер не умеет входить отпечатком. Откройте страницу в Chrome или Safari.",
  UNKNOWN_DEVICE: "Этого устройства нет в списке. Нажмите «Это новое устройство».",
  REMOVED_DEVICE: "Это устройство отключено, войти с него нельзя.",
  REFUSED: "Отпечаток не подошёл. Попробуйте ещё раз.",
  EXPIRED: "Время вышло. Начните сначала.",
  WRONG_PASSWORD: "Почта или пароль не подошли. Нужен пароль от учётки компании LeadDrive.",
  ALREADY_SET_UP: "Вход отпечатком уже настроен. Обновите страницу.",
  SECOND_FACTOR: "У учётки включён код второго шага. Начните из прежнего управления.",
  WRONG_CODE: "Код не подошёл. Проверьте и введите ещё раз.",
  INVALID: "Код введён не полностью.",
  TOO_MANY: "Слишком много попыток. Подождите и начните сначала.",
  MAIL_FAILED: "Письмо не ушло. Попробуйте через минуту.",
  NOT_READY: "Отдельный вход ещё не настроен.",
  CODE_FIRST: "Сначала введите код из письма.",
  LAST_DEVICE: "Это последнее устройство. Сначала добавьте другое.",
  NOT_PROVEN: "Сначала войдите с двух устройств и сделайте запасные коды.",
  REASON_REQUIRED: "Напишите причину.",
  CLIENT_OFF: "Клиент выключен. Сначала включите его.",
  SIGN_IN: "Вход закрылся. Войдите снова.",
  OFFLINE: "Нет связи с сервером. Проверьте интернет.",
}
export const platformErrorText = (error: unknown): string =>
  (error instanceof PlatformError && WORDS[error.code]) || "Не получилось. Попробуйте ещё раз."
export const platformErrorCode = (error: unknown) => (error instanceof PlatformError ? error.code : "FAILED")
