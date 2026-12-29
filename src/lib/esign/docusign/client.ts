/**
 * DocuSign eSignature REST API v2.1 — the few calls a contract needs, without their SDK.
 *
 * Signing in is the JWT Grant: the organization's own integration key, the user the CRM acts for and the
 * RSA key of the integration. No refresh token that dies in a month; the person agrees once, in a browser
 * (`consentUrl`), and DocuSign answers `consent_required` until they have.
 *
 * Every address is checked before a token goes to it: the REST host comes from DocuSign's own answer
 * (`/oauth/userinfo` → `base_uri`) and is accepted only inside DocuSign's domains.
 */
import { createPrivateKey, createSign, type KeyObject } from "node:crypto"

export type DocuSignEnvironment = "demo" | "production"

export interface DocuSignCredentials {
  /** The integration key (client id) — a GUID. */
  integrationKey: string
  /** The user the CRM sends as — a GUID, not an e-mail. */
  userId: string
  /** PEM, RSA. */
  privateKey: string
  environment: DocuSignEnvironment
}

export interface DocuSignAccount {
  accountId: string
  accountName: string
  /** `https://…docusign.net`, without a path. */
  baseUri: string
}

export type DocuSignErrorCode =
  /** The user has not agreed to the integration yet. */
  | "consent_required"
  /** The key, the user or the RSA key is not accepted. */
  | "bad_credentials"
  /** DocuSign read the request and said no; nothing was made. */
  | "refused"
  | "not_found"
  /** No answer, or an answer that says nothing about what happened: the request may have been carried out. */
  | "unavailable"

export class DocuSignError extends Error {
  constructor(
    readonly code: DocuSignErrorCode,
    /** DocuSign's own words, for the log and the administrator — never a token or a key. */
    readonly detail: string,
    readonly apiCode: string | null = null,
  ) {
    super(`DocuSign: ${code}${apiCode ? ` (${apiCode})` : ""}`)
    this.name = "DocuSignError"
  }
}

const AUTH_HOST: Record<DocuSignEnvironment, string> = { demo: "account-d.docusign.com", production: "account.docusign.com" }
const SCOPE = "signature impersonation"
const REQUEST_TIMEOUT_MS = 30_000

/** A PEM as people paste it: with «\n» written out, or with Windows line ends. Null — not an RSA private key. */
export function readPrivateKey(value: string): KeyObject | null {
  try {
    const key = createPrivateKey(value.trim().replace(/\\n/g, "\n").replace(/\r\n/g, "\n"))
    return key.asymmetricKeyType === "rsa" ? key : null
  } catch {
    return null
  }
}

/** Where the person agrees, once. `redirectUri` has to be among the integration's Redirect URIs. */
export function consentUrl(credentials: Pick<DocuSignCredentials, "integrationKey" | "environment">, redirectUri: string): string {
  const query = new URLSearchParams({ response_type: "code", scope: SCOPE, client_id: credentials.integrationKey, redirect_uri: redirectUri })
  return `https://${AUTH_HOST[credentials.environment]}/oauth/auth?${query.toString().replace(/\+/g, "%20")}`
}

/** Our name for a person on the envelope: their place among everybody on it, in signing order. */
export const recipientIdOf = (index: number) => String(index + 1)

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url")

export function jwtAssertion(credentials: DocuSignCredentials, now: Date): string {
  const key = readPrivateKey(credentials.privateKey)
  if (!key) throw new DocuSignError("bad_credentials", "The RSA private key cannot be read")
  const iat = Math.floor(now.getTime() / 1000)
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))
  const body = b64url(
    JSON.stringify({ iss: credentials.integrationKey, sub: credentials.userId, aud: AUTH_HOST[credentials.environment], iat, exp: iat + 3600, scope: SCOPE }),
  )
  const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(key)
  return `${head}.${body}.${b64url(signature)}`
}

/** An https address of DocuSign's own, host only; null for anything else. */
export function docuSignHost(value: unknown): string | null {
  if (typeof value !== "string") return null
  try {
    const url = new URL(value)
    const ours = /(^|\.)docusign\.(net|com)$/i.test(url.hostname)
    return url.protocol === "https:" && ours && !url.port ? `https://${url.hostname}` : null
  } catch {
    return null
  }
}

async function call(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  } catch (error) {
    throw new DocuSignError("unavailable", error instanceof Error ? error.name : "network")
  }
}

async function refusal(response: Response): Promise<DocuSignError> {
  const body = (await response.json().catch(() => null)) as { errorCode?: unknown; message?: unknown; error?: unknown; error_description?: unknown } | null
  const apiCode = typeof body?.errorCode === "string" ? body.errorCode : typeof body?.error === "string" ? body.error : null
  const detail = String(body?.message ?? body?.error_description ?? apiCode ?? `HTTP ${response.status}`).slice(0, 300)
  // 429 — refused before it was looked at, but the same request is good a minute later.
  if (response.status >= 500 || response.status === 429 || response.status === 408) return new DocuSignError("unavailable", detail, apiCode)
  if (response.status === 401) return new DocuSignError("bad_credentials", detail, apiCode)
  if (response.status === 404) return new DocuSignError("not_found", detail, apiCode)
  return new DocuSignError("refused", detail, apiCode)
}

