// @vitest-environment jsdom
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { ArticleText } from "@/components/support/article-text"
import { articleHtml, articleSummary } from "@/lib/ticketing/article-text"

// The four first articles of LeadDrive Inc. hold the two characters «\n» where a line break was meant.
const OLD = "Best practices for running email campaigns.\\n\\n## Before You Start\\n- Configure SMTP settings\\n- Create email templates\\n\\n## Tips\\n1. Keep emails concise\\n2. Test before sending"

const drawn = (content: string) => {
  const box = document.createElement("div")
  box.innerHTML = renderToStaticMarkup(createElement(ArticleText, { content }))
  return box
}

describe("a knowledge-base article as people read it", () => {
  it("reads an old article with «\\n» exactly as the same article with real line breaks", () => {
    expect(articleHtml(OLD)).toBe(articleHtml(OLD.replaceAll("\\n", "\n")))
    const page = drawn(OLD)
    expect(page.textContent).not.toMatch(/\\n|#/)
    expect([...page.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Before You Start", "Tips"])
    expect([...page.querySelectorAll("ul li")].map((li) => li.textContent)).toEqual(["Configure SMTP settings", "Create email templates"])
    expect(page.querySelectorAll("ol li")).toHaveLength(2)
    expect(articleSummary(OLD)).toBe("Best practices for running email campaigns. Before You Start Configure SMTP settings Create email templates Tips 1. Keep emails concise 2. Test before sending")
    expect(articleSummary(OLD, 20)).toBe("Best practices for r…")
  })

  it("keeps «\\n» that an article with real line breaks talks about", () => {
    expect(drawn("Write it so:\nC:\\new\\notes").textContent).toContain("C:\\new\\notes")
  })

  it("lays plain lines, bold and links out", () => {
    const page = drawn("# Çatdırılma\nBakı: **1 gün**\nGəncə: 2 gün\n\nƏtraflı: [sayt](https://example.com/a)")
    expect(page.querySelector("h2")?.textContent).toBe("Çatdırılma")
    expect(page.querySelector("p")?.innerHTML).toBe("Bakı: <strong>1 gün</strong><br>Gəncə: 2 gün")
    expect(page.querySelector("a")?.getAttribute("href")).toBe("https://example.com/a")
  })

  it("leaves an HTML article as it is and lets no script through", () => {
    expect(articleHtml("<p>İki iş günü</p>")).toBe("<p>İki iş günü</p>")
    expect(drawn("<p>a</p><img src=x onerror=alert(1)><script>1</script>").innerHTML).not.toMatch(/onerror|script/)
    expect(drawn("a <3 b & [x](javascript:alert(1))").querySelector("a")).toBeNull()
    expect(articleHtml(null)).toBe("")
  })
})
