import { describe, expect, it } from "vitest"
import {
  missingTemplateValues,
  renderTemplateBody,
  renderTemplateMessage,
  templateValueCount,
  type TemplateShape,
} from "@/lib/whatsapp-template-text"

/**
 * The sentence an approved template makes once its placeholders are filled.
 *
 * Three places must agree on it: the preview the operator approves, the message row the thread
 * shows afterwards, and the count of values still to type. The words leave the CRM as a template
 * name and a list of values, so this reader is the only place that knows what the customer read.
 */

const utility: TemplateShape = {
  name: "order_update",
  language: "az",
  category: "UTILITY",
  headerType: "TEXT",
  headerText: "Zeytun Pharmaceuticals",
  bodyText: "Salam, {{1}}! Sifarişiniz {{2}} hazırdır.",
  footerText: "Cavab yazsanız, operator sizə qayıdacaq",
  variables: ["1", "2"],
}

const named: TemplateShape = {
  name: "ld_loyalty_reward_ready",
  language: "az",
  headerType: null,
  headerText: null,
  bodyText: "{{name}}, {{points}} balınız var.",
  footerText: null,
  variables: ["name", "points"],
}

describe("what the customer will read", () => {
  it("fills the placeholders in the order the template declares them", () => {
    expect(renderTemplateBody(utility.bodyText, ["Nərmin", "10 qutu"]))
      .toBe("Salam, Nərmin! Sifarişiniz 10 qutu hazırdır.")
    expect(renderTemplateBody(named.bodyText, ["Aytən", "250"]))
      .toBe("Aytən, 250 balınız var.")
  })

  it("leaves an untyped value as its own placeholder, so nothing goes missing quietly", () => {
    expect(renderTemplateBody(utility.bodyText, ["Nərmin"]))
      .toBe("Salam, Nərmin! Sifarişiniz {{2}} hazırdır.")
    expect(renderTemplateBody(utility.bodyText, ["Nərmin", "   "]))
      .toBe("Salam, Nərmin! Sifarişiniz {{2}} hazırdır.")
  })

  it("shows the whole message, header and footer included", () => {
    expect(renderTemplateMessage(utility, ["Nərmin", "10 qutu"])).toBe(
      "Zeytun Pharmaceuticals\n\nSalam, Nərmin! Sifarişiniz 10 qutu hazırdır.\n\nCavab yazsanız, operator sizə qayıdacaq",
    )
    // A picture header carries no words: only a TEXT header is part of the sentence.
    expect(renderTemplateMessage({ ...utility, headerType: "IMAGE" }, ["Nərmin", "10 qutu"]))
      .toBe("Salam, Nərmin! Sifarişiniz 10 qutu hazırdır.\n\nCavab yazsanız, operator sizə qayıdacaq")
    expect(renderTemplateMessage(named, ["Aytən", "250"])).toBe("Aytən, 250 balınız var.")
  })

  it("counts by the body, which is the honest source", () => {
    expect(templateValueCount(utility)).toBe(2)
    // Meta does not always return the variable list.
    expect(templateValueCount({ ...utility, variables: [] })).toBe(2)
    expect(templateValueCount({ ...utility, bodyText: "Sifarişiniz hazırdır.", variables: [] })).toBe(0)
  })

  it("names the gaps that are still empty, by the number the operator sees", () => {
    expect(missingTemplateValues(utility, [])).toEqual([1, 2])
    expect(missingTemplateValues(utility, ["Nərmin"])).toEqual([2])
    expect(missingTemplateValues(utility, ["Nərmin", "10 qutu"])).toEqual([])
    expect(missingTemplateValues({ ...utility, bodyText: "Hazırdır.", variables: [] }, [])).toEqual([])
  })
})
