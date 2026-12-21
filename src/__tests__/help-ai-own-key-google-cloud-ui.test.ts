// @vitest-environment jsdom
import { act, createElement, type ComponentType } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import AiOwnKeyHelpAz from "@/content/help/ai-own-key/az"
import AiOwnKeyHelpEn from "@/content/help/ai-own-key/en"
import AiOwnKeyHelpRu from "@/content/help/ai-own-key/ru"

/**
 * The help article an organization's administrator follows to connect its own
 * Google Cloud project (owner, 2026-11-30, reading the first version: «нормально
 * так объяснительно со ссылкой?»). The article is read by a client's person with
 * the Google console open beside it: every page it sends them to is a link that
 * opens that page, and the account is asked for both roles at once — recognition
 * and the voice — so nobody returns to the console a second time.
 */
;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PAGES = [
  "https://console.cloud.google.com/",
  "https://console.cloud.google.com/apis/library/speech.googleapis.com",
  "https://console.cloud.google.com/apis/library/aiplatform.googleapis.com",
  "https://console.cloud.google.com/iam-admin/serviceaccounts",
]

const ARTICLES: Array<[string, ComponentType, { save: string; enter: string }]> = [
  ["ru", AiOwnKeyHelpRu, { enter: "Ввести свой ключ", save: "Проверить и сохранить" }],
  ["az", AiOwnKeyHelpAz, { enter: "Öz açarını daxil et", save: "Yoxla və yadda saxla" }],
  ["en", AiOwnKeyHelpEn, { enter: "Enter your own key", save: "Check and save" }],
]

for (const [locale, Article, buttons] of ARTICLES) {
  describe(`the Google Cloud steps of the own-key help (${locale})`, () => {
    let container: HTMLDivElement
    let root: Root
    /** The section of the article that is about Google Cloud: the one holding the link to the service accounts. */
    const section = () => {
      const link = container.querySelector(`a[href="${PAGES[3]}"]`)
      expect(link, "the link to the service accounts page").not.toBeNull()
      let node: HTMLElement | null = link as HTMLElement
      while (node && !PAGES.every((href) => node!.querySelector(`a[href="${href}"]`))) node = node.parentElement
      expect(node, "one section holding all four links").not.toBeNull()
      return node as HTMLElement
    }

    beforeEach(async () => {
      container = document.createElement("div")
      document.body.appendChild(container)
      root = createRoot(container)
      await act(async () => root.render(createElement(Article)))
    })
    afterEach(() => {
      act(() => root.unmount())
      container.remove()
    })

    it("sends the reader to each Google page by a link that opens it beside the instruction", () => {
      for (const href of PAGES) {
        const link = section().querySelector(`a[href="${href}"]`) as HTMLAnchorElement
        expect(link, href).not.toBeNull()
        expect(link.target, href).toBe("_blank")
        expect(link.rel, href).toBe("noopener noreferrer")
        expect(link.textContent?.trim().length, href).toBeGreaterThan(5)
      }
    })

    it("asks for both roles and both APIs at once, under the names the console shows today", () => {
      const text = section().textContent ?? ""
      for (const name of ["Cloud Speech Client", "Agent Platform User", "Cloud Speech-to-Text API", "Agent Platform API"]) {
        expect(text, name).toContain(name)
      }
      // The names the reader may still find in older screenshots and answers.
      expect(text).toContain("Vertex AI User")
      expect(text).toContain("Vertex AI API")
    })

    it("names the CRM's buttons as the CRM writes them", async () => {
      const messages = (await import(`../../messages/${locale}.json`)).default as { aiSpend: Record<string, string> }
      expect(messages.aiSpend.enterKey).toBe(buttons.enter)
      expect(messages.aiSpend.keySave).toBe(buttons.save)
      const text = section().textContent ?? ""
      expect(text).toContain(buttons.enter)
      expect(text).toContain(buttons.save)
      // And the note under the row sends the reader here for the voice's role.
      expect(messages.aiSpend.cloudKeyNote).toContain("Agent Platform User")
    })

    it("says what moves at once and what LeadDrive switches, so the reader does not wait for the wrong thing", () => {
      const steps = [...section().querySelectorAll("a")].map((link) => link.getAttribute("href"))
      // In the order the reader does them: the project, the two APIs, the account.
      expect(steps.filter((href) => PAGES.includes(href ?? ""))).toEqual(PAGES)
      expect(section().textContent).toContain("LeadDrive")
    })
  })
}
