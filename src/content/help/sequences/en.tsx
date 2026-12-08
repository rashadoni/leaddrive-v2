"use client"

/**
 * «Sales Sequences» — help article (English). Mirrors ru.tsx and az.tsx.
 */
import { HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function SequencesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpSection title="What it is for">
        <p>
          A <strong>sales sequence</strong> is a plan of touches for one client: call today, email tomorrow, remind
          on WhatsApp in two days. The CRM remembers whom, what and when; every morning a manager sees their list
          and closes the touches one by one. A person does the touches — the sequence sends nothing by itself.
        </p>
      </HelpSection>

      <HelpSection title="Where the touches are">
        <dl className="rounded-md border p-3">
          <HelpDef term="Lead and contact card">the «Sales sequence» block: which sequence, every step with its day, and what to do today</HelpDef>
          <HelpDef term="Deal">the same block for the deal&apos;s contact — under «What to do now»</HelpDef>
          <HelpDef term="Menu">the number beside «Sales Sequences» — touches due today; red while any is overdue</HelpDef>
          <HelpDef term="Morning">at 9:00 one notification in the bell and on the phone: how many touches today, how many overdue</HelpDef>
          <HelpDef term="The «Sales Sequences» section">the whole «Touches today» list</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Closing a touch">
        <dl className="rounded-md border p-3">
          <HelpDef term="Email"><HelpKey>Write the email</HelpKey> — the text comes from the step, the letter goes from the company&apos;s mail</HelpDef>
          <HelpDef term="Call"><HelpKey>We talked</HelpKey> or <HelpKey>No answer</HelpKey> — the step closes, the sequence goes on</HelpDef>
          <HelpDef term="WhatsApp and SMS"><HelpKey>Open WhatsApp with the text</HelpKey> opens your WhatsApp with the text ready, then <HelpKey>Sent</HelpKey></HelpDef>
          <HelpDef term="Task"><HelpKey>Done</HelpKey></HelpDef>
        </dl>
        <p>
          <HelpKey>Move to tomorrow</HelpKey> shifts the touch by a day, <HelpKey>Skip</HelpKey> moves to the next step,
          <HelpKey>Don&apos;t contact again</HelpKey> (in the list) stops the sequence and never writes to that address
          again. A touch not done on its day stays overdue until it is closed.
        </p>
      </HelpSection>

      <HelpSection title="Starting a sequence">
        <HelpStep n={1}>
          <p>From a lead or contact — <HelpKey>Add to sequence</HelpKey> in the card&apos;s header. The lead&apos;s owner does the touches.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            From a deal — <HelpKey>Start a sequence</HelpKey> in the «Sales sequence» block. It runs for the deal&apos;s
            contact; the deal&apos;s owner does the touches. A deal without a contact cannot start one — the block says so.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            By itself: in the sequence&apos;s settings, tick when it starts — a request from the website or a landing page,
            the deal moving to a chosen stage, a quote sent to the client. The owner is told the sequence started.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="When a sequence stops">
        <p>
          By itself — when the client replies, a meeting is booked or the deal closes (won or lost); the sequence
          says which of these stop it. By hand — <HelpKey>Stop the sequence</HelpKey> on the card. The card shows
          how the last sequence ended.
        </p>
        <HelpCallout kind="tip">
          <p>
            The empty section offers four ready sequences: website request, after a quote, cold contact, win a client
            back. Take one and rewrite the texts for your business.
          </p>
        </HelpCallout>
      </HelpSection>
    </div>
  )
}