export async function requestToken(credentials: DocuSignCredentials, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const response = await call(`https://${AUTH_HOST[credentials.environment]}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwtAssertion(credentials, now) }).toString(),
  })
  if (!response.ok) {
    const error = await refusal(response)
    if (error.apiCode === "consent_required") throw new DocuSignError("consent_required", error.detail, error.apiCode)
    if (error.code === "refused") throw new DocuSignError("bad_credentials", error.detail, error.apiCode)
    throw error
  }
  const body = (await response.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null
  if (typeof body?.access_token !== "string" || !body.access_token) throw new DocuSignError("unavailable", "no access token in the answer")
  const seconds = Number(body.expires_in)
  return { token: body.access_token, expiresAt: new Date(now.getTime() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000) }
}

/** The account the user sends from: the one asked for, otherwise their default one. */
export async function readAccount(credentials: DocuSignCredentials, token: string, accountId?: string | null): Promise<DocuSignAccount> {
  const response = await call(`https://${AUTH_HOST[credentials.environment]}/oauth/userinfo`, { headers: { Authorization: `Bearer ${token}` } })
  if (!response.ok) throw await refusal(response)
  const body = (await response.json().catch(() => null)) as { accounts?: Array<Record<string, unknown>> } | null
  const accounts = Array.isArray(body?.accounts) ? body.accounts : []
  const isDefault = (value: unknown) => value === true || value === "true"
  const found = accountId ? accounts.find((account) => account.account_id === accountId) : (accounts.find((account) => isDefault(account.is_default)) ?? accounts[0])
  const baseUri = docuSignHost(found?.base_uri)
  if (!found || typeof found.account_id !== "string" || !baseUri) throw new DocuSignError("bad_credentials", "The user has no such DocuSign account")
  return { accountId: found.account_id, accountName: typeof found.account_name === "string" ? found.account_name : "", baseUri }
}

export interface DocuSignRecipient {
  recipientId: string
  status: string
  deliveredAt: Date | null
  signedAt: Date | null
  declinedAt: Date | null
  declinedReason: string | null
  /** The mail server of the address answered instead of a person: the address is probably wrong. */
  bounced: boolean
}

export interface DocuSignEnvelopeState {
  status: string
  completedAt: Date | null
  voidedReason: string | null
  signers: DocuSignRecipient[]
}

const moment = (value: unknown): Date | null => {
  if (typeof value !== "string" || !value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null)

/** One organization's DocuSign: an account and a token that is good now. */
export class DocuSignApi {
  constructor(
    private readonly account: DocuSignAccount,
    private readonly token: string,
  ) {}

  private url(path: string) {
    return `${this.account.baseUri}/restapi/v2.1/accounts/${encodeURIComponent(this.account.accountId)}${path}`
  }

  private async json(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
    const response = await call(this.url(path), {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
    })
    if (!response.ok) throw await refusal(response)
    return ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>
  }

  /** Makes the envelope and sends it; DocuSign's id of it. */
  async createEnvelope(definition: Record<string, unknown>): Promise<{ envelopeId: string; status: string }> {
    const body = await this.json("/envelopes", { method: "POST", body: JSON.stringify(definition) })
    // Made, as far as anybody can tell, and we do not know its name: «unavailable», so the caller looks for it.
    if (typeof body.envelopeId !== "string") throw new DocuSignError("unavailable", "no envelope id in the answer")
    return { envelopeId: body.envelopeId, status: String(body.status ?? "sent") }
  }

  /** The envelope made under our own id, if there is one: DocuSign keeps the pair for seven days. */
  async findByTransaction(transactionId: string): Promise<{ envelopeId: string; status: string } | null> {
    const body = await this.json(`/envelopes?${new URLSearchParams({ transaction_ids: transactionId })}`)
    const found = (Array.isArray(body.envelopes) ? body.envelopes : [])[0] as Record<string, unknown> | undefined
    return typeof found?.envelopeId === "string" ? { envelopeId: found.envelopeId, status: String(found.status ?? "") } : null
  }

  async readEnvelope(envelopeId: string): Promise<DocuSignEnvelopeState> {
    const body = await this.json(`/envelopes/${encodeURIComponent(envelopeId)}?include=recipients`)
    const recipients = (body.recipients ?? {}) as { signers?: Array<Record<string, unknown>> }
    return {
      status: String(body.status ?? "").toLowerCase(),
      completedAt: moment(body.completedDateTime),
      voidedReason: text(body.voidedReason),
      signers: (Array.isArray(recipients.signers) ? recipients.signers : []).map((signer) => ({
        recipientId: String(signer.recipientId ?? ""),
        status: String(signer.status ?? "").toLowerCase(),
        deliveredAt: moment(signer.deliveredDateTime),
        signedAt: moment(signer.signedDateTime),
        declinedAt: moment(signer.declinedDateTime),
        declinedReason: text(signer.declinedReason),
        bounced: String(signer.status ?? "").toLowerCase() === "autoresponded" || Boolean(text(signer.autoRespondedReason)),
      })),
    }
  }

  /** Withdraws an envelope that is still out. */
  async voidEnvelope(envelopeId: string, reason: string): Promise<void> {
    await this.json(`/envelopes/${encodeURIComponent(envelopeId)}`, { method: "PUT", body: JSON.stringify({ status: "voided", voidedReason: reason.slice(0, 200) }) })
  }

  /** The invitation again, to whoever's turn it is. */
  async resendEnvelope(envelopeId: string): Promise<void> {
    await this.json(`/envelopes/${encodeURIComponent(envelopeId)}?resend_envelope=true`, { method: "PUT", body: "{}" })
  }

  /** The signed document with DocuSign's certificate of completion, as one PDF. */
  async signedPdf(envelopeId: string): Promise<Buffer> {
    const response = await call(this.url(`/envelopes/${encodeURIComponent(envelopeId)}/documents/combined?certificate=true`), {
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/pdf" },
    })
    if (!response.ok) throw await refusal(response)
    const bytes = Buffer.from(await response.arrayBuffer().catch(() => new ArrayBuffer(0)))
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new DocuSignError("unavailable", "the answer is not a PDF")
    return bytes
  }
}
