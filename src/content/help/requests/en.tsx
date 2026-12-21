"use client"

/**
 * “Requests” — leave, expenses, purchases and other requests (English).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function RequestsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A person who asks and a manager who decides" goal="send a request and see the decision in one place, with its reason">
        Instead of a “may I?” lost in a chat: what is asked, who is looking, what was decided.
      </HelpScenario>

      <HelpSection title="Step by step: asking">
        <HelpStep n={1}>
          <p>Press <HelpKey>New request</HelpKey> and pick a kind: leave, expense, purchase or another request.</p>
          <HelpCallout kind="see" label="What you will see">Only the fields this kind needs are shown.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Fill them in. Attach the receipt to an expense, the offer to a purchase — PDF or a picture, up to 5 files.</p>
          <HelpCallout kind="see" label="What you will see">On the right, “Who decides”: the CRM finds the people from the kind and the amount.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Send</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The request’s own page: who has looked, who is next, the history. The decision comes to the bell; a question is answered right there.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Deciding">
        <dl className="rounded-md border p-3">
          <HelpDef term="Approve">the request goes to the next person; if you are the last, it is closed.</HelpDef>
          <HelpDef term="Decline">a reason is required: the person who asked sees it.</HelpDef>
          <HelpDef term="Ask">the request stays with you, the question goes to its author.</HelpDef>
          <HelpDef term="Withdraw">until it is decided, the author can stop the request.</HelpDef>
        </dl>
        <p className="mt-3">Below what waits for you is “From other sections”: contracts, supplier orders and payments waiting for your decision. They are decided on their own pages. An approved request opens as a <HelpKey>PDF</HelpKey> or goes to Signatures with <HelpKey>Send for signature</HelpKey>.</p>
      </HelpSection>

      <HelpCallout kind="tip">If you are connected to the staff bot in Telegram, the request arrives there too — with <HelpKey>Approve</HelpKey>, <HelpKey>Decline</HelpKey> and <HelpKey>Ask</HelpKey>. No answer for a day — the CRM reminds you, up to three times.</HelpCallout>

      <HelpSection title="Rules (administrator)">
        <p><HelpKey>Kinds of requests</HelpKey>: which fields each kind asks for and who decides, including above what amount. You can add a kind of your own. “The person’s manager” comes from “Manager” on the user card; when it is empty, administrators decide.</p>
        <p className="mt-3">After approval an expense becomes a draft payment order in Finance and a purchase becomes a request in Procurement, if you have those sections. Switch it off on the kind’s page.</p>
      </HelpSection>

      <HelpCallout kind="warning">Nobody decides their own request. A person whose working days are kept in Personnel asks for leave there — the balance and the timesheet are there. An approval does not send money.</HelpCallout>

      <HelpCallout kind="security">A request is seen only by its author, those who decide it and administrators. While you are away, choose a deputy under “Who approves for me”.</HelpCallout>
    </div>
  )
}
