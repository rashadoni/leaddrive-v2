"use client"

import { HelpCallout, HelpKey, HelpScenario, HelpSection } from "@/components/help/help-content"

export default function MtmMerchandisingHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are responsible for products in pharmacies" goal="See what ran out where and whether the stands are in place">
        Agents make a short check during a visit and you see the result here.
      </HelpScenario>

      <HelpSection title="Set it up once">
        <p>Press <HelpKey>Settings</HelpKey>. With <HelpKey>Add products</HelpKey> choose what is counted: products come from 1C or from “Products and services”. Tick several at once and give them one brand.</p>
        <HelpCallout kind="tip">Each check has three levels: <HelpKey>Off</HelpKey>, <HelpKey>On</HelpKey>, <HelpKey>Required</HelpKey>. An agent cannot finish a visit without a required one.</HelpCallout>
      </HelpSection>

      <HelpSection title="Stock">
        <p>A row is a pharmacy, a column is a product. Under the number is the change since the visit before. <HelpKey>Ran out</HelpKey> leaves only pharmacies where something is gone.</p>
        <HelpCallout kind="tip">“Not checked” is not zero: the agent wrote no number for that product.</HelpCallout>
      </HelpSection>

      <HelpSection title="Stands">
        <p>Press <HelpKey>Give a stand</HelpKey>, write its name, choose the date and the pharmacies. On the next visit the agent says, with a photo, whether it is in place.</p>
        <HelpCallout kind="tip">If you took a stand back, press <HelpKey>Taken back</HelpKey>: agents are not asked about it any more.</HelpCallout>
      </HelpSection>

      <HelpSection title="Vinyls">
        <p>The last visit to each pharmacy: how many vinyls there are, their condition and what the agent wrote. Press a photo to open it whole.</p>
        <HelpCallout kind="tip">While a photo is still on the phone it says “Photo on its way”. It arrives by itself once there is coverage.</HelpCallout>
      </HelpSection>

      <HelpSection title="What the agent does">
        <p>Starts a visit in a pharmacy and presses <HelpKey>Merçendayzinq</HelpKey>. Stock, stands and vinyls are inside. Without coverage the answers wait on the phone and go later by themselves.</p>
      </HelpSection>
    </div>
  )
}
