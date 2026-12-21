// @vitest-environment jsdom

/**
 * «Şərhlər» under each Instagram account on the channels screen (owner, 2026-12-08).
 *
 * Zeytun's employee had no way to switch Instagram comments on from the CRM: the «Qoş» tile asks
 * Instagram for Direct only, and the comments permission was a `?comments=1` link nobody types. Each
 * Instagram-Login account now says whether its comments come into the CRM, and an account without
 * them carries the one button that reconnects THIS account with the comments permission.
 *
 * Which number a connected channel row is.
 *
 * Three live WhatsApp channels in one workspace on 2026-11-10, and «Ayır» next to each: two rows said
 * only «WhatsApp Business Platform (API)» and the third added `984538588084578`, Meta's internal id
 * sitting in the deprecated `phoneNumber` column. Nothing on the screen said which number was which,
 * and disconnecting the wrong one is one click (owner: «тут не виден какой номер на каком ватсап
 * канале»).
 */

import {
  act,
  cloneElement,
  createElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The channel catalog is a grid of platform tiles, the way Social Monitoring connects accounts
 * (owner, 2026-10-03: «человек нажимает на иконку платформы и всё»).
 *
 * What each tile does is the contract checked here: WhatsApp asks from the tile itself which of
 * Meta's two paths to take and then opens its dialog (or opens its form when the server has no
 * Embedded Signup); Facebook and Instagram are
 * links into Meta's login; a platform that needs a key opens its form in a window over the catalog; VoIP
 * and integrations go to their own screens; telephony is not here (VoIP calls has its own menu entry). No
 * tile walks the user through the setup wizard's pages, and Edit on a connected channel opens the same window.
 */

const pushes = vi.hoisted(() => [] as string[])
const replaces = vi.hoisted(() => [] as string[])
const search = vi.hoisted(() => ({ current: new URLSearchParams() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn((href: string) => { pushes.push(href) }),
    replace: vi.fn((href: string) => { replaces.push(href) }),
    refresh: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
  }),
  useSearchParams: () => search.current,
}))

vi.mock("next-intl", () => ({
  useLocale: () => "az",
  useTranslations: () => {
    const translate = (key: string) => key
    translate.has = () => false
    return translate
  },
}))

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { organizationId: "org-1", organizationSlug: "acme" } },
  }),
}))

vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children?: ReactNode; [key: string]: unknown }) =>
    createElement("a", props, children),
}))

vi.mock("@/components/tour/tour-provider", () => ({
  useAutoTour: () => undefined,
}))

vi.mock("@/components/tour/tour-replay-button", () => ({
  TourReplayButton: () => null,
}))

vi.mock("@/components/help/help-button", () => ({
  HelpButton: () => null,
}))

vi.mock("@/components/delete-confirm-dialog", () => ({
  DeleteConfirmDialog: () => null,
}))

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open?: boolean; children?: ReactNode }) =>
    open ? createElement("div", null, children) : null,
  DialogContent: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogHeader: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement("h2", null, children),
  DialogFooter: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
}))

vi.mock("@/components/ui/button", () => ({
  Button: ({
    asChild,
    children,
    variant: _variant,
    size: _size,
    ...props
  }: {
    asChild?: boolean
    children?: ReactNode
    variant?: string
    size?: string
    [key: string]: unknown
  }) => {
    void _variant
    void _size
    if (asChild && isValidElement(children)) {
      return cloneElement(children as ReactElement<Record<string, unknown>>, props)
    }
    return createElement("button", props, children)
  },
}))

import ChannelsPage from "@/app/(dashboard)/settings/channels/page"

function stubMatchMedia() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
}

type ApiChannel = {
  id: string
  channelType: string
  configName: string
  pageId?: string | null
  isActive: boolean
  settings?: Record<string, unknown> | null
  hasAccessToken?: boolean
  phoneNumber?: string | null
}

async function flushMicrotasks(rounds = 16): Promise<void> {
  await act(async () => {
    for (let index = 0; index < rounds; index += 1) {
      await Promise.resolve()
    }
  })
}

describe("Instagram account rows — do its comments come into the CRM", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    stubMatchMedia()
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
      .IS_REACT_ACT_ENVIRONMENT = true
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  async function render(channels: ApiChannel[]) {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      const body = url.includes("/api/v1/channels/whatsapp/embedded-signup")
        ? { configured: true, appId: "2414060595720618", configId: "1142677331680804" }
        : url.includes("/api/v1/settings/telegram-bot")
          ? { success: true, data: { connected: false, botUsername: null, linkedUsers: 0 } }
          : { success: true, data: channels }
      return { ok: true, status: 200, json: async () => body }
    }))
    await act(async () => {
      root.render(createElement(ChannelsPage))
    })
    await flushMicrotasks(24)
  }

  const line = (id: string) =>
    container.querySelector<HTMLElement>(`[data-testid="channel-row-${id}"] [data-testid="instagram-comments-line"]`)

  const ig = (id: string, configName: string, settings: Record<string, unknown>): ApiChannel =>
    ({ id, channelType: "instagram", configName, pageId: `17841${id.length}`, isActive: true, hasAccessToken: true, settings })

  it("offers «Şərhləri qoş» on an account connected for Direct only, reconnecting that very account", async () => {
    await render([ig("ig-zeytun", "@zeytunpharma", {
      igLogin: true, username: "zeytunpharma",
      grantedScopes: ["instagram_business_basic", "instagram_business_manage_messages"],
    })])

    expect(line("ig-zeytun")?.dataset.state).toBe("off")
    expect(line("ig-zeytun")?.textContent).toContain("Şərhlər CRM-ə gəlmir")
    // Until Meta approves the permission for everyone, the account must be a tester first — said in words.
    expect(line("ig-zeytun")?.textContent).toContain("Tester Invites")
    const button = container.querySelector<HTMLAnchorElement>(`[data-testid="channel-row-ig-zeytun"] [data-testid="instagram-comments-connect"]`)!
    expect(button.textContent).toBe("Şərhləri qoş")
    const href = new URL(button.getAttribute("href")!, "https://zeytun.leaddrivecrm.org")
    expect(href.pathname).toBe("/api/v1/social/oauth/instagram/start")
    expect(href.searchParams.get("comments")).toBe("1")
    expect(href.searchParams.get("channelId")).toBe("ig-zeytun")
    expect(href.searchParams.get("from")).toBe("channels-instagram")
  })

  it("says comments come in, with no button, once the account granted them", async () => {
    await render([ig("ig-fanum", "@leaddrive.az", {
      igLogin: true,
      grantedScopes: ["instagram_business_basic", "instagram_business_manage_messages", "instagram_business_manage_comments"],
    })])

    expect(line("ig-fanum")?.dataset.state).toBe("on")
    expect(line("ig-fanum")?.textContent).toContain("Şərhlər CRM-ə gəlir")
    expect(container.querySelector('[data-testid="instagram-comments-connect"]')).toBeNull()
  })

  it("offers the button when the row never recorded what was granted (connected before it was kept)", async () => {
    await render([ig("ig-old", "@noreva_azerbaijan", { igLogin: true })])
    expect(line("ig-old")?.dataset.state).toBe("off")
  })

  it("leaves a Facebook-Login Instagram row and an App Review staging row alone", async () => {
    await render([
      ig("ig-fb", "Instagram via Page", { pageAccessTokenSource: "facebook" }),
      ig("ig-review", "@rentacarazerbaijan (App Review)", { igLogin: true, appReviewOnly: true }),
    ])
    expect(line("ig-fb")).toBeNull()
    expect(line("ig-review")).toBeNull()
  })
})
