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
          The <strong>Templates</strong> tab has a search box and a <HelpKey>New Template</HelpKey>{" "}
          button on top, then the template list. Each row shows the name, the (optional) description,
          the contract type, a <strong>v{"{number}"}</strong> version badge, the clause count, and on
          the right an edit (pencil) and delete (trash) button.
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
          <HelpDef term="Field">A gap in the text. A green field is filled by the CRM — both parties' requisites from settings and the tax registry by VÖEN, the contract's number, date, amount and term from the wizard. A yellow field is the template's question: the wizard asks the manager (text, number, date or «yes / no»).</HelpDef>
          <HelpDef term="Version">Every save bumps the version (v1, v2, …). The list always shows the latest version.</HelpDef>
          <HelpDef term="Library clause">A single, governed legal paragraph — with a risk level, status, category, governing law, owner and a link to a primary clause.</HelpDef>
          <HelpDef term="Risk level">"Standard" (green), "Fallback" (yellow) or "High Risk" (red) — signals how standard the clause is.</HelpDef>
          <HelpDef term="Status">"Draft", "Approved" or "Retired" — shows whether the clause is fit for use.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Ready-made templates">
        <p>
          Below the list of your own templates is the section <strong>Ready-made templates</strong>: service, sale,
          supply, lease, works, an interest-free loan and a non-disclosure agreement. They are sample texts in
          Azerbaijani. Everyone has them in the new-contract wizard, with nothing to set up.
        </p>
        <p>
          To change the wording, click <HelpKey>Add to my templates</HelpKey>: a copy appears in the list above as
          an ordinary template, and you can edit it. The ready-made template stays as it was.
        </p>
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
            contract text as a sheet, the way the contract is printed, on the left, the template's fields and the «As
            the manager sees it» tab on the right.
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
            The field goes into the text as a chip with a clear name. The CRM fills the green chips, the wizard asks the
            manager for the yellow ones.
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
            switch opens the other wording; the contract gets the one the wizard's answer picks.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            Check the fields on the right. The <strong>Check</strong> block shows a question that is not in the text
            and a gap the wizard does not know about — with buttons that fix it. On the{" "}
            <HelpKey>As the manager sees it</HelpKey> tab type sample answers and read the contract they make.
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
            You do not write the parties' requisites: the wizard adds them at the end of the contract by itself.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="A template from your own Word contract">
        <p>
          If your company already has its own contract in Word, there is no need to type it again. On the{" "}
          <HelpKey>Templates</HelpKey> tab press <HelpKey>Upload from Word</HelpKey>, or on a new template's page drop
          the .docx file (up to 10 MB) into the frame above the text.
        </p>
        <HelpStep n={1}>
          <p>The CRM takes only the text: the contract's title, number and date, the opening with the parties, and the clauses with their numbers.</p>
          <HelpCallout kind="see" label="What you'll see">
            The text lands as a sheet, as in Word. Blank places — «______», a date in «« »», [ … ], highlighted words —
            become chips. On the right the <HelpKey>From Word</HelpKey> tab opens with every place found.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Answer <strong>Who are you in this contract?</strong> — for example «Supplier» or «Buyer». The CRM fills your
            side's fields from «Our requisites», the other side's from the counterparty's card.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Check each place: the CRM recognises the number, date, amount, term, the parties' names and directors by
            itself, and for the rest offers a wizard question named by the words around it. You can pick another field,
            change the question or keep the document's text.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Save template</HelpKey>. Nothing is saved before that, and the CRM does not keep the file itself.</p>
        </HelpStep>
        <HelpCallout kind="tip" label="What is not carried over">
          The requisites and signatures at the end (the wizard writes them itself — <HelpKey>Put back in the text</HelpKey> returns
          them), pictures, headers and footers, comments and footnotes. Tracked changes are accepted, tables become lines.
          A .docx is needed: open an old .doc in Word and save it as .docx.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: edit or delete a template">
        <HelpStep n={1}>
          <p>
            Click the pencil icon on a template row.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The same template page opens with its text, fields and questions. Templates made earlier open as they are —
            their fields become chips. In a copy of a ready-made template the opening names each side with one chip, and
            the page says so: save the template, and new contracts will read so too.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Make your changes and confirm with <HelpKey>Save</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Template updated" toast appears and the version badge in the list bumps by one (e.g.
            from v1 to v2).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To delete a template, click the red trash icon on the row.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A confirmation dialog appears reading "Are you sure you want to delete &quot;{"{name}"}&quot;? This
            cannot be undone." After you confirm, a "Template deleted" toast shows, the row leaves the
            list, and the tab count drops.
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
            Changing a clause's status (approve / retire) is admin-gated on the server. If you don't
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
          All templates and clauses are scoped to your organization — other organizations can't see or use
          them. Changing a clause's status (approve / retire) requires admin permission, which keeps
          control over who governs approved legal language. The <strong>Owner</strong> and "Fallback
          of clause" choices come only from your own organization's users and clauses.
        </p>
      </HelpCallout>
    </div>
  )
}
