"use client"

/** «Tenders» (English). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementTendersHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Purchasing" goal="Run a large purchase fairly: nobody sees a price before the time, and the reason of the decision stays in writing">A tender is made from a purchase request. Suppliers open their link and write a price, no registration needed. The price is sealed and shown to nobody before the time.</HelpScenario>

      <HelpSection title="Words">
        <dl className="rounded-md border p-3">
          <HelpDef term="Envelope">the sealed answer of a supplier. The number of its seal goes to them by e-mail, and the protocol shows the same number.</HelpDef>
          <HelpDef term="Part">lines that may have a winner of their own.</HelpDef>
          <HelpDef term="Points">price and time are counted by the program, quality gets your stars.</HelpDef>
          <HelpDef term="Pause">the days after the decision: the participants may object, no order is made.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Open the request and press <HelpKey>Run a tender</HelpKey>. Answer four questions: what, how, whom and when, check.</p>
          <HelpCallout kind="see" label="What you will see">At the end it says what will happen: how many letters go and when the envelopes open.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>When a question comes, press <HelpKey>Answer</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Every participant sees the answer, not who asked.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>After the time press <HelpKey>Open the envelopes</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">All envelopes open together, prices and points stand side by side.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Give stars, choose the winner, press <HelpKey>Decide</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Everybody gets a letter. If it is not the best one, we ask why.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>When the pause is over press <HelpKey>Make the orders</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">One order for each winner; it is then approved as usual.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">The time can only be extended. An envelope cannot be opened early: the database itself does not allow it.</HelpCallout>

      <HelpCallout kind="tip">The whole file of the tender is kept as a PDF by “Protocol”: who was invited, seals, points, reasons.</HelpCallout>

      <HelpCallout kind="security">Prices are seen only by those who see purchase prices. While a tender runs, no order can be made for its request in another way. The administrator writes in “Approval limits” from which sum a tender is needed.</HelpCallout>
    </div>
  )
}
