"use client"

/**
 * «AI agent» help (English) — the one page since 2026-12-07: who answers each channel, its
 * rules and knowledge, how it learns, and the rules for every channel (components/inbox-learning).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function InboxaiagentHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are the administrator in charge of conversations with customers" goal="Choose who answers on each channel, teach the AI to answer like your team, and hand it the channel when it is ready">
        Everything about the conversation AI is on one page: <HelpKey>Omni-Channel › AI agent</HelpKey>. At the top are cards for your channels: Instagram, WhatsApp, Facebook, Telegram. Pick a channel — everything below is about it.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="Who answers">One choice per channel: «Your team», «AI learns» or «AI answers». What is chosen here is what works. The one exception is a WhatsApp number that is also open on an employee’s phone: see its section below.</HelpDef>
          <HelpDef term="Readiness">While the AI learns, it quietly tries to answer customers’ questions and compares its reply with your colleague’s. The ring shows on how many questions it would have answered the same.</HelpDef>
          <HelpDef term="Character">How the AI talks. The first row is «Your rules», which you write yourself; below is what the AI learned from your team’s replies: tone, address, length, language.</HelpDef>
          <HelpDef term="Knowledge">What the AI knows. The first row is «About your company»; below are prices, services, answers to frequent questions, addresses. Prices from conversations reach customers only after «Confirm».</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Shared text and the channel’s own">
        <p>«Your rules» and «About your company» can be shared — marked <HelpKey>all channels</HelpKey> — or the channel’s own — <HelpKey>this channel only</HelpKey>. The shared text works on every channel without its own: change it and you change them all. <HelpKey>Write separately for this channel</HelpKey> copies the shared text, and the copy can then be changed without touching the other channels. <HelpKey>Back to the shared text</HelpKey> removes the channel’s own text.</p>
        <p>Knowledge you add or change can be marked <HelpKey>Use on every channel</HelpKey> — then the AI of every channel gets it, and the lists show it marked «all channels».</p>
      </HelpSection>

      <HelpSection title="Step by step: from learning to AI replies">
        <HelpStep n={1}>
          <p>Pick a channel at the top and in «Who answers» press <HelpKey>AI learns</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The AI reads the last 21 days of conversations at once. Your team still answers customers; the AI does not write to them.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Write «Your rules» in «Character» and «About your company» in «Knowledge» — or leave them empty.</p>
          <HelpCallout kind="see" label="What you will see">Without your own rules the AI answers by the standard ones. Written rules replace them.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Check «Where the AI would have answered differently» and confirm prices.</p>
          <HelpCallout kind="see" label="What you will see">«Remember the colleague’s reply» teaches the AI; prices and discounts wait for «Confirm».</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>When readiness is high, press <HelpKey>AI answers</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A window asks: a draft for a colleague first, or straight to customers. A draft is safer while readiness is below the target.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="A WhatsApp number that is also open on a phone">
        <p>If the number was connected together with the WhatsApp Business app, its card says <HelpKey>AI is waiting</HelpKey>: the AI is chosen but does not write, so that customers do not get two answers to one question. Under «Who answers» such a number has a switch, <HelpKey>The AI answers on this number itself</HelpKey>. It saves at the press.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Off">Your people answer, from the phone or from the CRM. Messages reach the inbox as usual.</HelpDef>
          <HelpDef term="On">The AI answers the customer at once. Automatic replies and booking also start working at once.</HelpDef>
          <HelpDef term="An employee wrote from the phone">In that chat the AI stays silent for 24 hours after the employee’s last message; it answers everybody else. To keep it out of the chat for longer, turn off «AI mode» for that conversation in the inbox.</HelpDef>
        </dl>
        <HelpCallout kind="warning"><p>If an employee and the AI write in the very same second, the customer may get two answers. Agree with your team who answers first.</p></HelpCallout>
      </HelpSection>

      <HelpSection title="The AI remembers the customer">
        <p>At the bottom of the page, before &quot;Rules for every channel&quot;, there is one switch: <HelpKey>The AI remembers the customer</HelpKey>. It is one for all channels and is saved at the press. The small example beside it shows which messages of a conversation the AI sees in each position of the switch.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Off">The AI sees only the last hour of the conversation and only its own replies. After an hour of silence it starts from nothing, and it never knows what an employee wrote in that conversation.</HelpDef>
          <HelpDef term="On">When it answers, the AI reads the conversation itself — the last 30 messages, however long ago they were written. It knows who wrote each line: the customer, itself, an employee or an automatic message — and sees how many days passed. With the conversation the AI is given what the CRM already holds about the customer: the lead&apos;s status and owner, the stage of the open deal, the quote that was sent, the booked meeting, and what the same customer wrote on another channel. The deal&apos;s name and sum and the text of a task are not given to the AI.</HelpDef>
          <HelpDef term="A price an employee wrote">The AI may repeat a price an employee wrote to the customer in this conversation — it is the company&apos;s word. An AI draft that an employee approved and sent counts as the employee&apos;s word too.</HelpDef>
          <HelpDef term="A price from memory">A price the AI itself named earlier, or one the customer names (&quot;I was told so&quot;), is not a fact. Such a sentence does not reach the customer: the AI says a manager must confirm the price and an employee is called — the same as with the switch off.</HelpDef>
          <HelpDef term="What happened earlier">When a conversation holds more than 30 messages, the AI keeps the earlier ones as a short summary: what the customer wanted, what was agreed, where things stopped. The CRM writes it by itself once the conversation has been quiet for half an hour; prices and availability are not written into it. The employee sees the same text in the customer panel of the inbox, in the block <HelpKey>What the AI remembers</HelpKey>.</HelpDef>
          <HelpDef term="Erase memory">A button in the same block of the customer panel. After it the AI reads nothing written with this customer up to that minute — neither the messages nor the summary. The conversation itself and the customer&apos;s card in the CRM stay; it cannot be undone. Whoever may reply in the inbox may press it. Deleting a contact erases the memory the same way.</HelpDef>
        </dl>
        <HelpCallout kind="tip"><p>Switching it on sends nothing to customers and touches no past conversation: only what the AI reads before its next reply changes. The AI reads more text, so each reply costs a little more — the spend is under <HelpKey>Settings › AI and spend</HelpKey>.</p></HelpCallout>
        <HelpCallout kind="warning"><p>Memory applies only to the AI&apos;s automatic replies. The &quot;AI reply suggestion&quot; button and the trial replies of training read the conversation as before. An old customer message recognised as an attack is not shown to the AI.</p></HelpCallout>
      </HelpSection>

      <HelpSection title="The AI sends files">
        <p>Under the memory there is a second switch for every channel: <HelpKey>The AI sends files</HelpKey>. With it on, the AI adds a file from <HelpKey>Materials</HelpKey> to its answer.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="What it chooses from">For each answer the AI sees at most five suitable materials: the name and the phrase &quot;When to send it?&quot;. The more exact the phrase, the better the choice.</HelpDef>
          <HelpDef term="When it sends">When the customer asks for a file or agrees to an offer. If the customer did not ask, the AI asks first: &quot;Shall I send it?&quot;. Two files in one answer at most.</HelpDef>
          <HelpDef term="When it calls an employee">The file is not in the materials, the channel does not take it, or it did not arrive. The AI does not promise such a file, and the team is told.</HelpDef>
          <HelpDef term="A draft">Where the AI writes drafts, the draft names the file. Send it with the file or without.</HelpDef>
        </dl>
        <HelpCallout kind="tip"><p>Below the switch write a question as a customer: on the right you see what would reach their phone. Nothing is sent to anybody.</p></HelpCallout>
        <HelpCallout kind="warning"><p>Files go to WhatsApp, Instagram, Messenger and Telegram. Any material may go, so do not keep internal prices or contracts there.</p></HelpCallout>
      </HelpSection>

      <HelpSection title="The folded blocks at the bottom">
        <dl className="rounded-md border p-3">
          <HelpDef term="More settings for this channel">When the AI answers (always, only in working hours or only outside them), the channel’s opening hours, reply language, greeting and drafts in Telegram.</HelpDef>
          <HelpDef term="Rules for every channel">Handing a conversation to a person, leads and tasks from conversations, old unanswered conversations, a follow-up after 24 hours of silence, words the AI does not answer, and the knowledge base.</HelpDef>
        </dl>
        <HelpCallout kind="warning"><p>The model, «temperature», share of conversations and «caution» are no longer shown: their earlier values keep working (Haiku 5.5 has no temperature, so for it that number changes nothing). If a channel still has an old share of conversations or caution, «More settings for this channel» shows a yellow line and a «Let it answer everything» button.</p></HelpCallout>
      </HelpSection>
    </div>
  )
}
