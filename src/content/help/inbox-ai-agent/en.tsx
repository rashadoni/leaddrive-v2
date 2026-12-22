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
          <HelpDef term="Who answers">One choice per channel: «Your team», «AI learns» or «AI answers». There is no other switch — what is chosen here is what works.</HelpDef>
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
