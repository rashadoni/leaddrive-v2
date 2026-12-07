// @vitest-environment jsdom
/**
 * The browser's own page translation is kept off the CRM (src/app/layout.tsx).
 *
 * Zeytun, 2026-12-07: a colleague got «Xəta baş verdi» on /boards on every try,
 * and nobody else did. The page reported itself (client_error, src/lib/telemetry/client-error.ts):
 * NotFoundError, "Failed to execute 'removeChild' on 'Node': The node to be removed
 * is not a child of this node." — thrown where React deletes a text node. That is
 * Chrome's translation: it wraps every text node in <font> tags, and the next
 * render that removes a text node finds it under a <font> instead of where React
 * put it. The first case below does exactly that to a real React tree.
 *
 * jsdom does not translate, so what the browser does with translate="no" cannot
 * run here; the other cases hold every document of the app to carrying it.
 */
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { createElement, type ReactElement } from "react"
import { createRoot } from "react-dom/client"
import { act } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { beforeAll, describe, expect, it, vi } from "vitest"

const request = vi.hoisted(() => ({ pathname: null as string | null }))

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => ({ get: (name: string) => (name === "x-request-pathname" ? request.pathname : null) })),
}))
vi.mock("next-intl/server", () => ({
  getLocale: vi.fn(async () => "az"),
  getMessages: vi.fn(async () => ({ auth: {}, portal: {} })),
  getTimeZone: vi.fn(async () => "Asia/Baku"),
}))
vi.mock("sonner", () => ({ Toaster: () => null }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }))
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }))

import RootLayout from "@/app/layout"
import GlobalError from "@/app/global-error"

beforeAll(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

/** What Chrome's translation does to a page: every text node goes inside <font><font>…</font></font>. */
function translateLikeChrome(root: Node) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  for (const text of texts) {
    const outer = document.createElement("font")
    const inner = document.createElement("font")
    text.parentNode!.insertBefore(outer, text)
    outer.appendChild(inner)
    inner.appendChild(text)
  }
}

function BoardCount({ loading, count }: { loading: boolean; count: number }) {
  return createElement("p", null, loading ? "Yüklənir..." : null, `${count} lövhə`)
}

describe("a page the browser has translated", () => {
  it("falls into the error screen the first time React removes a text node", async () => {
    const container = document.createElement("div")
    document.body.appendChild(container)
    const crashes: unknown[] = []
    const root = createRoot(container, { onUncaughtError: (error) => crashes.push(error) })

    await act(async () => root.render(createElement(BoardCount, { loading: true, count: 0 })))
    expect(container.textContent).toBe("Yüklənir...0 lövhə")

    translateLikeChrome(container)
    // act() hands the commit's error back to whoever rendered; in the browser it reaches the error page.
    try {
      await act(async () => root.render(createElement(BoardCount, { loading: false, count: 12 })))
    } catch (error) {
      crashes.push(error)
    }

    expect(crashes).toHaveLength(1)
    const crash = crashes[0] as DOMException
    // The very error the colleague's browser reported from /boards.
    expect(crash.name).toBe("NotFoundError")
    expect(crash.message).toMatch(/not a child of this node/)
    root.unmount()
    container.remove()
  })

  it("renders fine when nothing has touched its text", async () => {
    const container = document.createElement("div")
    const crashes: unknown[] = []
    const root = createRoot(container, { onUncaughtError: (error) => crashes.push(error) })
    await act(async () => root.render(createElement(BoardCount, { loading: true, count: 0 })))
    await act(async () => root.render(createElement(BoardCount, { loading: false, count: 12 })))
    expect(crashes).toHaveLength(0)
    expect(container.textContent).toBe("12 lövhə")
    root.unmount()
  })
})

/** The <html> element and its <head> children the real root layout renders for `pathname`. */
async function documentFor(pathname: string) {
  request.pathname = pathname
  const html = (await RootLayout({ children: null })) as ReactElement<{ translate?: string; lang?: string; children: unknown }>
  const parts = ([] as unknown[]).concat(html.props.children)
  const head = parts.find((part) => (part as ReactElement)?.type === "head") as ReactElement<{ children: unknown }>
  const metas = ([] as unknown[]).concat(head.props.children)
    .filter((child): child is ReactElement<{ name?: string; content?: string }> => (child as ReactElement)?.type === "meta")
    .map((meta) => ({ name: meta.props.name, content: meta.props.content }))
  return { html, metas }
}

describe("the browser is told not to translate", () => {
  it.each(["/boards", "/boards/mine", "/deals/synthetic-id", "/login", "/q/synthetic-token", "/k/synthetic-token", "/sign/synthetic-token"])(
    "the document of %s",
    async (pathname) => {
      const { html, metas } = await documentFor(pathname)
      expect(html.type).toBe("html")
      expect(html.props.translate).toBe("no")
      // Its language is still named: screen readers and spell-check read it.
      expect(html.props.lang).toBe("az")
      expect(metas).toContainEqual({ name: "google", content: "notranslate" })
    },
  )

  it("the crash page, which renders a document of its own", () => {
    const markup = renderToStaticMarkup(
      createElement(GlobalError, { error: Object.assign(new Error("synthetic"), { digest: undefined }), reset: () => {} }),
    )
    expect(markup).toMatch(/^<html [^>]*translate="no"/)
  })

  it("every <html> the app renders", () => {
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.tsx$/.test(name)) files.push(path)
      }
    }
    walk(join(process.cwd(), "src/app"))
    const documents = files
      .map((file) => ({ file, tags: readFileSync(file, "utf8").match(/<html\b[^>]*>/g) ?? [] }))
      .filter(({ tags }) => tags.length > 0)
    expect(documents.map(({ file }) => file.replace(`${process.cwd()}/`, ""))).toEqual(
      expect.arrayContaining(["src/app/global-error.tsx", "src/app/layout.tsx"]),
    )
    for (const { file, tags } of documents) {
      for (const tag of tags) expect(tag, file).toMatch(/translate="no"/)
    }
  })
})
