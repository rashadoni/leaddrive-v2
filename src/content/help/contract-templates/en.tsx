"use client"

/**
 * Contract Templates & Clauses — help article (English).
 * Rewritten into the video-script format: covers ONLY the
 * /contracts/templates page — two tabs (Templates + Clause Library),
 * search/filters, the template and clause editors, the AI
 * clause-drafting co-pilot, approve/retire governance and deletion.
 * Contract GENERATION (the Contracts page) is NOT covered here.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function contracttemplatesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You're in a legal, sales-ops or admin role"
        goal="Build reusable contract templates and maintain a governed library of pre-approved legal clauses"
      >
        The page is titled <HelpKey>Templates &amp; Clauses</HelpKey>, with the line "Manage reusable
        contract templates and the governed clause library" underneath. It has two tabs:{" "}
        <HelpKey>Templates</HelpKey> and <HelpKey>Clause Library</HelpKey>. Everything is scoped to
        your organization — you never see another organization's templates or clauses.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <p>
          A document icon sits next to the title, and this help button is at the top right. Below
          come the two tabs; each tab name shows a small count badge of how many items it holds (e.g.{" "}
          <HelpKey>Templates 3</HelpKey>). The <strong>Templates</strong> tab is open by default.
        </p>
        <p>
          The <strong>Templates</strong> tab has a search box and the <HelpKey>Upload from Word</HelpKey> and{" "}
          <HelpKey>New Template</HelpKey> buttons on top, then cards: the ready-made templates and your own, in the
          order a manager sees them in «New contract», with <strong>Blank contract</strong> last. Each card shows the
          name, a mark — <strong>Ready-made</strong>, <strong>Your text</strong> or <strong>Your own</strong> — the
          description, the contract type and the clause count, and at the bottom the <HelpKey>Edit</HelpKey> and{" "}
          <HelpKey>More</HelpKey> buttons.
        </p>
        <p>
          The <strong>Clause Library</strong> tab has a search box, three filters (status, risk,
          category), a <HelpKey>New Clause</HelpKey> button and a <HelpKey>Draft with AI</HelpKey>{" "}
          button, then the clause list. Each clause row shows the title, the (optional) category, a
          risk badge, a status badge, a version badge, an approve/retire button, plus edit and
          delete.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Template">A named contract blueprint — it bundles a contract type, an optional default duration (months), a list of clause blocks and a set of variables.</HelpDef>
          <HelpDef term="Clause (inside a template)">One section of the contract text: a title and its text. Where each contract will have its own words, a field is inserted into the text and shows as a chip. A clause can be shown only on a «yes» or «no» answer to a question.</HelpDef>
          <HelpDef term="Field">A gap in the text. A green field is filled in by the CRM itself — both parties&apos; details from «Our details» and the counterparty&apos;s card, the number, date, amount and term from the contract. A yellow field is the template&apos;s question: the manager is asked when a contract is created (text, number, date or «yes / no»).</HelpDef>
          <HelpDef term="Question">What the manager types on the «Terms» step of «New contract»: which services are provided, say, or how many days there are to pay. The ready-made templates come with their questions — rewrite or remove any of them.</HelpDef>
          <HelpDef term="Version">Every save bumps the version (v1, v2, …). The list always shows the latest version.</HelpDef>
          <HelpDef term="Library clause">A single, governed legal paragraph — with a risk level, status, category, governing law, owner and a link to a primary clause.</HelpDef>
          <HelpDef term="Risk level">"Standard" (green), "Fallback" (yellow) or "High Risk" (red) — signals how standard the clause is.</HelpDef>
          <HelpDef term="Status">"Draft", "Approved" or "Retired" — shows whether the clause is fit for use.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Ready-made templates: change, hide, bring back">
        <p>
          The list already holds ready-made templates: service, sale, supply, lease, works, an interest-free loan and
          a non-disclosure agreement. They are sample texts in Azerbaijani, marked <strong>Ready-made</strong>, and
          everyone has them in «New contract» with nothing to set up.
        </p>
        <HelpStep n={1}>
          <p>
            To change the wording, click <HelpKey>Edit</HelpKey> on the ready-made template&apos;s card, change the text and
            the questions and click <HelpKey>Save as my version</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Your version stands in the list in place of the ready-made template, marked <strong>Your text</strong>.
            There is no duplicate: in «New contract» a manager sees one template — yours. Nothing changes until you save.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Put away a template your company does not need: <HelpKey>More</HelpKey> →{" "}
            <HelpKey>Hide from the list</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The template moves to the <strong>Hidden templates</strong> block below and leaves «New contract».
            Contracts made from it earlier stay as they are. <HelpKey>Back to the list</HelpKey> puts it back.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Changed your mind about your version — <HelpKey>More</HelpKey> →{" "}
            <HelpKey>Bring back the ready-made text</HelpKey>. The CRM asks you to confirm right on the card.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Your version is deleted and the ready-made template stands in its place again. Contracts already made from
            your version do not change. Bringing the ready-made text back and deleting a template is for an administrator.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip" label="Important">
          The ready-made texts are samples, not legal advice. Read the contract before signing and show it to a
          lawyer when in doubt.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: create a new template">
        <HelpStep n={1}>
          <p>
            On the <HelpKey>Templates</HelpKey> tab click <HelpKey>New template</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A page of its own, «New template», opens: the name, contract type, usual term and description on top, the
            contract text as a sheet, the way the contract is printed, on the left, <strong>Questions and fields</strong>{" "}
            and the <strong>Try it as a manager</strong> mode on the right.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Write the text clause by clause: a clause title and its text. <HelpKey>+ Clause</HelpKey> adds an empty
            clause, <HelpKey>From the clause library</HelpKey> an approved clause from the library.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A clause is highlighted when you click it, and its buttons appear under it: <HelpKey>+ Field</HelpKey>,{" "}
            <strong>Show</strong>, the order arrows and the bin. The other clauses have no buttons — they read as the
            contract's text.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Where each contract will have its own words, put the cursor there and press <HelpKey>+ Field</HelpKey>{" "}
            under the clause. Pick a ready field — the contract, our company or the counterparty — or a question of this
            template.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The field goes into the text as a chip with a clear name. The CRM fills in the green chips itself; the
            manager is asked for the yellow ones when a contract is created.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Need a question of your own — in the same menu, <HelpKey>+ New question…</HelpKey>: write it the way the
            manager will read it, choose the type of answer and mark it if no contract can be made without the answer.
            The CRM names the field for the text in Latin letters by itself.
          </p>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Show a clause that is not always needed on a condition: <strong>Show</strong> — «only if «…» — yes» or
            «— no». Add a question with a «yes / no» answer first.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Where one place has two wordings — for «yes» and for «no», like the opening «we provide / they provide» or the
            term «renews by itself / not» — the page shows them as one clause. Above the text a <strong>yes / no</strong>{" "}
            switch opens the other wording; the contract gets the one the manager&apos;s answer picks.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            Check the questions on the right. The section <strong>Asked when a contract is created</strong> lists them
            and says where each stands in the text; point at a question and its place in the text lights up. The{" "}
            <strong>Check</strong> block shows a question that is not in the text and a gap nobody asks about — with
            buttons that fix it.
          </p>
          <p>
            Click <HelpKey>Try it as a manager</HelpKey> and answer the questions: the contract text fills in at once.
            If no contract can be made without some answer, the page says so in the words the manager will see.
          </p>
        </HelpStep>
        <HelpStep n={7}>
          <p>
            Click <HelpKey>Save template</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            «Template created». If something in the template would keep a contract from being made, the save does not go
            through and the CRM says in words which clause and what to fix.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            You do not write the parties&apos; details and signatures: the CRM adds them at the end of the contract
            itself — from «Our details» and the counterparty&apos;s card.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="A template from your own Word contract">
        <p>
          If your company already has its own contract in Word, there is no need to type it again. A blank form with
          «______» works, and so does a contract already signed with a client: the CRM turns the number, the dates, and both
          parties' names and directors into fields. On the <HelpKey>Templates</HelpKey> tab press{" "}
          <HelpKey>Upload from Word</HelpKey>, or on a new template's page drop the .docx, .doc or PDF file (up to 10 MB) into the frame
          above the text.
        </p>
        <HelpStep n={1}>
          <p>The CRM takes only the text: the contract's title, number and date, the opening with the parties, and the clauses with their numbers.</p>
          <HelpCallout kind="see" label="What you'll see">
            The text lands as a sheet, as in Word. The places found become chips: green ones the CRM fills in itself, yellow
            ones it asks the manager, dashed ones stay as in the document. Point at a chip and a hint says where its value
            comes from. On the right the <HelpKey>From Word</HelpKey> tab opens with three steps:{" "}
            <strong>Who you are</strong>, <strong>Check</strong>, <strong>Save</strong>. The step to do now has an orange
            frame, and every section has an <strong>i</strong> with a hint.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <strong>Who are you in this contract?</strong> If the text has your name, VÖEN or account from «Our details»,
            the CRM recognises your side by itself and says by what. If not, pick it yourself — for example «Supplier» or
            «Buyer». The CRM fills your side's fields from «Our details», the other side's from the counterparty's card.
          </p>
          <HelpCallout kind="tip" label="Details empty?">
            An administrator fills them in right there: <HelpKey>Fill in details</HelpKey> opens them at the side, and the
            uploaded contract stays on the page.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Check each place: the CRM finds the number, date, amount, term and both parties' names and directors by itself,
            and for the rest offers a question to the manager named by the words around it. You can pick another field,
            change the question or keep the document's text. Done — press <HelpKey>All correct</HelpKey>.
          </p>
          <HelpCallout kind="tip" label="A contract signed with a client">
            The CRM says so when the file is a contract with a particular client. It has made the names, directors,
            number and dates fields, but not the terms in the text: take out yourself what was agreed with this client
            only (a special price, a discount, a payment delay, deadlines), otherwise it goes into every new contract.
            The best template comes from a blank form a lawyer has read.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Save template</HelpKey>. Nothing is saved before that, and the CRM does not keep the file itself.</p>
          <HelpCallout kind="see" label="What you'll see">
            Above the template — what comes next: <HelpKey>New contract from it</HelpKey> opens the new-contract window
            with this template already chosen; next to it — where the client's details come from, how to make the price
            appendix, the invoice and the act in one click, and where your own details are.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip" label="What is not carried over">
          The parties&apos; details and signatures at the end (the CRM writes them itself), appendices after the contract — the CRM
          makes the price protocol for each contract with <HelpKey>Create documents</HelpKey> — pictures, headers and
          footers, comments and footnotes. <HelpKey>Put back in the text</HelpKey> returns any section. Tracked changes are
          accepted, tables become lines. From an old .doc and from a PDF the CRM takes only the text: «______», clause numbers
          and the parties are found, places marked with a colour are not; the page says so at the top. A scanned PDF (a
          picture with no text) cannot be read — a PDF saved from Word, or the Word file itself, is needed.
        </HelpCallout>
        <HelpCallout kind="tip" label="A contract in two languages, three parties, replacing a template's text">
          If the contract is typed in two columns (usually two languages), the CRM takes the left one and says so at the
          top: the right one or <HelpKey>Read both columns together</HelpKey> can be picked there. With more than two
          parties (a guarantor, say), the CRM fills two itself and asks the manager for the third one&apos;s name and
          representative in every contract. To replace the text of a template that exists with your own file, pick{" "}
          <HelpKey>More</HelpKey> → <HelpKey>Replace with my Word file</HelpKey> in the list: the previous text is kept
          and <HelpKey>Bring back the previous text</HelpKey> puts it back.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: change or delete a template of your own">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>Edit</HelpKey> on the template&apos;s card.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The same template page opens with its text, questions and fields. Templates made earlier open as they are —
            their fields become chips. In a copy of a ready-made template the opening names each side with one chip, and
            the page says so: save the template, and new contracts will read so too.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Make your changes and click <HelpKey>Save template</HelpKey>. While something is not saved, the mark
            «unsaved changes» stands by the button, and the page lets you leave only after asking.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A «Template updated» toast appears and the version in the list bumps by one (e.g.
            from v1 to v2).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To delete a template of your own, click <HelpKey>More</HelpKey> → <HelpKey>Delete the template</HelpKey>{" "}
            and confirm right on the card. Deleting is for an administrator; everybody else has{" "}
            <HelpKey>Hide from the list</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The card moves down to «Hidden» and leaves «New contract», and the tab count drops. Contracts made from the template
            earlier stay.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: manage the clause library">
        <HelpStep n={1}>
          <p>
            Switch to the <HelpKey>Clause Library</HelpKey> tab at the top.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A search box, the "All statuses" and "All risk levels" dropdown filters, the "All
            categories" filter (only when the library has categorized clauses), and then the{" "}
            <HelpKey>New Clause</HelpKey> and <HelpKey>Draft with AI</HelpKey> buttons.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Click <HelpKey>New Clause</HelpKey>. The dialog has a <strong>Clause title</strong> and{" "}
            <strong>Clause body</strong> (both required), plus <strong>Category</strong>,{" "}
            <strong>Risk level</strong>, <strong>Governing law</strong>, <strong>Status</strong>,{" "}
            <strong>Owner</strong> and <strong>Fallback of clause</strong> fields.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A hint above the body reads "Use {"{{variableName}}"} markers". Risk level
            (Standard/Fallback/High Risk) and Status (Draft/Approved/Retired) are dropdowns.{" "}
            <strong>Owner</strong> is chosen from your organization's users, and "Fallback of clause"
            from your existing library clauses.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Fill it in and click <HelpKey>Save</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            If the title or body is empty, you get "Clause title is required" / "Clause body is
            required" respectively. On success a "Clause created" toast shows and the new clause is
            added with its risk, status (a new clause is a <strong>Draft</strong>) and version
            badges.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To approve a clause, click the green check (✓) button on its row; on an already-approved
            clause that button becomes an archive icon that <HelpKey>Retires</HelpKey> it.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            On success a "Clause approved" or "Clause retired" toast appears and the status badge
            changes accordingly. If you lack permission, the server returns an error message and the
            status stays unchanged.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Click the pencil to edit a clause, or the red trash icon to delete it.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Edit opens the same, pre-filled form. Delete shows an "Are you sure you want to delete
            &quot;{"{name}"}&quot;? This cannot be undone." confirmation; after you confirm, a "Clause deleted"
            toast appears.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            Only an administrator can change a clause's status (approve / retire). If you don't
            have permission, the button still shows but the action fails and an error message appears
            on screen — this is expected behavior, not a bug.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: draft a clause with AI">
        <HelpStep n={1}>
          <p>
            On the <HelpKey>Clause Library</HelpKey> tab, click <HelpKey>Draft with AI</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            An "AI Clause-Drafting Co-Pilot" dialog opens. It has a large "Describe the clause" text
            area (with a <strong>0/2000</strong> counter at the bottom right) and an optional{" "}
            <strong>Category</strong> field.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Describe the clause you need in plain language (e.g. "A liability cap limiting our
            exposure to $1 million per incident"), then click <HelpKey>Generate clause</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            If the description is empty, a "Please describe the clause you want to draft" toast
            appears. While drafting, the button changes to "Drafting…" with a spinning icon.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Review the result: in the panel that opens you can edit the <strong>title</strong>,{" "}
            <strong>body</strong>, <strong>category</strong> and <strong>risk level</strong>. If
            needed, use <HelpKey>Regenerate</HelpKey> to draft again.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The generated draft appears in a collapsible panel. You can freely change its fields —
            they become the clause that gets saved.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            When you're happy, click <HelpKey>Save as draft clause</HelpKey> at the bottom.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Draft clause saved to the library" toast appears, the dialog closes, and the new
            clause lands in the list with a <strong>Draft</strong> status. You can edit and later
            approve it as usual.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Search and filters work together. On the <strong>Clause Library</strong> tab you can
          combine the status, risk and category filters to show, for example, only "Approved"
          clauses at "Standard" risk. The category filter only appears once the library has at least
          one categorized clause.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          All templates and clauses belong to your organization only — other organizations can't see or use
          them. Changing a clause's status (approve / retire) is open to an administrator only, which keeps
          control over who governs approved legal language. The <strong>Owner</strong> and "Fallback
          of clause" choices come only from your own organization's users and clauses.
        </p>
      </HelpCallout>
    </div>
  )
}
