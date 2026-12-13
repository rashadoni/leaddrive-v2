"use client"

/** «My work» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingMyWorkHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Workshop worker" goal="See what to do now and mark what is done">
        The page is made for a phone. It shows only the stages given to you; there are no prices and no customer.
      </HelpScenario>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Look at the job on top: what, how many, what size, by what day. Tap the drawing to enlarge it.</p>
          <HelpCallout kind="see" label="On screen">Sizes and notes stand under the drawing.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Started</HelpKey> when you begin and <HelpKey>Done</HelpKey> when you finish.</p>
          <HelpCallout kind="see" label="On screen">The next stage opens for the next worker; the time is written down by itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If something stops you, press <HelpKey>There is a problem</HelpKey> and choose the reason.</p>
          <HelpCallout kind="see" label="On screen">The foreman is notified and the order turns red on the board.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Below">
        <dl className="rounded-md border p-3">
          <HelpDef term="Next">your next jobs. If one waits, it names the stage that is not finished yet.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">If the job was started long ago, <HelpKey>Done</HelpKey> asks how long it took: write working time only.</HelpCallout>

      <HelpCallout kind="security">You cannot finish somebody else’s stage; a manager can.</HelpCallout>
    </div>
  )
}
