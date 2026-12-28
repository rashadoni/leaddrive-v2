"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ComplaintNewHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Whoever takes the complaint" goal="Record a complaint by answering three questions">
        <p>What you write is kept in this browser: close the page and it is not lost.</p>
      </HelpScenario>
      <HelpSection title="Three questions">
        <HelpStep n={1}><p><HelpKey>What happened?</HelpKey> Write the customer's words as they are. The name, the phone and where it came from are here too. Questions about the product open separately and are optional.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>How serious is it?</HelpKey> Health, fire and the law are a high risk.</p></HelpStep>
        <HelpStep n={3}><p><HelpKey>Who looks into it?</HelpKey> Choose a department or type its name. It may be left empty.</p></HelpStep>
      </HelpSection>
      <HelpSection title="The AI hint">
        <p>If the text is longer than 20 characters, the AI suggests the risk, the department and the type. The decision is yours, all of it can be changed.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p><HelpKey>Back</HelpKey> does not erase the answers, it returns to the question before.</p></HelpCallout>
    </div>
  )
}
