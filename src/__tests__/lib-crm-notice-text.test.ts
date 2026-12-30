/**
 * Every notice of the CRM has words of its own in all three languages (src/lib/notifications/crm-notice-text.ts). Until
 * 2026-12-13 most of them were one string for everybody — Russian, English or Azerbaijani.
 *
 * Read by what a person would see, not by repeating the strings: the sample data is plain Latin, so a Cyrillic letter
 * in an Azerbaijani notice, or an Azerbaijani one in a Russian notice, is a text in the wrong language; two languages
 * that say the same are a text nobody translated; and what the notice is about must be in it whatever the language.
 * Who gets which language is checked on a real Postgres: crm-notices-language-postgres.
 */
import { describe, expect, it } from "vitest"
import { locales, type Locale } from "@/i18n/routing"
import * as notices from "@/lib/notifications/crm-notice-text"
import type { FinanceLetterText, FinanceLetterWords, NoticeText } from "@/lib/notifications/crm-notice-text"

const milestone = { ticket: "T-1", name: null, type: "first_response" }

const due = { number: "B-1", party: "Nur", amount: 900, currency: "AZN", dueDate: "2026-12-05" }

/** One of each — and what must be read in it in every language. A notice with several wordings stands here once per wording. */
const SAMPLES: Record<string, Array<[NoticeText, string[]]>> = {
  newLeadNotice: [[notices.newLeadNotice({ name: "Kamran", company: "Nur", source: "tiktok" }), ["Kamran", "Nur", "tiktok"]]],
  trialPlanAskedNotice: [[notices.trialPlanAskedNotice({ company: "Nur", plan: "Professional" }), ["Nur", "Professional"]]],
  trialNudgeNotice: [
    [notices.trialNudgeNotice({ company: "Nur", day: 3, leads: 9, deals: 4, daysLeft: 11, quietDays: null }), ["Nur", "9", "4", "11"]],
    [notices.trialNudgeNotice({ company: "Nur", day: 3, leads: 0, deals: 0, employees: 41, daysLeft: 11, quietDays: null }), ["Nur", "41", "11"]],
    [notices.trialNudgeNotice({ company: "Nur", day: 12, leads: 0, deals: 0, daysLeft: 2, quietDays: 8 }), ["Nur", "8", "2"]],
  ],
  trialFullNotice: [[notices.trialFullNotice({ count: 20 }), ["20"]]],
  leadAssignedNotice: [[notices.leadAssignedNotice({ name: "Kamran" }), ["Kamran"]], [notices.leadAssignedNotice({ name: "Kamran", about: "AC-12" }), ["Kamran: AC-12"]]],
  inboxLeadAssignedNotice: ["price", "size", "difference", "credit", "characteristics", "special_question"].map((category) => [notices.inboxLeadAssignedNotice({ name: "Kamran", summary: null, category }), ["Kamran: "]]),
  leadConvertedNotice: [[notices.leadConvertedNotice({ lead: "Kamran", deal: "D-5" }), ["Kamran", "D-5"]]],
  leadStatusNotice: ["new", "contacted", "qualified", "converted", "lost"].map((status) => [notices.leadStatusNotice({ name: "Kamran", status }), ["Kamran"]]),
  newDealNotice: [[notices.newDealNotice({ name: "D-5", value: 500, currency: "AZN" }), ["D-5", "500 AZN"]]],
  dealStageNotice: (["won", "lost", null] as const).map((outcome) => [notices.dealStageNotice({ name: "D-5", from: "A", to: "B", outcome }), ["D-5", "A → B"]]),
  cashbackDueNotice: [[notices.cashbackDueNotice({ deal: "D-5", contact: "Kamran", type: "percent", value: 5 }), ["D-5", "Kamran", "5"]], [notices.cashbackDueNotice({ deal: "D-5", contact: null, type: "fixed", value: 70 }), ["70"]]],
  newTicketNotice: [[notices.newTicketNotice({ number: "T-1", subject: "AC-12", critical: true }), ["T-1", "AC-12"]]],
  newComplaintNotice: [[notices.newComplaintNotice({ number: "T-1" }), ["T-1"]]],
  ticketCommentNotice: [[notices.ticketCommentNotice({ number: "T-1", subject: "AC-12" }), ["T-1", "AC-12"]]],
  milestoneAtRiskNotice: [[notices.milestoneAtRiskNotice({ ...milestone, due: "2026-12-14" }), ["T-1", "2026-12-14"]]],
  milestoneMissedNotice: ["problem_identified", "workaround_delivered", "resolution", "escalation"].map((type) => [notices.milestoneMissedNotice({ ...milestone, type, due: "2026-12-14" }), ["T-1"]]),
  premiumMilestoneMissedNotice: [[notices.premiumMilestoneMissedNotice({ ...milestone, company: "Nur" }), ["T-1", "Nur"]], [notices.premiumMilestoneMissedNotice({ ...milestone, name: "SLA-A", company: null }), ["SLA-A"]]],
  milestoneEscalationNotice: [[notices.milestoneEscalationNotice({ ...milestone, level: 3, company: "Nur" }), ["T-1", "3", "Nur"]]],
  newMessageNotice: [[notices.newMessageNotice({ channel: "instagram" }), ["Instagram"]]],
  newSmsNotice: [[notices.newSmsNotice({ from: "+994501112233" }), ["+994501112233"]]],
  newWebChatMessageNotice: [[notices.newWebChatMessageNotice({ visitor: "Kamran" }), ["Kamran"]], [notices.newWebChatMessageNotice({ visitor: null }), []]],
  newEmailNotice: (["reply", "support", "complaint"] as const).map((about) => [notices.newEmailNotice({ from: "a@nur.test", about }), ["a@nur.test"]]),
  newCommentNotice: [[notices.newCommentNotice({ channel: "instagram" }), ["Instagram"]]],
  newNoteNotice: [[notices.newNoteNotice({ author: "Kamran" }), ["Kamran"]], [notices.newNoteNotice({ author: null }), []]],
  botHandedOverNotice: [[notices.botHandedOverNotice({ platform: "whatsapp" }), ["whatsapp"]]],
  materialNotDeliveredNotice: [[notices.materialNotDeliveredNotice({ material: "Plan-3", channel: "whatsapp" }), ["Plan-3", "WhatsApp"]]],
  escalationKeywordNotice: [[notices.escalationKeywordNotice({ contact: "Kamran", keyword: "AC-12", platform: "whatsapp" }), ["Kamran", "AC-12"]]],
  conversationHandedToYouNotice: [[notices.conversationHandedToYouNotice({ rule: "R-1", channel: "whatsapp" }), ["R-1"]]],
  aiDraftReadyNotice: [[notices.aiDraftReadyNotice({ channel: "whatsapp" }), ["whatsapp"]]],
  customerUnansweredNotice: [
    [notices.customerUnansweredNotice({ minutes: 12, customer: "Kamran", channel: "whatsapp", owner: "Nur", again: false }), ["12", "Kamran", "WhatsApp", "Nur"]],
    [notices.customerUnansweredNotice({ minutes: 34, customer: "Kamran", channel: "instagram", owner: null, again: true }), ["34", "Kamran", "Instagram"]],
  ],
  customersUnansweredNotice: [[notices.customersUnansweredNotice({ count: 7, minutes: 10 }), ["7", "10"]]],
  customersWroteOffHoursNotice: [[notices.customersWroteOffHoursNotice({ count: 7 }), ["7"]]],
  silentCustomerTaskNotice: [
    [notices.silentCustomerTaskNotice({ customer: "Kamran", channel: "whatsapp", minutes: 180 }), ["Kamran", "WhatsApp", "3"]],
    [notices.silentCustomerTaskNotice({ customer: "Kamran", channel: "instagram", minutes: 4320 }), ["Kamran", "Instagram", "3"]],
  ],
  deliveryBreakdownNotice: [[notices.deliveryBreakdownNotice({ platform: "tiktok", failures: 3, contact: "Kamran", providerError: "40002" }), ["3", "Kamran", "40002"]]],
  searchSupplierTroubleNotice: (["refused", "failed", "changed", "silent", "figures"] as const).map((trouble) => [notices.searchSupplierTroubleNotice({ platform: "tiktok", trouble }), ["TikTok"]]),
  coverageBreakageNotice: [[notices.coverageBreakageNotice({ sources: 4, sample: "tiktok" }), ["4", "tiktok"]]],
  certificateAskedNotice: (["work", "pay"] as const).map((kind) => [notices.certificateAskedNotice({ name: "Kamran", kind }), ["Kamran"]]),
  fileAnswersNotice: [false, true].map((change) => [notices.fileAnswersNotice({ name: "Kamran", change }), ["Kamran"]]),
  // The vacancy is named; the candidate never is (src/lib/mtm/hiring-store.ts).
  hiringNotice: (["applied", "meeting", "call", "answer", "agreed"] as const).map((what) => [notices.hiringNotice(what, "Kassir"), ["Kassir"]]),
  personnelDeadlinesNotice: [
    [notices.personnelDeadlinesNotice([{ name: "Kamran", kind: "probation", dueOn: "2027-01-19" }]), ["Kamran", "19"]],
    [notices.personnelDeadlinesNotice([{ name: "Kamran", kind: "contract", dueOn: "2027-01-19" }, { name: "Nigar", kind: "document", dueOn: "2027-01-21" }, { name: "Rauf", kind: "probation", dueOn: "2027-01-22" }, { name: "Samir", kind: "contract", dueOn: "2027-01-23" }]), ["Kamran", "Nigar", "Rauf", "4", "+1"]],
  ],
  visitChangeNotice: (["assigned", "unassigned", "cancelled"] as const).map((change) => [notices.visitChangeNotice(change), []]),
  invoicePaidNotice: [[notices.invoicePaidNotice({ number: "INV-1" }), ["INV-1"]]],
  invoiceOverdueNotice: [[notices.invoiceOverdueNotice({ number: "INV-1" }), ["INV-1"]]],
  invoiceReminderAnsweredNotice: [[notices.invoiceReminderAnsweredNotice({ number: "INV-1", customer: "«Sahil Kafe» MMC" }), ["INV-1", "«Sahil Kafe» MMC"]]],
  invoiceWhatsappReadyNotice: [[notices.invoiceWhatsappReadyNotice(), ["WhatsApp"]]],
  recurringInvoiceNotice: [
    [notices.recurringInvoiceNotice({ template: "IT", numbers: ["INV-1"], sent: false }), ["IT", "INV-1"]],
    [notices.recurringInvoiceNotice({ template: "IT", numbers: ["INV-1", "INV-2"], sent: true }), ["IT", "INV-1", "INV-2"]],
    ...(["held", "smtp", "failed", "no_email"] as const).map((problem): [NoticeText, string[]] => [notices.recurringInvoiceNotice({ template: "IT", numbers: ["INV-2"], sent: false, problem }), ["IT", "INV-2"]]),
  ],
  quoteStatusNotice: (["sent", "accepted", "rejected"] as const).map((status) => [notices.quoteStatusNotice({ number: "Q-7", status }), ["Q-7"]]),
  overduePaymentsNotice: (["bills", "invoices"] as const).map((of) => [notices.overduePaymentsNotice({ of, rows: [{ ...due, amount: 830 }, { ...due, amount: 70 }] }), ["2", "900 AZN"]]),
  upcomingDeadlinesNotice: [[notices.upcomingDeadlinesNotice({ toPay: 2, awaiting: 3 }), ["2", "3"]]],
  payConsentNotice: (["asked", "given", "refused"] as const).map((state) => [notices.payConsentNotice({ party: "Nur", about: "AC-12", amount: 900, currency: "AZN", state, by: "Kamal", reason: state === "refused" ? "AC-13" : null }), ["Nur", "AC-12", "900 AZN", ...(state === "asked" ? [] : ["Kamal"]), ...(state === "refused" ? ["AC-13"] : [])]]),
  paymentOrderNotice: (["executed", "pending"] as const).map((state) => [notices.paymentOrderNotice({ number: "PO-1", counterparty: "Nur", amount: 900, currency: "AZN", state }), ["PO-1", "Nur", "900 AZN"]]),
  customerAnswerNotice: (["paid", "later", "question", "passed"] as const).map((said) => [notices.customerAnswerNotice({ said, number: "INV-1", customer: "Nur", amount: 900, currency: "AZN", day: said === "question" ? null : "2026-12-28" }), ["INV-1", "Nur", "900 AZN"]]),
  actAnswerNotice: ([[true, null], [false, 700]] as const).map(([agreed, theirs]) => [notices.actAnswerNotice({ customer: "Nur", agreed, closing: 900, theirs, currency: "AZN" }), ["Nur", "900 AZN", theirs ? "700 AZN" : ""]]),
  billPaymentNotice: [0, 70].map((remaining) => [notices.billPaymentNotice({ number: "B-1", paid: 900, remaining, currency: "AZN" }), ["B-1", "900 AZN", remaining ? "70 AZN" : ""]]),
  campaignSentNotice: (["email", "sms", "telegram"] as const).map((channel) => [notices.campaignSentNotice({ name: "C-1", channel, sent: 7, total: 9 }), ["C-1", "7", "9"]]),
  campaignPausedNotice: (["quality_dropped", "quality_red", "spam_limit", "policy_block", "account_locked", "template_paused", "template_disabled"] as const).map((reason) => [notices.campaignPausedNotice({ name: "C-1", reason }), ["C-1"]]),
  scheduledCampaignNotSentNotice: [
    ...["SEGMENT_MISSING", "SOURCE_MISSING", "MAIL_NOT_CONNECTED", "LETTER_EMPTY", "NO_RECIPIENTS"].map((code): [NoticeText, string[]] => [notices.scheduledCampaignNotSentNotice({ name: "C-1", refusal: { code, error: "An English sentence" } }), ["C-1"]]),
    [notices.scheduledCampaignNotSentNotice({ name: "C-1", refusal: { code: "UNFILLED_FIELDS", fields: ["promo"] } }), ["{{promo}}"]],
    [notices.scheduledCampaignNotSentNotice({ name: "C-1", refusal: { code: "CHANNEL_NOT_CONNECTED", channel: "telegram" } }), ["Telegram"]],
    [notices.scheduledCampaignNotSentNotice({ name: "C-1", refusal: { code: "AUDIENCE_TOO_LARGE", limit: 5000 } }), ["5000"]],
    [notices.scheduledCampaignNotSentNotice({ name: "C-1", refusal: {} }), ["C-1"]],
  ],
  scheduledCampaignInterruptedNotice: [[notices.scheduledCampaignInterruptedNotice({ name: "C-1" }), ["C-1"]]],
  surveyResponseNotice: [[notices.surveyResponseNotice({ name: "S-1" }), ["S-1"]]],
  surveyLowScoreNotice: [
    [notices.surveyLowScoreNotice({ name: "S-1", score: 3, client: "Aynur", comment: "gec oldu" }), ["S-1", "3", "Aynur", "gec oldu"]],
    [notices.surveyLowScoreNotice({ name: "S-1", score: 0, client: null, comment: null }), ["S-1", "0"]],
  ],
  loyaltyTierNotice: [[notices.loyaltyTierNotice({ tier: "Gold" }), ["Gold"]], [notices.loyaltyTierNotice({ tier: null }), []]],
  loyaltyRedeemedNotice: [[notices.loyaltyRedeemedNotice({ points: 120 }), ["120"]]],
  ticketAutoAcknowledgedNotice: [[notices.ticketAutoAcknowledgedNotice({ number: "T-1", subject: "AC-12", slaPercent: 60 }), ["T-1", "AC-12", "60"]]],
  dealNeedsFollowUpNotice: [[notices.dealNeedsFollowUpNotice({ name: "D-5", days: 12 }), ["D-5", "12"]]],
  paymentReminderStartedNotice: [[notices.paymentReminderStartedNotice({ number: "INV-1", company: "Nur", days: 3 }), ["INV-1", "Nur", "3"]]],
  advisorAlertNotice: [[notices.advisorAlertNotice({}), []]],
  unhappyCustomerNotice: [[notices.unhappyCustomerNotice({ number: "T-1", phrases: ["AC-12"] }), ["T-1", "AC-12"]]],
  viralMentionNotice: [[notices.viralMentionNotice({ author: "@nur", platform: "tiktok", reach: 12000, engagement: 300, negative: true }), ["@nur", "TikTok", "12000", "300"]], [notices.viralMentionNotice({ author: null, platform: "tiktok", reach: 1, engagement: 1, negative: false }), []]],
  creditLimitNotice: [[notices.creditLimitNotice({ name: "Nur", outstanding: 900, limit: 1000, currency: "AZN", percentUsed: 0.9 }), ["Nur", "900 AZN", "1000 AZN", "90"]]],
  hotLeadNotice: [[notices.hotLeadNotice({ name: "Kamran", score: 91 }), ["Kamran", "91"]], [notices.hotLeadNotice({ name: null, score: 91 }), ["91"]]],
  aiActionExecutedNotice: ["create_task", "create_alert", "create_note", "draft_followup", "suggest_budget_change", "send_template", "enroll_journey", "escalate_ticket", "support_escalation", "kb_close_ticket", "post_social_reply", "viral_alert", "credit_warning", "merge_contact", "advance_deal_stage", "triage_ticket", "priority_update", "assign_ticket_owner", "assign_task", "assign_owner", "reassign_lead", "send_meeting_recap", "send_renewal_proposal", "invoice_reminder", "contract_review", "campaign_review", "flag_route_issue", "kpi_plan_review"]
    .map((actionType) => [notices.aiActionExecutedNotice({ actionType }), []]),
  dailyBriefingNotice: [[notices.dailyBriefingNotice("AC-12"), ["AC-12"]]],
  negativeSpikeNotice: [[notices.negativeSpikeNotice({ count: 9, perHour: "0.5" }), ["9", "0.5"]]],
  automationNotice: [[notices.automationNotice({ about: "D-5" }), ["D-5"]], [notices.automationNotice({ about: null }), []]],
  promiseToCustomerNotice: [[notices.promiseToCustomerNotice({ task: "AC-12" }), ["AC-12"]]],
  promiseLateNotice: (["assignee", "manager"] as const).map((tell) => [notices.promiseLateNotice({ task: "AC-12", tell }), ["AC-12"]]),
  callbackUnansweredNotice: [[notices.callbackUnansweredNotice(), []]],
  callNeedsPersonNotice: [true, false].map((personal) => [notices.callNeedsPersonNotice({ personal, name: "Kamran" }), ["Kamran"]]),
  callsWeeklyReportNotice: [[notices.callsWeeklyReportNotice({ period: "14.12 – 20.12.2026", analysed: 86, attention: 5 }), ["14.12 – 20.12.2026", "86", "5"]]],
  moneyWeeklyNotice: [[notices.moneyWeeklyNotice("short"), []], [notices.moneyWeeklyNotice("low"), []], [notices.moneyWeeklyNotice("enough"), []]],
  envelopeShortNotice: [5, 0].map((days) => [notices.envelopeShortNotice({ name: "Nur", lack: 900, currency: "AZN", days }), ["Nur", "900 AZN", days ? "5" : ""]]),
  eQaimeFreshNotice: [[notices.eQaimeFreshNotice([{ party: "Nur", amount: 900 }]), ["Nur", "900 AZN"]], [notices.eQaimeFreshNotice(["Nur", "Baku", "Araz", "Kofe", "Nar"].map((party) => ({ party, amount: 10 }))), ["5", "Nur", "Araz", "2"]]],
  eQaimeSignInNotice: [[notices.eQaimeSignInNotice("10:15"), ["10:15"]], [notices.eQaimeSignInNotice(null), []]],
  expressFoundNotice: [[notices.expressFoundNotice({ organization: "Nur", month: "2026-11", count: 3 }), ["Nur", "2026", "3"]]],
  supplyOrderNotice: [[notices.supplyOrderNotice({ count: 1, names: ["Kofe"] }), ["1", "Kofe"]], [notices.supplyOrderNotice({ count: 5, names: ["Kofe", "Nar", "Fincan", "Limon", "Banan"] }), ["5", "Kofe", "Nar", "Fincan", "2"]]],
  reserveEndsNotice: [
    [notices.reserveEndsNotice({ customers: ["Nur"], last: "today" }), ["Nur"]],
    [notices.reserveEndsNotice({ customers: ["Nur", "Alfa", "Beta", "Delta", "Omega"], last: "tomorrow" }), ["Nur", "Alfa", "Beta", "2"]],
  ],
  reserveReleasedNotice: [[notices.reserveReleasedNotice({ who: "Kamran", customer: "Nur" }), ["Kamran", "Nur"]]],
  expressMissedNotice: [[notices.expressMissedNotice({ organization: "Nur", last: "2026-11-26" }), ["Nur", "26"]], [notices.expressMissedNotice({ organization: "Nur", last: null }), ["Nur"]]],
  socialWeeklyReportNotice: [[notices.socialWeeklyReportNotice({ period: "14.12 – 20.12.2026", total: 61, bad: 9 }), ["14.12 – 20.12.2026", "61", "9"]]],
  socialComplaintNotice: [
    [notices.socialComplaintNotice({ count: 1, brands: ["Brend"], places: ["TikTok"], author: "Kamran" }), ["Brend", "TikTok", "Kamran"]],
    [notices.socialComplaintNotice({ count: 4, brands: ["Brend"], places: ["YouTube", "web"], author: null }), ["4", "Brend", "YouTube"]],
  ],
  complaintOnCallNotice: [
    [notices.complaintOnCallNotice({ at: "21.12, 14:15", ai: true, operator: null }), ["21.12, 14:15"]],
    [notices.complaintOnCallNotice({ at: "21.12, 14:15", ai: false, operator: "Kamran" }), ["21.12, 14:15", "Kamran"]],
    [notices.complaintOnCallNotice({ at: "21.12, 14:15", ai: false, operator: null }), ["21.12, 14:15"]],
  ],
  checklistDisputeNotice: [[notices.checklistDisputeNotice({ operator: "Kamran" }), ["Kamran"]], [notices.checklistDisputeNotice({ operator: null }), []]],
  taskMentionNotice: [[notices.taskMentionNotice({ author: "Kamran", task: "TSK-7", words: "AC-12" }), ["Kamran", "TSK-7", "AC-12"]]],
  recurringTaskFailedNotice: [[notices.recurringTaskFailedNotice({ title: "AC-12" }), ["AC-12"]]],
  territoryCompanyNotice: [[notices.territoryCompanyNotice({ company: "Nur", territory: "R-1" }), ["Nur", "R-1"]]],
  moduleContractNotice: [[notices.moduleContractNotice({ source: "TN-0001", party: "P-1", contract: "C-1" }), ["TN-0001", "P-1", "C-1"]], [notices.moduleContractNotice({ source: "TN-0001", party: "P-1", contract: null }), ["TN-0001", "P-1"]]],
  contractRequestNotice: [[notices.contractRequestNotice({ name: "F-1" }), ["F-1"]]],
  orderReturnNotice: [[notices.orderReturnNotice({ rma: "RMA-1", order: "O-1" }), ["RMA-1", "O-1"]]],
  orderShippedNotice: [[notices.orderShippedNotice({ order: "O-1" }), ["O-1"]]],
  recordFiledNotice: (["claim", "patient", "outage", "subscriber", "publicCase"] as const).map((record) => [notices.recordFiledNotice(record), []]),
}

