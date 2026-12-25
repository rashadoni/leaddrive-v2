"use client"

/**
 * Social Monitoring — help article (English).
 * Video-script format. Covers the /social-monitoring page only: adding/connecting
 * handles, polling, working the mention feed (sentiment, status, reply), turning a
 * mention into a ticket/lead/task, and wiring FB/IG DMs into the inbox.
 * Page component: src/app/(dashboard)/social-monitoring/page.tsx
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function SocialMonitoringHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You're on the SMM, support, or sales team"
        goal="Collect your brand's mentions across social networks into one feed, score their sentiment, reply, and turn the ones that matter into a ticket, lead, or task"
      >
        Open the page from <HelpKey>Social Monitoring</HelpKey> in the left menu. Every handle, mention,
        and stat is scoped to your organization only. The feed is live — as you connect a handle, poll,
        or work a mention, the stat cards at the top and the feed update right away.
      </HelpScenario>

      <HelpSection title="Panel: start the day here">
        <p><HelpKey>Panel</HelpKey> first shows the unhappy post that waits for a decision, then what people think, where and on which days they write. Press any figure to open exactly those posts.</p>
        <p>The yellow strip says where nothing is searched automatically now. No posts from there does not mean nothing was written.</p>
      </HelpSection>

      <HelpSection title="Findings: going through what is written about your brand">
        <HelpStep n={1}>
          <p>Open <HelpKey>Findings</HelpKey> in the menu. Posts nobody has reviewed come first, the unhappy at the very top. Choose the brand, the place and the mood with the buttons above.</p>
          <HelpCallout kind="see" label="What you will see">Each post says who wrote it, where and when, and your brand's name is marked in the text. <HelpKey>Open the post</HelpKey> opens the original in a new window.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Decide</HelpKey> on a post: <HelpKey>Prepare a reply</HelpKey>, <HelpKey>Give to a colleague</HelpKey> or <HelpKey>Pass to support</HelpKey>. If nothing is needed, <HelpKey>Seen, nothing to do</HelpKey>. Legal, lead and “Not about us” are under <HelpKey>More</HelpKey>.</p>
          <HelpCallout kind="tip" label="Good to know">The CRM writes nothing under a post itself: AI prepares the text, you copy it and reply under the post, then press <HelpKey>I have replied</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>When many are unhappy, <HelpKey>Go one by one</HelpKey> shows them in turn. <HelpKey>All the others are seen</HelpKey> closes the rest at once and never touches the unhappy.</p>
        </HelpStep>
        <p>A post with a task, a ticket or a lead stays under <strong>In progress</strong> until the work is finished, then moves to <strong>Reviewed</strong> by itself.</p>
        <p>Under <HelpKey>Not sure</HelpKey> the search asks you whether a post is about your brand. <HelpKey>Your own posts</HelpKey> keeps apart what your own pages published. Posts are kept for 30 days.</p>
      </HelpSection>

      <HelpSection title="Brands: whom, by which words and where we look">
        <p>Open a brand in <HelpKey>Brands</HelpKey>. Add or remove spellings of the name, choose where to look and press <HelpKey>Save</HelpKey>: the next search uses the new words. New posts with words from <strong>Not about you</strong> are not shown.</p>
        <p><HelpKey>Stop</HelpKey> ends the whole search of the brand at once, what was found stays. <HelpKey>Start following</HelpKey> brings it back. Changing the words of a stopped brand does not switch it on.</p>
        <HelpCallout kind="tip" label="Good to know">Searching the comments under posts is paid. It does not run until you switch it on yourself.</HelpCallout>
      </HelpSection>

      <HelpSection title="Report: a period summed up, PDF and a weekly letter">
        <p>In <HelpKey>Report</HelpKey> choose the brand and the period: how many posts were found, how many are unhappy, where people wrote and what was decided. <HelpKey>Download PDF</HelpKey> gives this sheet as a file, <HelpKey>Download Excel</HelpKey> every post of the period.</p>
        <p>With <HelpKey>Send by e-mail every Monday</HelpKey> on, the people you choose get the report of the week that ended. No letter goes for a week without posts. To see the letter first, press <HelpKey>Send me last week</HelpKey>.</p>
      </HelpSection>

      <HelpSection title="What's on the page">
        <p>
          The header shows an orange radio icon, the title <HelpKey>Social Monitoring</HelpKey>, and the
          subtitle "Track brand mentions across social networks." Top-right holds several buttons:{" "}
          <HelpKey>AI</HelpKey> (jumps to AI automation settings), <HelpKey>Refresh all</HelpKey>{" "}
          (polls every handle at once), <HelpKey>Connect Twitter</HelpKey>, and{" "}
          <HelpKey>Monitor handle</HelpKey>. If you have a connected Facebook/Instagram handle, two more
          buttons appear: <HelpKey>Add to inbox</HelpKey> and <HelpKey>Import conversations</HelpKey>.
        </p>
        <p>
          Below the header, in order: a yellow <strong>reconnect</strong> banner (only if Facebook/Instagram
          DMs need attention), the onboarding checklist, a "Did you know?" tip card, an AI-automation link
          card, five stat cards, the analytics panel, and the <strong>Monitored handles</strong> block.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Handle">A platform profile or page you track — shown with its platform badge, name, and keywords.</HelpDef>
          <HelpDef term="Mention">A post/comment matching your brand or keyword — appears as a card in the feed with author, text, sentiment, reach, and engagement.</HelpDef>
          <HelpDef term="Sentiment">Whether a mention reads as positive, neutral, or negative — shown by a thumbs-up/down or dash icon.</HelpDef>
          <HelpDef term="Status">A mention's working state: New, Reviewed, Replied, Ignored, or converted (Ticket/Lead/Task).</HelpDef>
          <HelpDef term="Keywords">Comma-separated terms attached to a handle; when a comment or tagged post contains one, the mention is flagged with it.</HelpDef>
          <HelpDef term="Poll">The action that pulls new comments and mentions from a platform into the feed.</HelpDef>
          <HelpDef term="Reach / Engagement">How many people a mention reached (reach) and how many reactions/comments it drew (engagement).</HelpDef>
        </dl>
        <p>
          The five stat cards are: <strong>Total mentions</strong>, <strong>New</strong>,{" "}
          <strong>Positive</strong>, <strong>Negative</strong>, and <strong>Tickets created</strong>.
        </p>
      </HelpSection>

      <HelpSection title="Step by step: add a handle to monitor">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>Monitor handle</HelpKey> in the top-right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Monitor a handle" dialog opens. It starts with a <strong>Platform</strong> dropdown
            (X, Instagram, Facebook, Telegram, VK, YouTube, TikTok).
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Pick the platform. For public-search platforms like <strong>X</strong>,{" "}
            <strong>Telegram</strong>, and <strong>VK</strong>, type the @brand or page name into the{" "}
            <HelpKey>Handle / page *</HelpKey> field, optionally fill in{" "}
            <HelpKey>Extra keywords (comma-separated)</HelpKey>, then click <HelpKey>Add</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The <HelpKey>Add</HelpKey> button stays disabled until you type a handle. After you add it the
            dialog closes and the handle appears in the <strong>Monitored handles</strong> block below with
            its platform badge.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            If you pick <strong>Facebook</strong>, <strong>Instagram</strong>, <strong>TikTok</strong>, or{" "}
            <strong>YouTube</strong>, the handle field is replaced by a yellow note and a connect button
            (for example <HelpKey>Connect Facebook Page</HelpKey>) — because on these platforms you can only
            track your own accounts by signing in with OAuth.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            For these platforms the regular <HelpKey>Add</HelpKey> button is hidden; you only get the yellow
            note plus the connect button. Clicking it redirects you to that platform's sign-in flow.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: poll a handle and edit its keywords">
        <HelpStep n={1}>
          <p>
            In the <strong>Monitored handles</strong> block each handle is a small chip: a platform badge,
            the name, a keywords button, and a remove (✕) button. Connected handles like
            X/Facebook/Instagram also show a <HelpKey>Poll now</HelpKey> (↻) icon.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            With no handles, the block reads "No handles yet. Add one to start tracking."
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            To pull a single handle's latest mentions, click its ↻ <HelpKey>Poll now</HelpKey> icon. To
            poll every handle at once, use <HelpKey>Refresh all</HelpKey> in the header.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            While polling, the button's icon spins and the label switches to "Polling…". When it finishes,
            an alert reports how many mentions were ingested, then the feed and stat cards update.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To change a handle's keywords, click its keyword button (shows <HelpKey>+ keywords</HelpKey>{" "}
            when empty, or <HelpKey>+ N kw</HelpKey> when set).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            An "Edit keywords" dialog opens; enter comma-separated keywords and click <HelpKey>Save</HelpKey>.
            A note explains that when one of these appears in a comment or tagged post, the mention is tagged
            with the matched keyword and surfaces in analytics.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To stop monitoring a handle, click the ✕ at the end of its chip.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Remove this monitored handle?" confirmation appears. Once you confirm, the handle leaves the
            block.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: wire Facebook/Instagram DMs into the inbox">
        <HelpStep n={1}>
          <p>
            When you have a connected Facebook or Instagram handle, <HelpKey>Add to inbox</HelpKey> appears
            top-right — click it so your pages' direct messages land in the omni-channel inbox.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The icon pulses while it works. When done, an alert reports how many pages were connected. If some
            pages are missing permissions, you get a partial-connect warning instead.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            To bring in older threads, click <HelpKey>Import conversations</HelpKey> — this does a one-time
            import of your existing Messenger and Instagram Direct conversation history into the inbox.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The icon pulses during import, then an alert reports how many conversations and messages were
            imported.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            If pages are connected but Meta isn't delivering DMs, a yellow{" "}
            <strong>"Facebook/Instagram DMs aren't active"</strong> banner appears at the top — click{" "}
            <HelpKey>Reconnect</HelpKey> there.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The button takes you into the Facebook sign-in flow. On a successful reconnect the banner
            disappears (the status re-checks automatically when you refocus the tab).
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Keywords are the most useful filter: add product names and campaign hashtags to a handle — mentions
          containing one get tagged and surface under "Top matched keywords" in analytics. To automate reply
          drafts and viral-mention alerts with AI, use the <HelpKey>AI</HelpKey> button or the AI-automation
          card to jump to settings.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          For Facebook, Instagram, TikTok, and YouTube you can't type a handle manually — you can only track
          accounts you sign into and manage via OAuth. In development/testing mode only Meta App testers can
          connect; after full access, any user can connect their own Facebook. Removing a handle with ✕ takes
          it off monitoring.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Every handle, mention, and stat is scoped to your organization — you can't see another org's data.
          OAuth permissions for connecting a handle apply only to pages you admin, and DM delivery depends on
          the message permissions Meta grants.
        </p>
      </HelpCallout>
    </div>
  )
}
