/**
 * A device with a fingerprint, in software: makes a P-256 key per site and signs what a browser's
 * WebAuthn would. What the routes receive is byte for byte the shape a phone sends, so the server's own
 * verification (@simplewebauthn/server) runs for real.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto"

const b64 = (bytes: Buffer | Uint8Array) => Buffer.from(bytes).toString("base64url")
const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest()

/** The few CBOR shapes an attestation needs. */
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255])
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === "string") return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), Buffer.from(value)])
  if (value instanceof Map) return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])])
  throw new Error("unsupported")
}

interface Options { origin?: string; rpId?: string; userVerified?: boolean }

export class SoftAuthenticator {
  readonly id = b64(randomBytes(32))
  private readonly key: KeyObject
  private readonly cose: Buffer
  private counter = 0

  constructor(private readonly origin: string, private readonly rpId: string) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
    this.key = privateKey
    const jwk = publicKey.export({ format: "jwk" })
    this.cose = cbor(new Map<number, unknown>([
      [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")],
    ]))
  }

  private authData(options: Options, attested: boolean): Buffer {
    const flags = 0x01 | (options.userVerified === false ? 0 : 0x04) | (attested ? 0x40 : 0)
    const count = Buffer.alloc(4)
    count.writeUInt32BE(++this.counter)
    const id = Buffer.from(this.id, "base64url")
    return Buffer.concat([
      sha256(options.rpId ?? this.rpId), Buffer.from([flags]), count,
      ...(attested ? [Buffer.alloc(16), Buffer.from([0, id.length]), id, this.cose] : []),
    ])
  }
  private clientData(type: "webauthn.create" | "webauthn.get", challenge: string, options: Options): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: options.origin ?? this.origin, crossOrigin: false }))
  }

  create(challenge: string, options: Options = {}) {
    const attestationObject = cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", this.authData(options, true)]]))
    return {
      id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON: b64(this.clientData("webauthn.create", challenge, options)), attestationObject: b64(attestationObject), transports: ["internal"] },
    }
  }

  get(challenge: string, options: Options = {}) {
    const authenticatorData = this.authData(options, false)
    const clientDataJSON = this.clientData("webauthn.get", challenge, options)
    const signature = createSign("sha256").update(Buffer.concat([authenticatorData, sha256(clientDataJSON)])).sign(this.key)
    return {
      id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {},
      response: { authenticatorData: b64(authenticatorData), clientDataJSON: b64(clientDataJSON), signature: b64(signature) },
    }
  }
}
