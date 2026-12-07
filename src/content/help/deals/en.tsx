"use client"

/**
 * Deals (Sales Pipeline) — help article (English).
 * Split out of the old shared "list-power" article — focused only on the
 * Deals page (Kanban / List / Analytics + Da Vinci AI).
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function DealsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="Sales manager"
        goal="Run deals from lead to close on one page"
      >
        The page opens on the <strong>Kanban</strong> view. Three tabs sit at
        the top — <HelpKey>Analytics</HelpKey>, <HelpKey>Kanban</HelpKey>,{" "}
        <HelpKey>List</HelpKey> — and the count of your deals shows under the
        title. All amounts are shown in ₼. You only see your own
        organization's deals.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <p>
          The top row switches the view; the right side drives the actions. If
          you have more than one pipeline, a <strong>pipeline selector</strong>{" "}
          appears on the right (the default one is marked with ★); in Kanban and
          List a <strong>sort</strong> menu and the orange <HelpKey>New
          Deal</HelpKey> button sit there too.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Analytics">Overview of deals with charts and metrics.</HelpDef>
          <HelpDef term="Kanban">Stage columns; drag deals to move them.</HelpDef>
          <HelpDef term="List">Table view — edit fields in place, bulk actions.</HelpDef>
          <HelpDef term="Probability">Likelihood the deal closes (%) — ≥70 green, ≥40 amber.</HelpDef>
          <HelpDef term="Weighted">Open deals summed after multiplying by their probability.</HelpDef>
        </dl>
        <p>
          Below the tabs is the <strong>Da Vinci</strong> AI button: it
          generates a language-based analysis across your whole pipeline
          (disabled when the pipeline is empty).
        </p>
      </HelpSection>

      <HelpSection title="Step by step: create a new deal">
        <HelpStep n={1}>
          <p>
            Click the orange <HelpKey>New Deal</HelpKey> button in the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The deal form opens — fields for name, value, stage, probability,
            expected close and the related company.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Fill in the fields and confirm with <HelpKey>Save</HelpKey>. The company is found by name:
            start typing and pick it in the list under the field; if there is none, use{" "}
            <HelpKey>Create company «…»</HelpKey> at the bottom of the list.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The form closes, the new deal appears immediately in the table /
            Kanban column, and the counter under the title goes up by one.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: change stage on the Kanban">
        <HelpStep n={1}>
          <p>
            Switch to the <HelpKey>Kanban</HelpKey> tab. Four cards sit at the
            top — <strong>Total Deals</strong>, <strong>Pipeline Value</strong>,{" "}
            <strong>Won</strong> and <strong>Lost</strong> — and below them a
            colored <strong>Pipeline / Weighted</strong> bar by stage (when the
            pipeline has value).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            One column per stage; cards show name, company, amount and
            probability, and stalled deals show a "{"{days}"}d stale" marker.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Grab a card and <strong>drag</strong> it to another column — the
            stage changes. For quick follow-up you can also add a{" "}
            <HelpKey>Task</HelpKey> to a deal from the task field on the card.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The card moves to the new column; the stat cards and the bar update.
            If the move isn't allowed, a red banner explains why and the card
            snaps back.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Click</strong> a card to open that deal's full page.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The deal detail page opens (info, engagement, offers, history, etc.).
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: search, filter and sort">
        <HelpStep n={1}>
          <p>
            In Kanban or List, type in the search box (<em>Search deals…</em>).
            It looks at name, company and notes.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Results filter live; a <strong>found / total</strong> counter shows
            next to the box (e.g. 8 / 42).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Click one of the <strong>stage pills</strong> under the search. The{" "}
            <HelpKey>All</HelpKey> filter resets it; each pill shows the deal
            count for that stage in parentheses.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The selected pill darkens and only that stage's deals remain.
            Clicking the same pill again clears the filter.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Pick one from the <strong>sort</strong> menu on the right: newest,
            oldest, amount ↓/↑, name A→Z, probability ↓ or expected close ↑.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The deals reorder instantly by the chosen rule.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: edit inline in the List">
        <p>
          The <HelpKey>List</HelpKey> view gives a table with Name, Company,
          Deal value, Status (stage), Win probability and Expected close
          columns. Most cells are editable in place.
        </p>
        <HelpStep n={1}>
          <p>
            Click a value, probability or date cell and type a new value; to
            rename, <strong>double-click</strong> the name (a single click on
            the name opens the deal page). To change the stage, click the
            colored dot in the Status cell and pick from the list.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The field enters edit mode; on save the value updates. An invalid
            value (empty or non-numeric) shows a red toast and the cell reverts
            to its previous value.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Tick the checkbox on the left to select row(s), or the header
            checkbox to select all.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A <strong>bulk-actions bar</strong> appears at the top: "Move to
            stage…", an assignee picker and <HelpKey>Delete</HelpKey>. The
            header checkbox is tri-state — empty / partial / all.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            From the bar pick a stage, reassign an owner, or delete. Bulk delete
            opens a confirmation dialog.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            When done, a toast reports how many deals changed, the selection
            clears, and the table refreshes.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To keep a filter set, use the <strong>saved-view</strong> bar above
            the table.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The current search, stage filter, sort and pipeline are bundled into
            one view; one click re-applies it.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: your own columns in the List">
        <HelpStep n={1}>
          <p>
            On the <HelpKey>List</HelpKey> tab press <HelpKey>Columns</HelpKey> on the right above the table. A panel opens: on the left, what the table shows now; on the right, what can be added — standard columns and your company’s custom fields.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Press <HelpKey>Add</HelpKey> next to a column, put it in place with the arrows, and take an unneeded one away with <HelpKey>Remove</HelpKey>. The deal name is always first. The table changes at once.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            A row “Columns changed” appears above the table. Press <HelpKey>Save to this view</HelpKey> or <HelpKey>Save as a new view</HelpKey> — otherwise the columns go back when the page reloads. A view marked as default opens by itself.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Custom fields are edited right in the table cell. A field with a lock is changed only by an administrator.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: the deal's code and name">
        <HelpStep n={1}>
          <p>
            An administrator opens <HelpKey>Deal code &amp; name</HelpKey> in the Sales menu. On the left is the code: <HelpKey>Assign</HelpKey>, a prefix (for example AZE) and how many digits the number has. On the right is the name: <HelpKey>Assemble it</HelpKey>, its parts in order — company, contact, owner, pipeline or any own field — and a separator.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Press <HelpKey>Save</HelpKey>. Deals that have no code yet get one in the order they were created, the oldest first. Their names do not change.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            In the new deal form the name is not typed: it is assembled from the chosen fields and shown at once. The <HelpKey>Note</HelpKey> field adds what goes at the end of the name.
          </p>
          <HelpCallout kind="see" label="What you will see">
            The code is in the deal's header with a <HelpKey>Copy</HelpKey> button. In the list it can be added as the «Code» column, and search finds a deal by part of its code — «2291», for example. The name is assembled again when the company, the contact, the owner, the pipeline, an own field of the rule or the note changes; the amount and the stage leave it as it is.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: a copy of a deal, days on a stage and field hints">
        <HelpStep n={1}>
          <p>
            On the stage track the current stage shows a number of days: “9 d” is how long the deal has been on it. Hover over it to see since when and how long it has been in work overall. A closed deal shows “in 77 d”: the time from creation to the win or loss.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            <HelpKey>Make a copy</HelpKey> in the deal's header is for a repeat sale to the same customer or a similar deal. The panel shows what goes over: company and contact, amount, currency, pipeline, products, own fields and tags. Press <HelpKey>Make the copy</HelpKey> and the new deal opens at once.
          </p>
          <HelpCallout kind="see" label="What you will see">
            The copy starts at the pipeline's first stage, its owner is the person who pressed, and it gets its own code. Invoices, quotes, contracts, the feed, tasks and files stay with the old deal. A field your role may not change is not copied.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            An administrator can write <HelpKey>Why this field</HelpKey> for an own field (Settings → Custom fields). It shows beside the field under ⓘ. If the field is “Worth filling in” and left empty, the form names it in the same words before saving: <HelpKey>Fill in</HelpKey> or <HelpKey>Save anyway</HelpKey>.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            If you changed something in the deal window and close it with the cross, Esc or “Cancel”, it asks <HelpKey>Close without saving?</HelpKey> and lists what changed. Nothing changed — it closes at once.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: stage steps, grouping and a filter by column">
        <HelpStep n={1}>
          <p>
            Under the stage track is the <HelpKey>On the stage «…»</HelpKey> block: what to do on this stage, so many done of so many. An administrator writes the steps in Settings → Pipelines. Tick an ordinary step yourself — for example «Call the decision maker». A step with a field ticks itself when the field is filled; beside it is a <HelpKey>Fill in</HelpKey> button. The deal can move on with steps left unticked.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            On the «List» tab choose <HelpKey>Group by</HelpKey>: stage, owner, company, close month, or an own field of the «list» or «yes/no» kind. A group shows how many deals and the sum in each currency apart; a click folds it.
          </p>
          <HelpCallout kind="see" label="What you will see">
            Groups count every deal, not the page that is loaded: the group «Leyla» holds all her deals, even 300 of them.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click a column's name to open its filter. A list offers its values with how many deals each; an amount and a date — «from / to»; text — «contains». For example: «Region: Baku, Ganja» or «Deal value: from 5,000». The filters in force stand in a row above the table; each comes off with its cross.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            The grouping and the filters are kept in a view, like the columns: <HelpKey>Save to this view</HelpKey>.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: Da Vinci AI analysis">
        <HelpStep n={1}>
          <p>
            Click the <HelpKey>Da Vinci analytics</HelpKey> button under the tabs
            (the pipeline must have at least one deal).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A card opens below with a spinner, then a text analysis across your
            pipeline appears. On a network error the card shows a red warning.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            When you've read it, close the card with the <HelpKey>×</HelpKey> in
            the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The analysis card collapses; your deals view stays as it was.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          <strong>Probability</strong> and <strong>expected close</strong> are
          the most impactful fields: the Kanban <em>Weighted</em> bar and the
          Forecast page both read them. Keep both honest on every deal so the
          forecast stays accurate.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Dragging to change a stage obeys the pipeline's transition rules — some
          moves can be blocked and a red banner explains why. When that happens
          the card snaps back to its previous column; don't force it, complete
          the requirements first.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          All deals are scoped to your organization — you only see, edit and
          delete your own tenant's deals. Deleting asks for confirmation first;
          bulk delete also confirms with the selected count.
        </p>
      </HelpCallout>
    </div>
  )
}
