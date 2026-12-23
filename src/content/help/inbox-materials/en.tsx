"use client"

/** «Материалы» (/inbox/materials) — help article, written with the page on 2026-12-23. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function InboxMaterialsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You look after conversations with customers" goal="So that a plan, a catalogue or a video goes to a customer in one press instead of being looked for every time">
        <HelpKey>Materials</HelpKey> are the files and links the company sends to customers. Your team takes them in conversations, and auto-reply rules send them by themselves.
      </HelpScenario>

      <HelpSection title="How to add a file (administrator)">
        <HelpStep n={1}><p>Press <HelpKey>Add material</HelpKey> or drop a file on the tile with a plus. Pictures, videos, PDF, Word, Excel and PowerPoint up to 50 MB. The CRM makes a picture that is too heavy lighter.</p></HelpStep>
        <HelpStep n={2}><p>Put a video over 50 MB on YouTube and paste its link: the customer gets the name and the address.</p></HelpStep>
        <HelpStep n={3}><p>Write a name — the customer sees it as the name of the file — and the phrase «When to send it?», by which your team finds it.</p></HelpStep>
        <HelpStep n={4}><p>Check «Which channels it goes to» and press <HelpKey>Save</HelpKey>.</p></HelpStep>
        <HelpCallout kind="tip">A new catalogue instead of the old one: open the material and press «Replace file». The rules that send it take the new file at once.</HelpCallout>
      </HelpSection>

      <HelpSection title="Why a file does not go to a channel">
        <dl className="rounded-md border p-3">
          <HelpDef term="WhatsApp">A picture up to 5 MB, an MP4 (H.264) video up to 16 MB, a document up to 100 MB.</HelpDef>
          <HelpDef term="Instagram">A picture up to 8 MB, a video or a PDF up to 25 MB. Instagram takes no other documents.</HelpDef>
          <HelpDef term="Messenger">A picture up to 8 MB, anything else up to 25 MB.</HelpDef>
          <HelpDef term="Telegram">A picture up to 10 MB, anything else up to 50 MB.</HelpDef>
          <HelpDef term="Link">Goes to any channel: it is ordinary text.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="How to send one">
        <HelpStep n={1}><p>In a conversation press <HelpKey>Materials</HelpKey> under the reply field and choose a file. You can take several: each goes as its own message, the text with the last.</p></HelpStep>
        <HelpStep n={2}><p>In <HelpKey>Auto-replies</HelpKey> open a rule and add up to three files in «Files sent with the reply»: they go after the text.</p></HelpStep>
        <HelpStep n={3}><p>For the AI to send files, switch on <HelpKey>The AI sends files</HelpKey> in <HelpKey>AI agent</HelpKey>.</p></HelpStep>
        <HelpCallout kind="warning">Any file here may reach a customer: do not put internal prices or contracts here. If a file of an auto-reply does not arrive, the conversation shows it in red and the team is notified.</HelpCallout>
      </HelpSection>
    </div>
  )
}