const order = { number: "PO-1", counterparty: "Nur", amount: 900, currency: "AZN", purpose: "AC-12" }

/** What the organization's finance chat and its finance letter say (finance/telegram-notify, cron/finance-deadline-job). */
const LETTERS: Record<string, Array<[FinanceLetterText, string[]]>> = {
  overduePaymentsLetter: [
    ...(["bills", "invoices"] as const).map((of): [FinanceLetterText, string[]] => [notices.overduePaymentsLetter({ of, rows: [due] }), ["B-1", "Nur", "900 AZN", "2026"]]),
    [notices.overduePaymentsLetter({ of: "bills", rows: Array.from({ length: 13 }, () => due) }), ["13", "3"]],
  ],
  upcomingDeadlinesLetter: [[notices.upcomingDeadlinesLetter({ toPay: [due], awaiting: [{ ...due, number: "INV-1", amount: 70 }], days: 7 }), ["B-1", "INV-1", "900 AZN", "70 AZN", "7"]]],
  payConsentLetter: (["asked", "given", "refused"] as const).map((state) => [notices.payConsentLetter({ number: "PO-1", party: "Nur", about: "AC-12", amount: 900, currency: "AZN", state, by: null, reason: null }), ["PO-1", "Nur", "900 AZN", "AC-12"]]),
  envelopeShortLetter: [[notices.envelopeShortLetter({ name: "Nur", lack: 900, currency: "AZN", days: 5 }), ["Nur", "900 AZN", "5"]]],
  paymentOrderLetter: (["executed", "pending"] as const).map((state) => [notices.paymentOrderLetter({ ...order, state }), ["PO-1", "Nur", "900 AZN", "AC-12"]]),
  customerAnswerLetter: (["paid", "later", "question", "passed"] as const).map((said) => [notices.customerAnswerLetter({ said, number: "INV-1", customer: "Nur", amount: 900, currency: "AZN", day: said === "question" ? null : "2026-12-28", text: said === "question" ? "AC-13" : null, file: said === "paid" ? "AC-14.pdf" : null }), ["INV-1", "Nur", "900 AZN", said === "question" ? "AC-13" : "", said === "paid" ? "AC-14.pdf" : ""]]),
  actAnswerLetter: ([[true, null], [false, 700]] as const).map(([agreed, theirs]) => [notices.actAnswerLetter({ customer: "Nur", agreed, closing: 900, theirs, currency: "AZN", by: "Kamal", file: agreed ? null : "AC-13" }), ["Nur", "900 AZN", "Kamal", theirs ? "700 AZN" : "", agreed ? "" : "AC-13"]]),
  billPaymentLetter: [0, 70].map((remaining) => [notices.billPaymentLetter({ number: "B-1", vendor: "Nur", paid: 900, remaining, currency: "AZN" }), ["B-1", "Nur", "900 AZN", remaining ? "70 AZN" : ""]]),
  contractsExpiredLetter: [[notices.contractsExpiredLetter({ count: 4 }), ["4"]]],
  financeChatConnectedLetter: [[notices.financeChatConnectedLetter(), []]],
}

