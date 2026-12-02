"use client"

/**
 * «Deadlines & obligations» — help article (English). The contract card's section and the page
 * Contracts → Deadlines & obligations (/contracts/milestones). Rules — src/lib/clm/contract-deadlines.ts.
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function contractsmilestonesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You run signed contracts: a lawyer, an accountant, a manager"
        goal="Never miss a deadline of a contract — yours or the other side's"
      >
        Every contract has a <HelpKey>Deadlines & obligations</HelpKey> section: who does what by when, who of your
        people watches it and when to remind them. The page <HelpKey>Contracts → Deadlines & obligations</HelpKey>{" "}
        gathers the open deadlines of all contracts.
      </HelpScenario>

      <HelpSection title="Kinds of deadlines">
        <dl className="rounded-md border p-3">
          <HelpDef term="A date">A plain deadline: do it by a day.</HelpDef>
          <HelpDef term="Every month">For example, «the act and the e-qaimə by the 5th». After «Done» it moves to next month and stays open.</HelpDef>
          <HelpDef term="After an event">For example, «the 30 % invoice once the integration is finished» or «an answer to a claim — 10 working days». Until the event there is no date; «It happened» sets it: today plus the days (working days skip Saturday and Sunday).</HelpDef>
          <HelpDef term="Whose obligation">«Us» — we do it. «The other side» — the client or the supplier does it, and your person watches that it is done.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: add a deadline on the contract card">
        <HelpStep n={1}>
          <p>
            Open the contract and its <HelpKey>Deadlines & obligations</HelpKey> section, click{" "}
            <HelpKey>Add a deadline</HelpKey>.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Write what to do, choose whose obligation it is and who of your people watches it, when it is due (a date,
            every month or after an event) and how many days before to remind. The clause number is optional.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click <HelpKey>Save deadline</HelpKey>. Without a date or an event it is not saved — the CRM says what is
            missing.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          If the AI has already read the contract text, a block «The AI found deadlines in the text» shows under the
          deadlines. <HelpKey>Add to deadlines</HelpKey> fills the form: what to do, the clause and «N working days after
          the event». Whose it is and who watches it you choose yourself. Until the text is read there is{" "}
          <HelpKey>Find deadlines in the text with AI</HelpKey>; an administrator turns AI reading of contracts on in
          «Settings → AI Automation».
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Reminders">
        <p>
          The reminder goes to the person who watches the deadline — in the bell and by e-mail, the chosen number of
          days before and then every day until it is marked. A deadline nobody watches reminds the admins and managers.
          A deadline waiting for its event does not remind: it has no date yet.
        </p>
      </HelpSection>

      <HelpSection title="Step by step: the «Deadlines & obligations» page">
        <HelpStep n={1}>
          <p>
            Open <HelpKey>Contracts → Deadlines & obligations</HelpKey>. It opens with the deadlines you watch (
            <HelpKey>Mine</HelpKey>); <HelpKey>Everybody's</HelpKey> shows everyone's.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            The deadlines are grouped: overdue, this week, this month, later and «no date — after an event».{" "}
            <HelpKey>Us</HelpKey> / <HelpKey>The other side</HelpKey> keeps one side.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <HelpKey>Done</HelpKey> and <HelpKey>It happened</HelpKey> work here as on the card. The contract number is
            a link to its card, where a deadline is edited and deleted.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          Only your organization's contracts are shown. Whoever edits contracts adds and edits deadlines; the person
          who watches a deadline may also mark it done.
        </p>
      </HelpCallout>
    </div>
  )
}
