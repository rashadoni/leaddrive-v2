import { describe, expect, it, vi } from "vitest"
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
import { readable } from "@/lib/social/findings/store"

describe("text taken from a site's feed", () => {
  it("shows the sign, not its code, and leaves what is no code alone", () => {
    expect(readable("&ldquo;El Universo&rdquo; &#8212; A&amp;B &#x41;")).toBe("“El Universo” — A&B A")
    expect(readable("R&D; &foo; &#99999999; &amp;lt;")).toBe("R&D; &foo; &#99999999; &lt;")
  })
})
