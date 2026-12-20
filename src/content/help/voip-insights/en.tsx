"use client"

/**
 * Conversation Intelligence — help article (English). Covers ONLY /voip/insights and the call's card
 * /voip/insights/[id]: the queue of calls that need attention, the signals with their quotes, the course of the
 * conversation and the three shelves. The call journal and the provider's setup are other articles.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function voipinsightsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You lead a team or look after the quality of service"
        goal="See which calls are worth opening and why — with a quote for every signal — and decide yourself whether a signal is right"
      >
        The page <strong>analyses calls by itself</strong> and shows the result as a <strong>queue</strong> rather than counters: which call needs your attention, what happened in it and which words were said. Nobody calls or sets up a provider here. Analysed: <strong>calls the AI operator took</strong>, and <strong>your staff&apos;s calls</strong> in the CRM browser — once an administrator has turned their recording on (see «Your staff&apos;s calls» below). The section is <strong>for any company</strong> — a shop, a clinic, a salon, a distributor, a bank: the signals are the same for everyone who talks to customers on the phone.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <p>
          At the top are the period buttons: <HelpKey>Today</HelpKey>, <HelpKey>Last 7 days</HelpKey>, <HelpKey>Last 30 days</HelpKey>, <HelpKey>Last 90 days</HelpKey>. Below are two tabs: <HelpKey>Needs attention</HelpKey> (the page opens on it) and <HelpKey>All calls</HelpKey>. The first holds a greeting — how many calls were analysed, which are worth a look and what went well — and six coloured figures. A click on a figure opens <strong>exactly the calls it counts</strong>: above the list it says what is shown and how many calls there are (for example, «Complaint intent · 1 call»), and on a phone the page moves down to the list by itself:
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Analysed">The share of calls with a text that have been analysed. The analysis starts by itself a few minutes after a call ends.</HelpDef>
          <HelpDef term="Needs attention">Calls with an «Urgent» or «Attention» signal nobody has decided on yet; below it, how many are urgent.</HelpDef>
          <HelpDef term="Customer left dissatisfied">Calls the customer ended dissatisfied.</HelpDef>
          <HelpDef term="Saved calls">The customer began dissatisfied and ended pleased — an example to learn from.</HelpDef>
          <HelpDef term="Complaint intent">The customer said they would complain (to the regulator, to management, on social media).</HelpDef>
          <HelpDef term="Operator's conduct">Calls marked <strong>by what the operator said</strong>: rude words, passing the problem on, a call with no solution.</HelpDef>
        </dl>
        <p>
          Two cards stand on the right. <strong>How often the AI is right</strong> — the share of each kind of signal you confirmed (shown after 5 checks of one kind). <strong>How it works</strong> — the rules the analysis keeps.
        </p>
      </HelpSection>

      <HelpSection title="Step by step: work through the queue">
        <HelpStep n={1}>
          <p>
            Choose a filter: <HelpKey>Needs a look</HelpKey>, <HelpKey>Customers</HelpKey>, <HelpKey>Operators</HelpKey>, <HelpKey>Good examples</HelpKey> or <HelpKey>All</HelpKey>.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            Each call is a card: on the left a face — how the customer left, a mark (Urgent, Attention, Note, Good example), the customer&apos;s mood «at the start → at the end», the signal, the customer, the duration, the time, the operator and the <strong>quote</strong> — as in a messenger, who said it and in which turn. Other signals of the same call stand below as small marks. Urgent calls come first.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Read the quote and answer «Is the AI right?»: <HelpKey>Right</HelpKey> or <HelpKey>A mistake</HelpKey>.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            The buttons give way to «Confirmed» or «Marked as a mistake» and <HelpKey>Undo</HelpKey>. A signal marked «A mistake» leaves every count. Only a supervisor (a manager or an administrator) sees these buttons.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            For the details press <HelpKey>Open the call</HelpKey> or the signal itself.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            The call&apos;s card opens — the next section describes it.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Go on without returning to the list: at the top of the card and below the conversation there is <HelpKey>Next call</HelpKey>.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            Next to it is your place in the list — «3 of 12 in the list»; <HelpKey>Previous</HelpKey> goes one call back. On the last call <HelpKey>Back to the list</HelpKey> appears. When you come back, the list opens with the period and the filter you had chosen, and the call you were looking at is framed for a moment.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The call's card">
        <p>
          The top of the card names the customer, the direction, the time, the duration, the operator, how the call ended and a short summary; a recording, when there is one, can be played. The «Why it is here» strip says in one line what put the call in the queue. Then:
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="How the conversation went">The line is the customer&apos;s mood <strong>by their words</strong>; the width is how much was said. Numbered points are turning points: where the mood changed and <strong>what the operator had said just before</strong>. A click on a point takes you to that place in the conversation. It is what happened, not a proven cause.</HelpDef>
          <HelpDef term="Measured">Counted, not an opinion: the share of words, the number of words and turns, the operator&apos;s longest turn. For a staff call recorded as two tracks, from the recording itself as well: how long each spoke, how many times one began speaking over the other, the longest silence and how soon the operator starts answering.</HelpDef>
          <HelpDef term="Said">What was heard, each with its quote: complaint intent, asking for a manager, wanting to leave, a repeat contact, rude words and so on.</HelpDef>
          <HelpDef term="AI&apos;s judgement">An opinion you may overrule: the customer&apos;s mood, how the call ended, what the operator did well (understanding, responsibility, a concrete next step) and how confident the analysis is.</HelpDef>
          <HelpDef term="The conversation">As in a messenger: the customer on the left, the operator on the right, every turn by number; the quote of a signal is marked in the text. For a call recorded as two tracks the time of a turn stands beside its number: press it and the recording plays from there.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="What the signals mean">
        <dl className="rounded-md border p-3">
          <HelpDef term="The customer said they would complain">Urgent. The customer named a complaint to the regulator, a court, management or social media.</HelpDef>
          <HelpDef term="The customer ended the call dissatisfied">By the end the customer&apos;s mood is negative; urgent when they are very dissatisfied.</HelpDef>
          <HelpDef term="The customer asked for a manager or another person">The customer demanded someone else instead of the person they were talking to.</HelpDef>
          <HelpDef term="The customer said they would leave">Cancel an order or the service, go to a competitor, close the account.</HelpDef>
          <HelpDef term="Repeat contact">The customer said they had already contacted you about this.</HelpDef>
          <HelpDef term="The customer insulted or threatened the operator">Not a mark against the operator — a reason to support them.</HelpDef>
          <HelpDef term="The operator spoke rudely or harshly">Urgent. Only by the words said, never by the sound of the voice.</HelpDef>
          <HelpDef term="The operator pushed the customer&apos;s problem away">Phrases like «that is not ours», «call somewhere else».</HelpDef>
          <HelpDef term="The call ended with neither a solution nor a next step">The customer had a request, and neither a solution nor a next step was named.</HelpDef>
          <HelpDef term="The operator often began speaking over the customer">Attention. Measured from the recording: four times or more, and more often than once in two minutes, the operator began speaking while the customer was still speaking. A short «yes», «uh-huh» is not counted. Instead of a quote it has a number and a place in the recording.</HelpDef>
          <HelpDef term="A long silence in the conversation">For information. Nobody spoke for twenty seconds or more. A reason to look, not a mark: the operator may have been checking something.</HelpDef>
          <HelpDef term="Began dissatisfied — ended pleased">A good example: worth showing to the team.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Your staff&apos;s calls">
        <p>
          Calls your staff take and make <strong>in the CRM browser</strong> are analysed like the AI operator&apos;s — once an administrator has turned on <HelpKey>Record and analyse operators&apos; calls</HelpKey> in <strong>Settings → VoIP</strong>. It is off by default, and no conversation is recorded.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="What is recorded">The conversation, as two tracks: the customer apart, the operator apart. That is why it shows who said what, who began speaking over the other and where nobody spoke. Up to an hour of a conversation is recorded.</HelpDef>
          <HelpDef term="What happens after a call">In a few minutes the recording becomes text, turn by turn; a few minutes later the call is analysed. Meanwhile the card says «The recording is becoming text».</HelpDef>
          <HelpDef term="What is kept">The recording you can play — for 90 days. The two separate tracks are deleted as soon as the text has been made from them.</HelpDef>
          <HelpDef term="Which calls do not come here">Calls taken elsewhere than the CRM browser (a desk phone, another provider), and calls made before the switch was turned on.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="warning">
        <p>
          The CRM does not announce on a call that it is being recorded. Telling customers and staff about the recording is your company&apos;s duty: do it before you turn the switch on.
        </p>
      </HelpCallout>

      <HelpCallout kind="tip">
        <p>
          When the customer said only a few words, the call is marked «Too little was said to judge». That is not a low mark: no verdict is given on so little. An empty queue is normal too: «All is well» — nothing needs a look in the chosen period. While the page is open it looks for newly analysed calls by itself: the numbers follow, and the list does not move under your hand — the button <HelpKey>1 new call — show</HelpKey> appears above it.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Silence and interruptions are measured only for staff calls recorded as two tracks; the AI operator&apos;s calls have no such numbers, and the screen shows none. The speed of speech is not measured yet. The text of a staff call is made by speech recognition, which can mishear — which is why the recording is always beside it. The analysis is a reading by artificial intelligence and it can be wrong — which is why every signal carries a quote and the last word is yours. A signal whose quote is not in the text of the call is not shown to you.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          A manager and an administrator see the calls of the whole team; everyone else sees only their own. Only a supervisor decides «Right / A mistake», and who decided is kept. Everything concerns the calls of your organization only.
        </p>
      </HelpCallout>
    </div>
  )
}
