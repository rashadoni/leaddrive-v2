"use client"

/** «Məlumat sorğuları» (English). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function ProcurementInfoHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Purchasing" goal="To find out who can do what before deciding what to buy">This is an RFI: questions without prices. A supplier opens the link and writes the answers, no registration. The answers stand side by side on one page.</HelpScenario>
      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Press <HelpKey>New request</HelpKey>. Write what it is about, pick ready questions or add your own.</p>
          <HelpCallout kind="see" label="On the screen">While “An answer is needed” is lit, a supplier cannot send without answering that question.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Pick the suppliers and the last day, then press <HelpKey>Send</HelpKey>.</p>
          <HelpCallout kind="see" label="On the screen">A letter goes to those with an e-mail; to the others you send the link in WhatsApp. The program reminds the silent ones itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Read the answers and mark <HelpKey>Fits</HelpKey>.</p>
          <HelpCallout kind="see" label="On the screen">Everybody’s answer stands under each question: “Yes” in green, “No” in red.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Go on with the <HelpKey>Tender</HelpKey> button.</p>
          <HelpCallout kind="see" label="On the screen">The suppliers you marked are already chosen in the tender.</HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpCallout kind="tip">You can ask without a purchase request. A tender needs one: you will be offered to choose it.</HelpCallout>
      <HelpCallout kind="security">A supplier does not see whom else you asked. There are no prices here and so no seal: you read an answer as soon as it comes.</HelpCallout>
    </div>
  )
}
