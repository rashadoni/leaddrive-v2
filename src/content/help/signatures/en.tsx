"use client"

/**
 * Signatures — any PDF sent for signature (English).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function SignaturesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Anyone who sends or signs a document" goal="Send a PDF for signature and get the file both sides have signed">
        An act, an agreement, a statement — the file stays exactly as it is. The other side installs nothing: they open the link from WhatsApp.
      </HelpScenario>

      <HelpSection title="Step by step: sending">
        <HelpStep n={1}>
          <p>Press <HelpKey>Send a document</HelpKey> and choose a PDF (up to 10 MB and 100 pages).</p>
          <HelpCallout kind="see" label="On the screen">The pages open with «Who signs» on the right. Nothing has gone to anybody yet.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Add a signer</HelpKey>, write the name and the WhatsApp number. If you sign too — <HelpKey>I sign too</HelpKey>.</p>
          <HelpCallout kind="see" label="On the screen">Everyone has their own colour and number. The order is from top to bottom.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Choose <HelpKey>Signature</HelpKey> and press the place on the page. Add <HelpKey>Date</HelpKey> and <HelpKey>Text field</HelpKey> if needed.</p>
          <HelpCallout kind="see" label="On the screen">The place is a coloured frame: drag it, pull its corner, remove it with the cross.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Send by WhatsApp</HelpKey>.</p>
          <HelpCallout kind="see" label="On the screen">If something is missing, the page shows where. The first person gets the link; the next one — after they sign.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What the signer sees">
        <p>They read the document, touch their place, type their name or draw with a finger and enter the six digits sent to their phone. They download their copy at once; when everybody has signed, the final PDF goes to each.</p>
      </HelpSection>

      <HelpSection title="The list and its buttons">
        <dl className="rounded-md border p-3">
          <HelpDef term="Sign">it is your turn — the document opens and the code comes to your phone.</HelpDef>
          <HelpDef term="Remind">sends the link again, once in three hours. The system also reminds every 3 days, up to 3 times.</HelpDef>
          <HelpDef term="Fix the number">the link did not arrive: write the right number and it goes at once, the old one stops working.</HelpDef>
          <HelpDef term="Take back">the sent links stop working. After a correction and a new sending everybody signs anew.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Repeated documents and many people">
        <dl className="rounded-md border p-3">
          <HelpDef term="Save as a template">the file, the places and your colleagues stay. Next time open <HelpKey>Templates</HelpKey> and only name the other side.</HelpDef>
          <HelpDef term="Own copy for everyone">for instructions and policies: choose colleagues or paste a list from Excel, up to 100 people. Each signs their own copy; you see in one line who has not.</HelpDef>
          <HelpDef term="Several files">chosen together they become one PDF in the order chosen and are signed once.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">A signature sheet is added at the end of the signed PDF: who, when, the number, the IP address and the fingerprint of the file. The original does not change.</HelpCallout>

      <HelpCallout kind="warning">This is a simple electronic signature confirmed by a code. It is not for employment contracts or documents that need a notary. A PDF that already carries a digital signature is not accepted: writing over it would break it.</HelpCallout>

      <HelpCallout kind="security">A document is seen only by its sender, the colleagues who sign it and administrators. Contracts are listed for those who can open contracts and are managed on their own cards.</HelpCallout>
    </div>
  )
}
