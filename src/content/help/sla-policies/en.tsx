"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SlaPoliciesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="The support manager or an administrator" goal="Decide when a customer gets an answer">
        <p>An administrator changes the deadlines, everybody else only sees them.</p>
      </HelpScenario>
      <HelpSection title="Setting a deadline">
        <HelpStep n={1}><p>Each priority has its own tile. <HelpKey>−</HelpKey> and <HelpKey>+</HelpKey> change the time of the first answer and of the solution.</p></HelpStep>
        <HelpStep n={2}><p>The line below is an example: a customer wrote at 10:00, when is the answer and when the solution.</p></HelpStep>
        <HelpStep n={3}><p>A new deadline works only after <HelpKey>Save</HelpKey> and is for new requests.</p></HelpStep>
      </HelpSection>
      <HelpSection title="What happens when it is late?">
        <HelpStep n={1}><p>The rules are below: whom to tell, or when to raise the priority. The switch turns a rule on or off.</p></HelpStep>
        <HelpStep n={2}><p>To write a new rule press <HelpKey>Change the rules</HelpKey>.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Working hours only">
        <p>Normally time runs at night and at weekends too. In the <HelpKey>Table</HelpKey> view open a policy and choose a working calendar, then only working hours are counted.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Set a time you can keep. A short promise that is broken is worse than a long one.</p></HelpCallout>
    </div>
  )
}
