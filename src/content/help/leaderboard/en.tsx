"use client"

/** KPI Arena — help article (English): what the page shows and what a percent is made of (2026-12-29). */
import { HelpCallout, HelpDef, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LeaderboardHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona={"You lead people, or want to see how you are doing yourself"} goal={"See who is close to the target, who has grown and who needs help, and open the work a percent is made of"}>{"The page only shows: nothing is filled in here. A manager sees every department, the others see their own. The figures refresh by themselves while the page is open."}</HelpScenario>

      <HelpSection title={"What is on the page"}>
        <dl className="rounded-md border p-3">
          <HelpDef term={"Departments"}>{"Sales, field agents, support, projects, tasks. The button already says who is ahead."}</HelpDef>
          <HelpDef term={"Week, month, quarter, year"}>{"The percent is counted for the chosen days, by your company's clock. The days left are written next to it."}</HelpDef>
          <HelpDef term={"The top of the page"}>{"Who is ahead, who has grown the most since the period before, and who needs help."}</HelpDef>
          <HelpDef term={"Race"}>{"Everybody moves to the chequered line, which is 100%. The dashed line is where the person stood in the period before."}</HelpDef>
          <HelpDef term={"Bubbles"}>{"The same people and percents: the bigger the bubble, the closer the target."}</HelpDef>
          <HelpDef term={"Live bubbles"}>{"The bubbles float and can be dragged with the mouse: the bigger and higher, the closer the target."}</HelpDef>
          <HelpDef term={"No place yet"}>{"People with nothing to measure yet, and the reason. It is not a zero."}</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title={"How to look at a person"}>
        <HelpStep n={1}>
          <p>{"Choose a department and a period."}</p>
          <HelpCallout kind="see" label={"What you will see"}>{"People take their places, the highest percent first."}</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>{"Press a person."}</p>
          <HelpCallout kind="see" label={"What you will see"}>{"Their card opens on the right: the percent, the place, the change since the period before."}</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>{"Read “Where does this percent come from?”."}</p>
          <HelpCallout kind="see" label={"What you will see"}>{"Every part has its own bar: how much is done of how much. What was not asked of the person does not change the percent."}</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>{"Scroll to the list of work."}</p>
          <HelpCallout kind="see" label={"What you will see"}>{"Overdue work stands first. Press a row to open the record itself."}</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title={"What the percent is made of"}>
        <dl className="rounded-md border p-3">
          <HelpDef term={"Sales"}>{"Deals won against the plan for the same days: a month takes a third of the quarter's plan. A deal counts on the day it was won. The plan is set in Sales targets."}</HelpDef>
          <HelpDef term={"Field agents"}>{"Visits of the route, tasks on time and photos accepted. An administrator sets the weights."}</HelpDef>
          <HelpDef term={"Support"}>{"Tickets solved in the promised time."}</HelpDef>
          <HelpDef term={"Projects and tasks"}>{"What was finished on time. Work that is overdue and still open lowers the percent."}</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">{"One task done on time is not first place yet: a place is given from three pieces of work. People with the same percent share a place."}</HelpCallout>
      <HelpCallout kind="warning">{"An administrator changes the weights and the limits of the statuses in Settings → KPI Arena Config."}</HelpCallout>
    </div>
  )
}
