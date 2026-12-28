"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ComplaintsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Whoever handles complaints, or is responsible for quality" goal="Solve the most dangerous complaint first and lose none">
        <p>Every complaint has its own number and risk. If a deadline is set, it shows on the card too.</p>
      </HelpScenario>
      <HelpSection title="Cards">
        <HelpStep n={1}><p>High-risk complaints stand on top. Press a shelf to see only that risk; press it again and all come back.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Solved</HelpKey> finishes the matter. <HelpKey>Pass to a manager</HelpKey> sets the status to «Escalated». No letter is sent to anybody.</p></HelpStep>
        <HelpStep n={3}><p>Press the name of a complaint: the answer, the person in charge and the history are on its page.</p></HelpStep>
      </HelpSection>
      <HelpSection title="The table and Excel">
        <HelpStep n={1}><p>The <HelpKey>Table</HelpKey> view has filters by brand, product, risk and status.</p></HelpStep>
        <HelpStep n={2}><p>The other actions button saves the register to Excel and loads an old one from Excel.</p></HelpStep>
      </HelpSection>
      <HelpCallout kind="tip"><p>A complaint can also come from a request: on its page press <HelpKey>Record as a complaint</HelpKey>.</p></HelpCallout>
    </div>
  )
}
