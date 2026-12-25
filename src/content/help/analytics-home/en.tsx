"use client"

/** /reports — what the figures are and where they come from (lib/reports/home). */
import { HelpSection, HelpStep } from "@/components/help/help-content"

export default function AnalyticsHomeHelpEn() {
  return (
    <div className="space-y-6">
      <HelpSection title="How to read the page">
        <HelpStep n={1}><p>The sentence at the top names the main figure and what got worse the most. The four most important figures stand under it.</p></HelpStep>
        <HelpStep n={2}><p>Choose the period at the top right: week, month, quarter or year. It is compared with the same days of the period before: 1–25 December against 1–25 November.</p></HelpStep>
        <HelpStep n={3}><p>«What changed» lists what got worse first. Under a figure stands the customer or employee whose own figure changed the most. It is a fact from the records, not a guess at the reason.</p></HelpStep>
        <HelpStep n={4}><p>Press any figure: the records behind it open on the right. In the sales chart you can press a month with won deals.</p></HelpStep>
      </HelpSection>
      <HelpSection title="What to know about the figures">
        <HelpStep n={1}><p>Blocks appear only for connected sections that are open to you. Only records you see in your own lists are counted.</p></HelpStep>
        <HelpStep n={2}><p>Figures marked «as of today» (overdue debt, overdue tasks, unanswered quotes) show the state now and have no comparison.</p></HelpStep>
        <HelpStep n={3}><p>Currencies are never added together. When there are several, choose one at the top.</p></HelpStep>
        <HelpStep n={4}><p>«First reply, typical» means half of the conversations were answered faster. One long wait does not change it.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Your own question">
        <HelpStep n={1}><p>Write a question in the field below or press a ready one. Da Vinci turns the question into a report and the CRM itself counts the figure. What was counted is written above the answer.</p></HelpStep>
        <HelpStep n={2}><p>If you may save reports, you can receive the answer by e-mail every week. It is switched off in the «Report Builder».</p></HelpStep>
      </HelpSection>
    </div>
  )
}
