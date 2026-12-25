import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const page = readFileSync("src/app/(dashboard)/social-monitoring/page.tsx", "utf8")
const replyChannels = readFileSync("src/components/social/social-reply-channels-card.tsx", "utf8")

describe("Social Monitoring AI reply queue UI", () => {
  it("keeps the Agent available in Brand Protection workspaces and deep links", () => {
    expect(page).toContain('{ value: "agent" as const, label: t("views.agent")')
    expect(page).toContain('!["monitors", "mentions", "agent"].includes(nextView)')
    // «Cavablar» showed the findings once more; its address opens them.
    expect(page).toContain('view === "mentions" || view === "replies" ? <FindingsBoard')
  })

  it("keeps live controls disabled in Brand Protection mode", () => {
    expect(page).toContain('<SocialReplyChannelsCard brandProtectionOnly={brandProtectionOnly} />')
    expect(replyChannels).toContain('disabled={brandProtectionOnly || saving')
    expect(replyChannels).toContain('brandProtectionOnly ? ["dry_run"] as const : SEND_MODES')
  })
})
