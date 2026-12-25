import { NextResponse } from "next/server"
import { withRls } from "@/lib/with-rls"
import { checkAiBudget, calculateAiCost } from "@/lib/ai/budget"
import { prisma } from "@/lib/prisma"
import { calculateChurnRisk } from "@/lib/ai/predictive"
import { PiiMasker } from "@/lib/ai/pii-masker"
import { anthropicFor } from "@/lib/ai/gateway"
import { loadSalesFigures } from "@/lib/reports/sales-figures"
import { SMALL_TASK_MODEL, answerText, smallTask } from "@/lib/ai/small-task"

/**
 * AI Revenue Forecast Narrative
 * GET → generates a text commentary on the forecast data
 */
export const GET = withRls(async (req, { orgId }) => {
  const budget = await checkAiBudget(orgId)
  if (!budget.allowed) {
    return NextResponse.json({ error: "Monthly AI budget exceeded" }, { status: 429 })
  }

  try {
    // Gather data
    const [sales, churnRisks] = await Promise.all([
      loadSalesFigures(orgId, new Date()),
      calculateChurnRisk(orgId),
    ])

    // The chart's own figures (lib/reports/sales-figures): the comment stands under it and must not tell another story.
    const context = {
      currentMonth: sales.currentMonth,
      byCurrency: sales.byCurrency.map(({ currency, open, months, unplacedOpen }) => ({
        currency,
        openDeals: open,
        openDealsWithoutAFutureClosingDate: unplacedOpen,
        months: months.map(({ month, won, expected }) => ({ month, won, expectedWeightedByProbability: expected })),
      })),
      topChurnRisks: churnRisks.slice(0, 3).map((c: any) => ({ company: c.companyName, score: c.riskScore })),
    }

    const language = { az: "Azerbaijani", ru: "Russian" }[new URL(req.url).searchParams.get("lang") ?? ""] ?? "English"
    const anthropic = await anthropicFor(orgId, "reports", { skipBudget: true })
    const piiMasker = new PiiMasker()
    const maskedContext = piiMasker.mask(JSON.stringify(context))
    const response = await anthropic.messages.create({
      ...smallTask(250),
      messages: [
        {
          role: "user",
          content: `You are a CRM revenue analyst. Write a concise 2-3 sentence forecast commentary based on this data. Focus on: expected revenue, key risks, and one actionable recommendation. Never add amounts of different currencies together. No headers, no bullet points — just plain text paragraphs. Keep it under 80 words. Write in ${language}.\n\nData:\n${maskedContext}`,
        },
      ],
    })

    const text = piiMasker.unmask(answerText(response.content))

    // Log
    const inputTokens = response.usage?.input_tokens || 0
    const outputTokens = response.usage?.output_tokens || 0
    await prisma.aiInteractionLog.create({
      data: {
        organizationId: orgId,
        userMessage: "forecast_narrative",
        aiResponse: text.slice(0, 1000),
        promptTokens: inputTokens,
        completionTokens: outputTokens,
        costUsd: calculateAiCost(SMALL_TASK_MODEL, inputTokens, outputTokens),
        model: SMALL_TASK_MODEL,
        agentType: "forecast_analyst",
        isCopilot: true,
      },
    })

    return NextResponse.json({ data: { narrative: text } })
  } catch (err: any) {
    console.error("AI forecast narrative error:", err)
    return NextResponse.json({ error: "Narrative generation failed" }, { status: 500 })
  }
})