const CYRILLIC = /\p{Script=Cyrillic}/u
const AZERBAIJANI = /[əğışçöüƏĞİŞÇÖÜ]/

describe("the CRM's notices in three languages", () => {
  it("a new notice is checked here too", () => {
    const written = Object.keys(notices).filter((name) => name.endsWith("Notice"))
    expect(Object.keys(SAMPLES).sort()).toEqual(written.sort())
    expect(Object.keys(LETTERS).sort()).toEqual(Object.keys(notices).filter((name) => name.endsWith("Letter")).sort())
  })

  it.each(Object.entries(LETTERS))("%s", (_name, wordings) => {
    for (const [text, about] of wordings) {
      const said = Object.fromEntries(locales.map((locale) => [locale, text(locale)])) as Record<Locale, FinanceLetterWords>
      const whole = (locale: Locale) => [
        said[locale].subject, said[locale].title, said[locale].open,
        ...said[locale].groups.flatMap((group) => [group.heading ?? "", ...group.lines.map((line) => `${line.text}${line.sum ?? ""}${line.note ?? ""}`)]),
      ].join("\n")
      for (const field of ["subject", "title", "open"] as const) expect(new Set(locales.map((locale) => said[locale][field])).size, JSON.stringify(said)).toBe(locales.length)
      expect(whole("az"), "Cyrillic in an Azerbaijani letter").not.toMatch(CYRILLIC)
      expect(whole("en"), "Cyrillic in an English letter").not.toMatch(CYRILLIC)
      expect(whole("ru"), "no Russian in a Russian letter").toMatch(CYRILLIC)
      expect(whole("ru") + whole("en"), "Azerbaijani in another language").not.toMatch(AZERBAIJANI)
      for (const locale of locales) {
        expect(whole(locale)).not.toMatch(/undefined|null|NaN/)
        for (const fact of about) expect(whole(locale)).toContain(fact)
      }
    }
  })

  it("a sum is written as the reader writes it, with cents only when there are any", () => {
    const paid = (locale: Locale, amount: number) => notices.billPaymentNotice({ number: "B-1", paid: amount, remaining: 0, currency: "AZN" })(locale).message
    expect([paid("az", 12500), paid("ru", 1234567.5), paid("en", 12500.05)]).toEqual([
      "B-1: 12 500 AZN. Tam ödənilib", "B-1: 1 234 567,50 AZN. Оплачен полностью", "B-1: 12,500.05 AZN. Fully paid",
    ])
  })

  it("what is owed in two currencies is two totals, and a row without a name has no dash", () => {
    const rows = [due, { ...due, number: "B-2", amount: 0.1, currency: "USD" }, { ...due, number: "B-3", party: "", amount: 0.2, currency: "USD" }]
    const { title, groups } = notices.overduePaymentsLetter({ of: "bills", rows })("ru")
    expect(title).toBe("Просроченные платежи: 3, на сумму 900 AZN, 0,30 USD")
    expect(groups[0].lines.map((line) => `${line.text}${line.sum}`)).toEqual(["B-1 — Nur: 900 AZN", "B-2 — Nur: 0,10 USD", "B-3: 0,20 USD"])
    expect(notices.overduePaymentsNotice({ of: "bills", rows })("en").message).toBe("3 bill(s) for 900 AZN, 0.30 USD")
    expect(notices.upcomingDeadlinesLetter({ toPay: rows, awaiting: [], days: 3 })("az").groups.map((group) => group.heading)).toEqual(["Ödənilməli: 3, 900 AZN, 0,30 USD"])
  })

  it.each(Object.entries(SAMPLES))("%s", (_name, wordings) => {
    for (const [text, about] of wordings) {
      const said = Object.fromEntries(locales.map((locale) => [locale, text(locale)])) as Record<Locale, { title: string; message: string }>
      const whole = (locale: Locale) => `${said[locale].title}\n${said[locale].message}`
      expect(new Set(locales.map((locale) => said[locale].title)).size, JSON.stringify(said)).toBe(locales.length)
      expect(whole("az"), "Cyrillic in an Azerbaijani notice").not.toMatch(CYRILLIC)
      expect(whole("en"), "Cyrillic in an English notice").not.toMatch(CYRILLIC)
      expect(whole("ru"), "no Russian in a Russian notice").toMatch(CYRILLIC)
      expect(whole("ru") + whole("en"), "Azerbaijani in another language").not.toMatch(AZERBAIJANI)
      for (const locale of locales) {
        expect(whole(locale)).not.toMatch(/undefined|null|NaN/)
        for (const fact of about) expect(whole(locale)).toContain(fact)
      }
    }
  })

  it("the advisor's and a rule's own words are kept as they were written", () => {
    expect(notices.advisorAlertNotice({ title: "A", message: "B" })("az")).toEqual({ title: "A", message: "B" })
    expect(notices.automationNotice({ title: "A", message: "B", about: "D-5" })("ru")).toEqual({ title: "A", message: "B" })
  })

  it("Russian days agree with their number", () => {
    const days = (count: number) => notices.paymentReminderStartedNotice({ number: "INV-1", company: "Nur", days: count })("ru").message
    expect([1, 3, 12, 21].map((count) => /просрочен на (\d+ \S+)/.exec(days(count))?.[1])).toEqual(["1 день", "3 дня", "12 дней", "21 день"])
  })

  it("the sample digest and the letters around a notice speak the same three languages", () => {
    for (const digest of ["daily_briefing", "anomaly_alert", "renewal"] as const) {
      const said = locales.map((locale) => notices.digestSample(digest, "Nur", locale))
      expect(new Set(said.map((one) => one.message)).size).toBe(locales.length)
      expect(new Set(said.map((one) => one.checks)).size).toBe(locales.length)
      expect(said.every((one) => one.title.endsWith("— Nur"))).toBe(true)
    }
    for (const words of [notices.DAILY_BRIEFING, notices.PROMISE_LETTER]) expect(Object.keys(words).sort()).toEqual([...locales].sort())
  })
})
