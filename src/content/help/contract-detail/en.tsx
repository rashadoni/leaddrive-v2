"use client"

/**
 * Contract detail (record) page — help article (English).
 * Covers the single-contract record workflow: header + action buttons,
 * stat cards, Details, Approval Chain, Version History + AI Redline,
 * E-Signature, Deviations, Revenue Recognition, AI Insights + Risk,
 * Milestones, View Document / Amend dialogs. The LIST page (contracts)
 * is a separate "contracts" article.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ContractDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You work in sales, legal, or finance and are handling one specific contract"
        goal="Open a contract record, read every section, and take the key actions: submit for approval, send for signature, amend, and track deadlines and risk"
      >
        You reach this page by clicking a row in the contracts list (or a direct contract link). The
        back arrow (<HelpKey>←</HelpKey>) at top-left returns you to the list. All data and actions are
        scoped to your organization; a few panels (Revenue Recognition, Issue an invoice, Reindex) are
        only visible to <strong>an administrator and a manager</strong>.
      </HelpScenario>

      <HelpSection title="The simple view of the card">
        <p>
          In the simple view a contract's card is a track of statuses (<strong>Draft → Approved → Signed → In
          force</strong>), four figures (<strong>Amount</strong>, <strong>Term</strong>,{" "}
          <strong>Signatures</strong>, <strong>Client's debt</strong>) and the block <strong>What to do now</strong>{" "}
          with its one main button. Below are four sections that open on a click: <strong>Signature</strong>,{" "}
          <strong>Documents and money</strong>, <strong>Text and versions</strong>, <strong>Details</strong>.
        </p>
        <HelpStep n={1}>
          <p>
            <strong>Approval in one click.</strong> An administrator clicks <HelpKey>Send for signature</HelpKey>{" "}
            right on a draft: the approval is recorded as theirs and the signing window opens at once. A manager
            clicks <HelpKey>Ask the director to approve</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The administrator gets a notice and sees <HelpKey>Approve</HelpKey> and{" "}
            <HelpKey>Return with a remark</HelpKey> on the card. A returned contract is put back to draft by its
            author, fixed and sent again.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip" label="Where the rest is">
          Deviations, revenue recognition, AI analysis, the risk score and the approval chain with
          stages are hidden in the simple view. An administrator turns the full view on with{" "}
          <HelpKey>View of the section</HelpKey> on the contracts list. Everything below describes the full view.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="What's on the page">
        <p>
          At the top there's a document icon, the contract title, the contract number below it, and a
          colored <strong>status badge</strong> (e.g. <em>Draft</em>, <em>Pending Approval</em>,{" "}
          <em>In force</em>). If the contract was auto-spawned from an accepted quote, a green
          "view source" chip appears under the number. Under the title is the actions bar: in the full view, when the status fits, the filled
          <HelpKey>Submit for Approval</HelpKey>; big tiles <HelpKey>Discussion</HelpKey>,{" "}
          <HelpKey>View document</HelpKey>, and for a contract in force <HelpKey>Letter to client</HelpKey> and{" "}
          <HelpKey>Renew</HelpKey> — each says in a line what it is; the rare ones — editor, amendment,
          invoice, termination, cancelling, deleting — wait under <HelpKey>More</HelpKey>, each with a line of what it does.
          The parties, the amount and the dates are changed with <HelpKey>Edit</HelpKey> next to the status.
        </p>
        <p>
          Below the title sit four stat cards: <strong>Days active</strong>, <strong>Value</strong>,{" "}
          <strong>Type</strong>, and <strong>Days left</strong>. Further down, cards (panels) stack
          one after another: <strong>Details</strong>, the <strong>Approval Chain</strong> (if any),{" "}
          <strong>Version History</strong>, <strong>AI Redline</strong> (when 2+ versions exist),{" "}
          <strong>E-Signature</strong>, <strong>Deviations</strong>, <strong>Revenue Recognition</strong>{" "}
          (finance users), <strong>AI Insights</strong>, <strong>Risk Score vs Playbook</strong>,{" "}
          <strong>AI Search Index</strong> (finance), and <strong>Deadlines &amp; obligations</strong>.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Status badge">Shows the contract's status (Draft, Pending Approval, In force, Expired, etc.) — repeated in the header and the Details card.</HelpDef>
          <HelpDef term="Approval Chain">The stages a contract passes to be approved — appears only after you submit the contract for approval.</HelpDef>
          <HelpDef term="Version">A saved snapshot of the contract body (number, source, date, content hash). Amending and signing each create a new version.</HelpDef>
          <HelpDef term="AI Redline">An AI comparison of clause-level changes between two versions (added / removed / modified).</HelpDef>
          <HelpDef term="Envelope (E-Signature)">A signing package sent to signers — each signer carries its own status.</HelpDef>
          <HelpDef term="Deviation">A contract clause that drifts from the standard (playbook) — a mark: critical / warning / info.</HelpDef>
          <HelpDef term="Performance obligation (Revenue Recognition)">A deliverable under the contract and how its revenue is recognized (point in time, straight-line, milestone, usage-based).</HelpDef>
          <HelpDef term="Deadline">Who does what by when under the contract and who watches it — with a reminder to the person responsible.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title={"Step by step: discuss the contract with colleagues"}>
        <HelpStep n={1}>
          <p>Press <HelpKey>Discussion</HelpKey> at the top of the page.</p>
          <HelpCallout kind="see" label={"What you'll see"}>The talk about this contract opens on the right. Colleagues who can open contracts see it; the other side never does. The orange number on the button is the new messages of your colleagues.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Write a message and press Enter (Shift + Enter is a new line). To call a colleague, type @ and pick the name. <HelpKey>File</HelpKey> attaches a file or a picture, or paste a picture straight into the field.</p>
          <HelpCallout kind="see" label={"What you'll see"}>The colleague you called is notified, and pressing the notification opens this page on your message. If it did not go, with no internet for example, the message stays in the talk with <HelpKey>Send again</HelpKey> next to it.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Point at a message: <HelpKey>Reply</HelpKey> works on any, <HelpKey>Edit</HelpKey> and <HelpKey>Delete</HelpKey> only on your own.</p>
          <HelpCallout kind="see" label={"What you'll see"}>A changed message says “edited”, and “Message deleted” stays where a removed one was. <HelpKey>Follow</HelpKey> tells you about every new message; without it you are notified only when somebody calls you.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: submit the contract for approval">
        <HelpStep n={1}>
          <p>
            If the contract is in <strong>Draft</strong> status, a blue{" "}
            <HelpKey>Submit for Approval</HelpKey> button shows at top-right — click it.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Submit for Approval" dialog opens. At the top: "Add approval stages. Each stage will be
            processed sequentially," then one stage block below. If the body still has unfilled{" "}
            <HelpKey>{"{{variables}}"}</HelpKey>, the button shows a red warning instead of the dialog
            and asks you to fill those variables first.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            In each stage type a <strong>label</strong> (e.g. "Manager, Legal, CFO"), optionally an{" "}
            <strong>SLA (h)</strong> value, and pick a <strong>mode</strong>:{" "}
            <HelpKey>All must approve</HelpKey>, <HelpKey>Any one approves</HelpKey>, or{" "}
            <HelpKey>Quorum</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Choosing "Quorum" opens a small number field asking how many approvals suffice (1 up to the
            approver count). Inside a stage you can add a role (e.g. <em>admin / manager</em>) with{" "}
            <HelpKey>Add approver</HelpKey>.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Add more stages if needed (up to 5) with <HelpKey>Add stage</HelpKey>, then confirm with{" "}
            <HelpKey>Submit for Approval</HelpKey> at the bottom-right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The button turns to "Submitting…", the dialog closes, and a new <strong>Approval Chain</strong>{" "}
            card appears on the page — each stage with its mode, SLA, and status (pending / approved /
            rejected). The contract status updates too.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            If you are an approver and the stage is current, green <HelpKey>Approve</HelpKey> and red{" "}
            <HelpKey>Reject</HelpKey> buttons appear on that row — click the right one.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            After your decision the row's status updates and the chain advances to the next stage.
            Stages whose turn hasn't come show no buttons — hovering shows a "waiting for its turn" hint.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: send for signature (e-signature)">
        <HelpStep n={1}>
          <p>
            In the <strong>E-Signature</strong> card, click <HelpKey>Send for Signature</HelpKey> at
            the top-right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Send for Signature" dialog opens with the list of signers. If the contract names the
            counterparty's contact, their name, number and email are already filled in — check them.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            For each signer enter a <strong>name</strong> and at least one of the two: a{" "}
            <strong>mobile number (WhatsApp)</strong> or an <strong>email</strong>. Add more people (up to 10)
            with <HelpKey>Add signer</HelpKey>. A message of your own is optional.
          </p>
          <HelpCallout kind="tip" label="Through DocuSign">
            If the company's DocuSign account is connected in Settings → Integrations, the window first asks{" "}
            <strong>How to send it?</strong> With <HelpKey>Through DocuSign</HelpKey> DocuSign writes the letter, so
            everybody needs an email. Once it is signed, the contract takes effect by itself and the signed PDF is among its files.
          </HelpCallout>
          <HelpCallout kind="see" label="What you'll see">
            A signer with a number gets the link in WhatsApp and confirms the signature with a six-digit code
            sent to that same number. A signer without a number signs by the link from the email, without a
            code. Write the number with the country code: +994 50 …
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click <HelpKey>Send for Signature</HelpKey> at the bottom-right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A <strong>Sent for signature</strong> dialog opens: for each signer it shows what went out —
            "WhatsApp: sent", "Email: sent". <HelpKey>Copy link</HelpKey> stays as a spare way to pass the
            link on yourself.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Until a signer has signed, their row shows whether the message was delivered and whether they
            opened the link. <HelpKey>Remind</HelpKey> sends the link again (no more than once in three hours);{" "}
            <HelpKey>Correct the number</HelpKey> changes the number or email and sends the link to the new
            address at once.
          </p>
          <HelpCallout kind="tip" label="Important">
            After a reminder or a corrected number the earlier link stops working. The system also reminds by
            itself: three days later, up to three times. If WhatsApp says "not delivered", check the number.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Once everyone has signed, a <strong>Signature sheet</strong> appears under the envelope: who
            signed, how, when and from which IP address, whether the signature was confirmed by a code and to
            which number, and the fingerprint (SHA-256) of the signed text. <HelpKey>Signed PDF</HelpKey>{" "}
            downloads the signed text with the signature sheet as its last page.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Everyone who signs can download their copy on the signing page at once, and when all have signed
            the final PDF comes to them in WhatsApp and by email. Each signer carries a{" "}
            <strong>Simple signature</strong> tag: the code strengthens the proof, but by law only a qualified
            signature — ASAN İmza or SİMA — equals a handwritten one.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Step by step: a contract signed on paper">
        <HelpStep n={1}>
          <p>
            Signed the contract on paper with a stamp? In the <strong>E-Signature</strong> card click{" "}
            <HelpKey>Signed on paper</HelpKey>. The button is on an approved contract. On a draft — a contract signed
            before the CRM — only an administrator sees it: such a contract skips approval.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Enter the <strong>date signed</strong> and upload the <strong>scan</strong> of the signed contract — PDF, JPG
            or PNG up to 10 MB. Click <HelpKey>Mark as signed</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The contract becomes In force. The card shows «Signed on paper · recorded by …» and an{" "}
            <HelpKey>Open scan</HelpKey> button. Renewal reminders come 90, 60, 30, 14 and 7 days before the end date,
            and the day after it the contract becomes Expired. If the contract had been sent for e-signature, that
            invitation is cancelled and its links stop working. The scan can't be deleted from the contract's files.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Step by step: terminate, cancel, return to draft">
        <HelpStep n={1}>
          <p>
            <strong>Terminate</strong> a contract in force: the <HelpKey>…</HelpKey> menu in the header →{" "}
            <HelpKey>Terminate contract</HelpKey>. Enter the first day the contract no longer applies, the reason, a
            comment and, if you have it, the scan of the termination agreement.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Today or an earlier day — the contract is Terminated at once. A later day — it stays In force until then, with
            a «Terminated from …» line under the header and a <HelpKey>Withdraw termination</HelpKey> button; on that
            day the status changes by itself. Renewal reminders stop, and invitations to sign the contract, a protocol
            or an act are cancelled when the contract becomes Terminated.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Cancel</strong> a contract that hasn't taken effect (draft, in approval, approved): the{" "}
            <HelpKey>…</HelpKey> menu → <HelpKey>Cancel contract</HelpKey>; the reason is required. The contract
            becomes Cancelled and the approval still under way is closed.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            A <strong>rejected</strong> contract: the <HelpKey>Return to draft</HelpKey> button in the header. Fix it
            and send it for approval again — the previous round stays in the history.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            <strong>What isn't allowed</strong>: deleting a signed contract (terminate or cancel it); quietly changing
            the amount, dates or text of an approved one — it goes back to draft and approval; changing a signed
            contract's terms unless you're an administrator; two contracts with one number.
          </p>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Step by step: renew the contract">
        <HelpStep n={1}>
          <p>
            90 days before the end, a line «Ends on … — in N days» with <HelpKey>Renew</HelpKey> appears under the header
            of a contract in force; the same button is in the header of a contract in force or an expired one, and the reminder
            e-mail has a link that opens this window.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Check the dates and amount — they are filled in: the next term of the same length and the same amount. Press{" "}
            <HelpKey>Create the renewal draft</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A draft of the new contract opens, with the same parties, text and terms and the number «old number/year». It
            is approved and signed as usual. The old contract becomes «Renewing», and when the new one is «In force» —
            «Renewed», and its reminders stop. Cancel or delete the renewal draft and the old one is «In force» again. An
            expired contract stays «Expired» after its renewal.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            The renewal reminder goes to the person who made the contract — in the bell and by e-mail. When there is no
            author, or they no longer work here, to the administrators and managers.
          </p>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Auto-renewal: the contract renews by itself">
        <HelpStep n={1}>
          <p>
            If the contract says «it renews for such a term unless a party objects so many days before the end», record
            it: in «New contract», on the «Terms» step, with the tick{" "}
            <HelpKey>The contract renews by itself unless a party objects</HelpKey>; in an existing contract, in the{" "}
            <strong>Details</strong> section with <HelpKey>Turn on auto-renewal</HelpKey>. Say for how many months it
            renews and how many days before the end a party may still object.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The ready-made service, supply and lease templates add such a clause to the text themselves; in other
            templates and in your own text you write it yourself — the tick only records the term. The clause in the
            ready-made templates is a sample: read it before signing. On a signed contract only an administrator turns
            auto-renewal on or changes it; an approved contract goes back to draft with the change.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            The day after its end date such a contract does not become «Expired»: the term moves forward by itself, the
            number, text and signatures stay as they are, and the amount of one term is added to the contract amount — it
            can be invoiced. For a month the card shows «Renewed automatically …», and the list marks the end date
            «renews by itself».
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Reminders come 30, 14 and 7 days before <strong>the last day to object</strong>, not before the end of the
            contract. From 30 days before it the card asks in «What to do now»: <HelpKey>Let it renew</HelpKey> or{" "}
            <HelpKey>Do not renew</HelpKey>.
          </p>
          <HelpCallout kind="tip" label="Important">
            <HelpKey>Do not renew</HelpKey> only turns the renewal off in the CRM — the contract then ends on its date.
            The CRM sends the counterparty nothing: telling them in time, as the contract says, is yours to do. Changed
            your mind — <HelpKey>Turn on again</HelpKey> while the contract is in force.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Money on the contract">
        <HelpStep n={1}>
          <p>
            Above the document chain is the <strong>Money on the contract</strong> block: the contract value, what is
            invoiced (drafts apart), paid, what the customer owes and how much of it is overdue, and what is left to
            invoice. Cancelled and refunded invoices don't count; invoices in another currency are a line of their own.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            An invoice without a price protocol is for what is left, not the whole value. Once the contract is fully
            invoiced, no new invoice is made. A draft, a contract in approval, rejected or cancelled is not invoiced.
          </HelpCallout>
        </HelpStep>
      </HelpSection>
      <HelpSection title="Step by step: the document chain — protocol, invoice, act">
        <HelpStep n={1}>
          <p>
            At the top of the card is the <strong>Document chain</strong>: contract → price agreement protocol → invoices →
            acceptance acts. The missing link is highlighted. Click <HelpKey>Prepare a protocol</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            «Appendix No. 1» opens: lines come from the deal (at the discounted price) and are added with{" "}
            <HelpKey>From catalogue</HelpKey> and <HelpKey>Line</HelpKey>. Prices exclude VAT; one VAT rate per document.
            Quantity is optional in a protocol. When prices change — <HelpKey>New protocol</HelpKey>, the next appendix; the
            earlier one stays in the history.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Click <HelpKey>Issue an invoice</HelpKey> — lines and prices come from the protocol in force, VAT on top.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            If an invoice's price differs from the protocol, a yellow warning shows both prices. Restore the price or record
            the reason — it goes to the invoice's history.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click <HelpKey>Create an act</HelpKey> next to the invoice in the chain, or <HelpKey>Acceptance act</HelpKey> on the
            invoice itself.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The act opens with the invoice's lines; if only part was delivered, lower the quantity. Its text comes from the
            contract: parties, number, date. <HelpKey>PDF</HelpKey> has signature places for both sides. A draft can be{" "}
            <HelpKey>Cancel</HelpKey>led — its number is not reused.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            On the protocol's or act's page, in the <strong>Signature</strong> block, click{" "}
            <HelpKey>Send for signing</HelpKey>. The people who signed the contract are filled in.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The document's text is frozen and links go to the signers — it cannot change, only be{" "}
            <HelpKey>Recall from signing</HelpKey>ed. When everyone has signed, the document is «Signed» with a signature
            sheet and a signed PDF. If someone declines, it becomes a draft again.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: amend the contract (new version)">
        <HelpStep n={1}>
          <p>
            Press <HelpKey>More</HelpKey> under the title and choose <HelpKey>Amend</HelpKey>.
            (This option only shows in eligible statuses — draft, pending approval, approved, signed,
            in force.)
          </p>
          <HelpCallout kind="see" label="What you'll see">
            An "Amend Contract" dialog opens with the body field full of the current document. The note
            at the top explains: the current signed version is preserved in history, and the amendment
            takes effect only after it is approved and signed again.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Edit the <strong>Amended document</strong> body; optionally change the title or add a
            one-line <strong>Change note</strong>. Then click <HelpKey>Save amendment</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            After saving the dialog closes and a new version (source: <em>amendment</em>) is added to
            the <strong>Version History</strong> card. If the body is left empty, saving is blocked and
            a red warning appears.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: compare versions and generate an AI redline">
        <HelpStep n={1}>
          <p>
            In the <strong>Version History</strong> card, when at least two versions exist,{" "}
            <HelpKey>From</HelpKey> and <HelpKey>To</HelpKey> dropdowns appear below. Pick two different
            versions and click <HelpKey>Compare</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A line-by-line diff dialog opens: removed lines marked red "−", additions green "+". If the
            document is very large, a "too large" message shows with a <HelpKey>Download PDF</HelpKey>
            offer instead.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            For a deeper analysis, in the <strong>AI Redline</strong> card pick two versions (the latest
            two are pre-selected) and click <HelpKey>Generate AI Redline</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The button switches to "Generating…", then an overall assessment and a "Clause-level
            changes" list appear — each tagged added / removed / modified with a severity color. If
            there are no differences, "No material clause-level differences detected" shows; the model,
            cost, and date are noted below.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: AI insights and playbook risk">
        <HelpStep n={1}>
          <p>
            In the <strong>AI Insights</strong> card, click <HelpKey>Extract clauses &amp; obligations</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            After an "Extracting…" wait, <strong>Clauses</strong> and <strong>Obligations</strong> lists
            appear — each clause with a category and risk badge, each obligation with party, due date,
            and condition. Model, time, and token info are noted at the top.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Once extraction is done, the <HelpKey>Score risk vs playbook</HelpKey> button in the{" "}
            <strong>Risk Score vs Playbook</strong> card becomes active — click it.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            An overall risk badge (low / medium / high) shows in the title, plus per-clause risk scores.
            If new deviation marks were created, their count shows with a hint to review the «Deviations»
            block above. The button stays disabled until extraction is complete.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            In the <strong>Deviations</strong> card, on each flagged clause click <HelpKey>Acknowledge</HelpKey>{" "}
            or <HelpKey>Waive</HelpKey>. <HelpKey>Re-scan</HelpKey> refreshes the marks.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Clicking "Waive" opens a small dialog asking for a reason. After your decision the mark's
            status changes (flagged → acknowledged / waived). If there are no deviations, a "No
            deviations detected" message shows.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: deadlines and obligations (and viewing the document)">
        <HelpStep n={1}>
          <p>
            In the <strong>Deadlines &amp; obligations</strong> section click <HelpKey>Add a deadline</HelpKey>. Write
            what to do, pick whose obligation it is (us or the other side) and who of your people watches it, then
            when: <HelpKey>A date</HelpKey>, <HelpKey>Every month</HelpKey> or <HelpKey>After an event</HelpKey>.
            Choose how many days ahead to remind and click <HelpKey>Save deadline</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The deadline appears in the section; an overdue one is marked «N d overdue». <HelpKey>Done</HelpKey>{" "}
            closes a dated deadline, and moves a monthly one to the next month, leaving it open. An «after an event»
            deadline has no date until you click <HelpKey>It happened</HelpKey> — then the CRM works out the day
            itself. The reminder goes to the person responsible, in the bell and by e-mail — the chosen number of days
            ahead and then every day until the deadline is marked; if nobody watches it, to the administrators. Each
            deadline has <HelpKey>Edit</HelpKey> and <HelpKey>Delete deadline</HelpKey>. If AI reading of contracts is
            on, <HelpKey>Find deadlines in the text with AI</HelpKey> offers deadlines from the text — only the ones
            you add yourself get onto the list.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            To read the contract body, click <HelpKey>View document</HelpKey> at the top-right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The full text shows in a dialog with a <HelpKey>Download PDF</HelpKey> button below. If there
            is no text yet, the note "This contract has no document text yet. Generate it from a template
            or upload a file" appears.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          An administrator and a manager also see the <strong>Revenue Recognition</strong>{" "}
          panel: there you add a performance obligation (description, recognition method, period, and
          milestones if needed) with <HelpKey>Add obligation</HelpKey>, and refresh the schedule with{" "}
          <HelpKey>Recalculate allocation</HelpKey>. The same users get <HelpKey>Issue an invoice</HelpKey>{" "}
          under «More» and <HelpKey>Reindex for AI Search</HelpKey> in the{" "}
          <strong>AI Search Index</strong> panel.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          <HelpKey>Delete Contract</HelpKey> under «More» is there only for an unsigned draft, a rejected or a
          cancelled contract, and deleting cannot be undone. A signed contract is not deleted: one in force is
          terminated (<HelpKey>Terminate contract</HelpKey>), and one that has not taken effect is cancelled
          (<HelpKey>Cancel contract</HelpKey>) — the reason stays in the history.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          All contract data is scoped to your organization — you cannot see or change another organization's
          contract. For approval, only matching-role or assigned users see the approve/reject buttons,
          and the server re-checks every decision. Revenue Recognition, issuing an invoice and Reindex are
          open only to an administrator and a manager.
        </p>
      </HelpCallout>
    </div>
  )
}
