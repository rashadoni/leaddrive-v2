"use client"

/** «Автоответы» (/inbox/chatbot-rules) — help article, rewritten with the page on 2026-11-27. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ChatbotRulesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You handle conversations with customers" goal="So the bot answers frequent questions by itself and the right conversations go straight to the right person">
        <HelpKey>Auto-replies</HelpKey> are rules by which the bot answers a customer by itself: «if they write <em>price</em> → reply … → hand to Leila». When no rule fits, the AI agent or a manager answers.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="The «Auto-replies are on» switch">The main one. While it is off, the bot answers by no rule. Next to it — the channels the bot answers in.</HelpDef>
          <HelpDef term="Try it: write as a customer">Write a message — see which rule fires and what the customer gets. Nothing is sent.</HelpDef>
          <HelpDef term="Rules">Checked top to bottom; the first that fits fires. Reorder with the arrows, switch a rule off with its switch.</HelpDef>
          <HelpDef term="Files sent with the reply">A rule can carry up to three files of «Materials»: a plan, a catalogue, a video. They go after the text; a channel that does not take the file gets only the text.</HelpDef>
          <HelpDef term="Leads from conversations — to a board">When a customer is seriously interested and leaves a phone number, the AI creates a lead and a task on the chosen board.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Creating a rule">
        <HelpStep n={1}><p>Press <HelpKey>New rule</HelpKey> and give it a name.</p></HelpStep>
        <HelpStep n={2}><p>Under «When the customer writes» choose: words (type one and Enter), the first message, or any message.</p></HelpStep>
        <HelpStep n={3}><p>Write the reply. <HelpKey>+ Customer&apos;s name</HelpKey> puts the name in when it is sent; you can also take a text from Saved replies.</p></HelpStep>
        <HelpStep n={4}>
          <p>Under «Then» you can choose <HelpKey>Hand to a person</HelpKey>: the conversation is assigned to them, they get a notice, and the AI no longer answers it. Several chosen — it goes to whoever has fewer open conversations.</p>
          <HelpCallout kind="tip">Start with the ready rules at the bottom of the page — each is added with one click and works at once.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The «Silent customers» tab">
        <p className="text-sm">We answered and the customer went quiet — a few hours later the company&apos;s own words go to them again. There is one rule per company and it arrives switched off; an administrator sets it up.</p>
        <dl className="mt-3 rounded-md border p-3">
          <HelpDef term="Which channels">A reminder goes only in the chosen channels, and only to conversations that went quiet after the channel was ticked. Nothing goes to old ones.</HelpDef>
          <HelpDef term="Steps">Four at most: after how many hours or days, and which text. The Azerbaijani text is required; if a Russian or English one is written too, a customer writing in that language gets it.</HelpDef>
          <HelpDef term="A step later than 23 hours">By then WhatsApp, Instagram and Messenger no longer take ordinary text, so under the step you can turn on what to do instead. “WhatsApp: send a paid template” sends a template Meta has approved; the price is written beside it, and one customer gets no more than two in 30 days. “Give a task to an employee” — they write or call themselves. Both are off until you turn them on.</HelpDef>
          <HelpDef term="When it stops">As soon as the customer writes; when they write «not interested» or STOP; when «AI mode» is off in the conversation. If an employee holds the conversation, they get a task instead of the customer getting a message.</HelpDef>
          <HelpDef term="What the customer sees">The example on the right moves with the rule in the form: pick the channel and what the customer does. In the thread such a message is signed «Reminder».</HelpDef>
        </dl>
        <HelpCallout kind="warning">Meta charges the WhatsApp account of your company for a paid template, not LeadDrive. What you turn on holds for conversations that go silent afterwards: nobody who was already silent gets a paid message.</HelpCallout>
      </HelpSection>
    </div>
  )
}
