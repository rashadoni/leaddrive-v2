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
          At the top are the period buttons: <HelpKey>Today</HelpKey>, <HelpKey>Last 7 days</HelpKey>, <HelpKey>Last 30 days</HelpKey>, <HelpKey>Last 90 days</HelpKey>. Below are four tabs: <HelpKey>Needs attention</HelpKey> (the page opens on it), <HelpKey>Operators</HelpKey>, <HelpKey>All calls</HelpKey> and <HelpKey>Quality checklist</HelpKey>. The first holds a greeting — how many calls were analysed, which are worth a look and what went well — and six coloured figures. A click on a figure opens <strong>exactly the calls it counts</strong>: above the list it says what is shown and how many calls there are (for example, «Complaint intent · 1 call»), and on a phone the page moves down to the list by itself:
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
            Choose a filter: <HelpKey>Needs a look</HelpKey>, <HelpKey>About the customer</HelpKey>, <HelpKey>About the operator</HelpKey>, <HelpKey>Good examples</HelpKey> or <HelpKey>All</HelpKey>.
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
          <HelpDef term="Quality checklist">Your company&apos;s questions and the answer to each — see «Quality checklist» below.</HelpDef>
          <HelpDef term="The conversation">As in a messenger: the customer on the left, the operator on the right, every turn by number; the quote of a signal is marked in the text. For a call recorded as two tracks the time of a turn stands beside its number: press it and the recording plays from there.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Quality checklist">
        <p>
          Every analysed call is checked against your company&apos;s questions. The answers stand on the call&apos;s card, between «AI&apos;s judgement» and the conversation; the result is next to the heading — for example, «5 of 6».
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Yes">The operator did it. Below is <strong>the operator&apos;s own words</strong>: the quote, who said it and in which turn. A «yes» the AI could not show a quote for does not count.</HelpDef>
          <HelpDef term="No">The call gave an occasion for it, and the operator did not do it.</HelpDef>
          <HelpDef term="No occasion">The question does not apply to this call — for example, «Met dissatisfaction with understanding» when the customer was not dissatisfied. It counts neither for nor against.</HelpDef>
          <HelpDef term="No answer">The AI found no words to answer by. A supervisor may answer; the mark is not touched. A very long call (more than 160 turns) is not read whole by the AI: its «no» does not count there and stays «no answer» — the operator may have done it in the part it did not see.</HelpDef>
          <HelpDef term="measured">«Did not speak over the customer» is answered by the recording, not by the AI. Only for staff calls recorded as two tracks; for the rest — «Not measured for this call».</HelpDef>
        </dl>
        <HelpStep n={1}>
          <p>
            If you are a supervisor, press <HelpKey>Change</HelpKey> next to a wrong answer and choose the right one.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            The answer shows «changed by a supervisor», and below it «The AI&apos;s answer was: …». The AI&apos;s first answer is never erased: how often the AI is right is counted from it.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            When you have looked through every answer, press <HelpKey>I have checked the list</HelpKey> below the list.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            «Checked by» and your name appear. The answers you did not change count as confirmed.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            If the call is worth showing to the team, press <HelpKey>Keep as an example</HelpKey> at the top of the card.
          </p>
          <HelpCallout kind="see" label="On the screen you will see">
            The «Example call» mark appears. Everyone who can open this section may listen to such a call, and it joins «Worth hearing» on the «Operators» tab. <HelpKey>Remove from examples</HelpKey> puts it back.
          </HelpCallout>
        </HelpStep>
        <p>
          <strong>When the operator disagrees.</strong> An operator sees the answers on their own calls. Below an answer they think is wrong they press <HelpKey>I disagree</HelpKey> and write why — once per answer. Supervisors and administrators are told at once — in the bell and with a browser push; the notice opens the call&apos;s card. The disagreement is also in the strip at the top of the «Operators» tab and on the call&apos;s card. A supervisor presses <HelpKey>Decide</HelpKey> and either accepts (choosing the right answer) or declines, with a word or two for the operator if they wish. While a disagreement waits there is no <HelpKey>Change</HelpKey> next to that answer — it is changed only by the decision. The operator sees the outcome below the same answer: «accepted» or «declined».
        </p>
      </HelpSection>

      <HelpSection title="Write your own questions">
        <p>
          The <HelpKey>Quality checklist</HelpKey> tab holds your questions for every call. At first a <strong>ready list</strong> of seven questions is in force: greeting, clarifying the matter, not speaking over the customer, understanding for dissatisfaction, a warning before a wait, a concrete next step, a goodbye. Make it yours:
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Reword">Write the question in your own words — for example, «Named the delivery date». The measured question cannot be reworded.</HelpDef>
          <HelpDef term="Move up / Move down">The order of the questions — the call&apos;s card shows them in the same order.</HelpDef>
          <HelpDef term="Remove">Take out a question you do not need. A removed ready question can be added back with the button below.</HelpDef>
          <HelpDef term="Add a question">A question of your own. The list holds 12 questions at most.</HelpDef>
          <HelpDef term="Save">Changes take effect only after this button; <HelpKey>Undo the changes</HelpKey> drops what is not saved, <HelpKey>Return the ready list</HelpKey> brings back the seven ready questions.</HelpDef>
        </dl>
        <p>
          On the right is the card <strong>How often the AI&apos;s answers stand</strong>: the share of the AI&apos;s answers that supervisors left as they were, last 180 days. It appears after 20 checked answers — which is why opening calls and pressing «I have checked the list» matters.
        </p>
        <HelpCallout kind="tip">
          <p>
            A new list applies only to calls analysed <strong>after</strong> it is saved. Calls already analysed keep the questions they were checked by: old answers are not rewritten for new questions. Only a manager and an administrator change the list; everyone else can read it.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Operators: everyone next to their own team">
        <p>
          The <HelpKey>Operators</HelpKey> tab holds a table for the chosen period: a line per operator and, last, the <strong>Team</strong>. The AI operator is a line of its own. The lines are ordered by the number of calls, not by the mark. Someone who is not a supervisor sees only their own line and the team&apos;s; the team&apos;s line is shown only when the team has at least two other operators — otherwise it would be one colleague&apos;s numbers.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Checklist">The share of «yes» answers (among «yes» and «no») and the difference from the team. Shown from 5 checked calls — before that, «few calls».</HelpDef>
          <HelpDef term="Difficult calls">The share of calls the customer began already dissatisfied. It stands next to the mark so that a hard shift does not read as a low mark.</HelpDef>
          <HelpDef term="Left dissatisfied">The share of calls the customer ended dissatisfied.</HelpDef>
          <HelpDef term="Saved">How many calls began with dissatisfaction and ended well.</HelpDef>
          <HelpDef term="Interruptions per call">The average number of interruptions in a call — only for calls recorded as two tracks.</HelpDef>
        </dl>
        <p>
          Choose a line — the operator&apos;s card opens on the right: <strong>Goes well</strong> (questions where they are ahead of the team), <strong>To work on</strong> (the questions with the most «no» and in how many calls), signals (rude wording, passing the problem on, a call with no solution — in how many calls) and <strong>Worth hearing</strong>: their own call with the most questions not met and the calls a supervisor kept as examples.
        </p>
        <HelpCallout kind="warning">
          <p>
            A call in which the customer insulted the operator does not touch the mark. The operator is judged by what was said and measured, never by the sound of the voice. The table is not a «ranking of the worst», and no answer has an automatic consequence: the AI suggests, a person decides.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="What the signals mean">
        <dl className="rounded-md border p-3">
          <HelpDef term="The customer said they would complain">Urgent. The customer named a complaint to the regulator, a court, management or social media. A few minutes after the call the managers and administrators with telephony open are notified.</HelpDef>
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
          <HelpDef term="Who listens and reads">The recording and the text — the team&apos;s lead, an administrator and the employee who took the call. Colleagues see in the journal and on the customer&apos;s and the lead&apos;s card that the call took place, and the note about it, but not the recording, the text or the summary. A call kept as an example can be played by everyone who has this section.</HelpDef>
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

      <HelpSection title="The weekly report goes to the people who lead by itself">
        <p>
          On the <HelpKey>Weekly report</HelpKey> tab a manager or an administrator turns the report on with one button. From then on, every Monday at 9:00 (the company&apos;s time) last week&apos;s report arrives in their mail. The report is off by default.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="What the letter holds">How many calls were analysed, how customers ended the conversation, how many left dissatisfied, which calls are worth a look (each with a link), every operator&apos;s result, what the team does well and what to work on. The numbers are counted the way this section&apos;s screen counts them, with the week before next to them.</HelpDef>
          <HelpDef term="Who gets it">Every manager and administrator who has telephony open, or only the people you choose. It cannot be sent to other employees: it shows everybody&apos;s results.</HelpDef>
          <HelpDef term="What it looks like">Last week&apos;s letter stands on the right exactly as it will arrive. <HelpKey>Send it to me now</HelpKey> sends it to your own address only.</HelpDef>
          <HelpDef term="What it leaves out">The letter holds no customer&apos;s name, number or words: a letter is easily forwarded. You see them in the call&apos;s card. No letter is sent for a week without calls.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          A manager and an administrator see the calls of the whole team; everyone else sees only their own and those a supervisor kept as an <strong>example</strong>. In the «Operators» table a member of staff sees only their own line and (when the team has at least two other operators) the team&apos;s line. Only a supervisor decides «Right / A mistake», writes the checklist&apos;s questions and changes answers; who decided is kept. Everything concerns the calls of your organization only.
        </p>
      </HelpCallout>
    </div>
  )
}
