/**
 * Help-article registry.
 *
 * Single source of truth for `slug → {locale → component, title}`.
 * When a new article ships, add an entry here and create the matching
 * `<slug>/{en,ru,az}.tsx` files.
 *
 * Convention: missing locales fall back to `en` (logged in dev). Don't
 * delete a locale entry once added — only update the component.
 */
import { ComponentType, lazy, LazyExoticComponent } from "react"
import type { Locale } from "@/i18n/routing"

/** Re-exported under a domain-specific alias so other help-system files
 * don't reach into i18n/routing directly. */
export type HelpLocale = Locale
export type HelpSlug =
  | "quotes"
  | "manufacturing-orders"
  | "manufacturing-my-work"
  | "manufacturing-specs"
  | "manufacturing-reports"
  | "signatures"
  | "requests"
  | "procurement-requests"
  | "procurement-orders"
  | "procurement-panel"
  | "procurement-tenders"
  | "procurement-info"
  | "procurement-budgets"
  | "procurement-suppliers"
  | "procurement-reports"
  | "procurement-settings"
  | "quote-detail"
  | "contracts"
  | "contracts-lifecycle"
  | "contracts-milestones"
  | "contracts-analytics"
  | "contracts-request"
  | "tasks"
  | "task-detail"
  | "leads"
  | "deals"
  | "contacts"
  | "companies"
  | "reports"
  | "analytics-home"
  | "report-builder"
  | "macros"
  | "campaign-orchestrator"
  | "energy-overview"
  | "health-overview"
  | "insurance-overview"
  | "media-overview"
  | "public-sector-overview"
  | "tickets"
  | "knowledge-base"
  | "skill-routing"
  | "sequences"
  | "crm-dashboard"
  | "help-center"
  | "ai-assistant"
  | "campaigns"
  | "segments"
  | "campaign-roi"
  | "attribution-models"
  | "email-templates"
  | "email-log"
  | "loyalty-dashboard"
  | "loyalty-tiers"
  | "loyalty-earn-rules"
  | "loyalty-promo-codes"
  | "loyalty-campaigns"
  | "loyalty-pos"
  | "cdp-insights"
  | "cdp-merge-queue"
  | "ai-scoring"
  | "surveys"
  | "social-monitoring"
  | "account-engagement"
  | "ai-actions"
  | "projects"
  | "products"
  | "events"
  | "web-chat"
  | "inbox"
  | "inbox-automation"
  | "complaints"
  | "agent-desktop"
  | "entitlements"
  | "agent-calendar"
  | "voip"
  | "voip-insights"
  | "inbox-legacy"
  | "chatbot-rules"
  | "inbox-materials"
  | "inbox-analytics"
  | "inbox-ai-agent"
  | "inbox-ai-training"
  | "ai-own-key"
  | "loyalty-builder"
  | "invoices"
  | "subscriptions"
  | "finance-overview"
  | "finance-bills"
  | "finance-forecast"
  | "product-profit"
  | "finance-bank"
  | "finance-e-qaime"
  | "finance-funds"
  | "finance-settings"
  | "profitability"
  | "pricing"
  | "forecast"
  | "forecast-snapshots"
  | "forecast-waterfall"
  | "forecast-velocity"
  | "ai-command-center"
  | "mtm-overview"
  | "mtm-activity"
  | "mtm-leaderboard"
  | "mtm-map"
  | "mtm-alerts"
  | "mtm-photos"
  | "mtm-routes"
  | "mtm-promotions"
  | "mtm-tasks"
  | "mtm-planograms"
  | "mtm-merchandising"
  | "mtm-visits"
  | "mtm-customers"
  | "mtm-agents"
  | "mtm-analytics"
  | "mtm-reports"
  | "mtm-settings"
  | "media-content"
  | "media-ad-campaigns"
  | "public-sector-cases"
  | "public-sector-grants"
  | "public-sector-licenses"
  | "notifications"
  | "settings-dashboard"
  | "workflow-templates"
  | "api-keys"
  | "energy-metering"
  | "energy-outages"
  | "energy-service-calls"
  | "health-providers"
  | "health-care-plans"
  | "health-encounters"
  | "insurance-policies"
  | "insurance-claims"
  | "insurance-beneficiaries"
  | "settings-overview"
  | "pipelines"
  | "settings-workflows"
  | "message-snippets"
  | "task-templates"
  | "users"
  | "field-permissions"
  | "roles"
  | "org-settings"
  | "security-settings"
  | "audit-log"
  | "portal-users"
  | "smtp"
  | "custom-fields"
  | "lead-rules"
  | "web-to-lead"
  | "intake-forms"
  | "forms"
  | "offers"
  | "billing"
  | "approval-rules"
  | "approval-delegates"
  | "sla-policies"
  | "channels"
  | "web-chat-settings"
  | "notification-settings"
  | "custom-domains"
  | "email-settings-templates"
  | "escalation"
  | "sales-forecast-settings"
  | "settings-leaderboard"
  | "boards"
  | "cobrowse"
  | "lead-scoring"
  | "leaderboard"
  | "marketplace"
  | "profile"
  | "invoice-create"
  | "invoices-recurring"
  | "invoices-reconcile"
  | "invoice-whatsapp"
  | "complaint-new"
  | "complaints-import"
  | "whatsapp-channel"
  | "board-view"
  | "board-settings"
  | "lead-detail"
  | "deal-detail"
  | "contact-detail"
  | "company-detail"
  | "contacts-list"
  | "campaign-detail"
  | "ticket-detail"
  | "contract-detail"
  | "invoice-detail"
  | "offer-detail"
  | "product-detail"
  | "project-detail"
  | "event-detail"
  | "survey-detail"
  | "kb-article-detail"
  | "loyalty-account-detail"
  | "energy-customer-detail"
  | "health-patient-detail"
  | "insurance-holder-detail"
  | "media-subscriber-detail"
  | "cobrowse-session-detail"
  | "complaint-detail"
  | "contract-editor"
  | "form-detail"
  | "invoice-edit"
  | "quotas"
  | "territories"
  | "integrations"
  | "settings-voip"
  | "ai-automation"
  | "contract-templates"

type LocaleMap = Partial<Record<HelpLocale, LazyExoticComponent<ComponentType>>>

interface ArticleEntry {
  /** Localised display title shown in the drawer header. */
  title: Record<HelpLocale, string>
  /** Localised one-line subtitle shown under the title. */
  subtitle: Record<HelpLocale, string>
  /** Lazy-loaded content component per locale. */
  content: LocaleMap
}

export const HELP_REGISTRY: Record<HelpSlug, ArticleEntry> = {
  "skill-routing": {
    title: { en: "Who takes which request", ru: "Кто берёт какое обращение", az: "Kim hansı müraciətə baxır" },
    subtitle: {
      en: "Assign agent skills and configure the queues that route tickets to them.",
      ru: "Назначайте навыки агентам и настраивайте очереди, которые направляют им тикеты.",
      az: "Agent bacarıqlarını təyin edin və biletləri onlara yönləndirən növbələri qurun.",
    },
    content: {
      en: lazy(() => import("./skill-routing/en")),
      ru: lazy(() => import("./skill-routing/ru")),
      az: lazy(() => import("./skill-routing/az")),
    },
  },
  inbox: {
    title: {
      en: "Inbox — Omni-Channel",
      ru: "Инбокс — омни-канал",
      az: "Gələnlər — omni-kanal",
    },
    subtitle: {
      en: "Every customer conversation — Email, Telegram, WhatsApp, SMS, social — in one place.",
      ru: "Все диалоги с клиентами — Email, Telegram, WhatsApp, SMS, соцсети — в одном месте.",
      az: "Bütün müştəri söhbətləri — E-poçt, Telegram, WhatsApp, SMS, sosial — bir yerdə.",
    },
    content: {
      en: lazy(() => import("./inbox/en")),
      ru: lazy(() => import("./inbox/ru")),
      az: lazy(() => import("./inbox/az")),
    },
  },
  "inbox-automation": {
    title: {
      en: "Inbox Automation",
      ru: "Автоматизация инбокса",
      az: "Inbox avtomatlaşdırması",
    },
    subtitle: {
      en: "Build safe routes for incoming messages: queues, scenarios, channel filters, replies, AI replies, and tests.",
      ru: "Собирайте безопасные маршруты для входящих сообщений: очереди, сценарии, каналы, ответы, AI-ответы и тесты.",
      az: "Gələn mesajlar üçün təhlükəsiz marşrutlar qurun: növbələr, ssenarilər, kanal filtrləri, cavablar, AI cavabları və testlər.",
    },
    content: {
      en: lazy(() => import("./inbox-automation/en")),
      ru: lazy(() => import("./inbox-automation/ru")),
      az: lazy(() => import("./inbox-automation/az")),
    },
  },
  "manufacturing-orders": {
    title: {
      en: "Production orders",
      ru: "Производственные заказы",
      az: "İstehsal sifarişləri",
    },
    subtitle: {
      en: "What the workshop makes, who does each stage now, what is missing and when it is due.",
      ru: "Что делает цех, кто на каком этапе, чего не хватает и к какому дню.",
      az: "Sex nə hazırlayır, hansı mərhələdə kim işləyir, nə çatmır və müddət nə vaxtdır.",
    },
    content: {
      en: lazy(() => import("./manufacturing-orders/en")),
      ru: lazy(() => import("./manufacturing-orders/ru")),
      az: lazy(() => import("./manufacturing-orders/az")),
    },
  },
  "manufacturing-my-work": {
    title: {
      en: "My work",
      ru: "Мои работы",
      az: "Mənim işlərim",
    },
    subtitle: {
      en: "The worker's phone: started, done, there is a problem.",
      ru: "Телефон рабочего: начал, готово, есть проблема.",
      az: "İşçinin telefonu: başladım, hazırdır, problem var.",
    },
    content: {
      en: lazy(() => import("./manufacturing-my-work/en")),
      ru: lazy(() => import("./manufacturing-my-work/ru")),
      az: lazy(() => import("./manufacturing-my-work/az")),
    },
  },
  "manufacturing-specs": {
    title: {
      en: "What products are made of",
      ru: "Состав изделий",
      az: "Məhsulun tərkibi",
    },
    subtitle: {
      en: "Materials and stages of one piece, its versions, the drawing and the cost.",
      ru: "Материалы и этапы одной штуки, версии, чертёж и себестоимость.",
      az: "Bir ədədin materialları və mərhələləri, versiyalar, çertyoj və maya dəyəri.",
    },
    content: {
      en: lazy(() => import("./manufacturing-specs/en")),
      ru: lazy(() => import("./manufacturing-specs/ru")),
      az: lazy(() => import("./manufacturing-specs/az")),
    },
  },
  "manufacturing-reports": {
    title: {
      en: "Production report",
      ru: "Отчёт по производству",
      az: "İstehsal hesabatı",
    },
    subtitle: {
      en: "On time or not, planned and actual time, planned profit.",
      ru: "Вовремя или нет, время по плану и по факту, плановая прибыль.",
      az: "Vaxtında olub-olmadığı, plan və fakt vaxt, planlanan mənfəət.",
    },
    content: {
      en: lazy(() => import("./manufacturing-reports/en")),
      ru: lazy(() => import("./manufacturing-reports/ru")),
      az: lazy(() => import("./manufacturing-reports/az")),
    },
  },
  "requests": {
    title: {
      en: "Requests",
      ru: "Заявки",
      az: "Sorğular",
    },
    subtitle: {
      en: "Leave, expenses, purchases: who asks, who decides, and what was decided.",
      ru: "Отпуск, расход, покупка: кто просит, кто решает и что решили.",
      az: "Məzuniyyət, xərc, satınalma: kim istəyir, kim qərar verir və nə qərar verilib.",
    },
    content: {
      en: lazy(() => import("./requests/en")),
      ru: lazy(() => import("./requests/ru")),
      az: lazy(() => import("./requests/az")),
    },
  },
  "signatures": {
    title: {
      en: "Signatures",
      ru: "Подписи",
      az: "İmzalar",
    },
    subtitle: {
      en: "Any PDF sent for signature: places on the page, a code to the phone, the signed file for everybody.",
      ru: "Любой PDF на подпись: места на странице, код в телефон, подписанный файл для всех.",
      az: "İstənilən PDF imzaya: səhifədə imza yerləri, telefona kod, hamıya imzalı fayl.",
    },
    content: {
      en: lazy(() => import("./signatures/en")),
      ru: lazy(() => import("./signatures/ru")),
      az: lazy(() => import("./signatures/az")),
    },
  },
  "procurement-requests": {
    title: {
      en: "Purchase requests",
      ru: "Заявки на закупку",
      az: "Satınalma sorğuları",
    },
    subtitle: {
      en: "Buying for a customer order: a request from the deal, supplier quotes side by side, the order from the best one.",
      ru: "Закупка под заказ клиента: заявка из сделки, предложения поставщиков рядом, заказ из лучшего.",
      az: "Müştəri sifarişi altında alış: sövdələşmədən sorğu, təchizatçı təklifləri yan-yana, ən yaxşısından sifariş.",
    },
    content: {
      en: lazy(() => import("./procurement-requests/en")),
      ru: lazy(() => import("./procurement-requests/ru")),
      az: lazy(() => import("./procurement-requests/az")),
    },
  },
  "procurement-orders": {
    title: {
      en: "Purchase orders",
      ru: "Заказы поставщикам",
      az: "Təchizatçı sifarişləri",
    },
    subtitle: {
      en: "Approval by amount, sending with the PDF, delivery dates, receipt in parts and the full history.",
      ru: "Согласование по сумме, отправка с PDF, сроки поставки, приёмка частями и полная история.",
      az: "Məbləğə görə təsdiq, PDF ilə göndərmə, çatdırılma müddətləri, hissə-hissə qəbul və tam tarixçə.",
    },
    content: {
      en: lazy(() => import("./procurement-orders/en")),
      ru: lazy(() => import("./procurement-orders/ru")),
      az: lazy(() => import("./procurement-orders/az")),
    },
  },
  "procurement-budgets": {
    title: { en: "Budgets", ru: "Бюджеты", az: "Büdcələr" },
    subtitle: {
      en: "How much a department may spend, what is promised and spent already, and what happens when an order asks for more.",
      ru: "Сколько отдел может потратить, что уже обещано и потрачено и что будет, если заказ просит больше.",
      az: "Şöbə nə qədər xərcləyə bilər, nə söz verilib və xərclənib, sifariş artıq istəyəndə nə olur.",
    },
    content: {
      en: lazy(() => import("./procurement-budgets/en")),
      ru: lazy(() => import("./procurement-budgets/ru")),
      az: lazy(() => import("./procurement-budgets/az")),
    },
  },
  "procurement-info": {
    title: { en: "Information requests", ru: "Запросы информации", az: "Məlumat sorğuları" },
    subtitle: {
      en: "Questions to suppliers before a purchase, answers side by side.",
      ru: "Вопросы поставщикам до закупки, ответы рядом.",
      az: "Almazdan əvvəl təchizatçılara suallar, cavablar yan-yana.",
    },
    content: {
      en: lazy(() => import("./procurement-info/en")),
      ru: lazy(() => import("./procurement-info/ru")),
      az: lazy(() => import("./procurement-info/az")),
    },
  },
  "procurement-tenders": {
    title: { en: "Tenders", ru: "Тендеры", az: "Tenderlər" },
    subtitle: {
      en: "Sealed prices, one rule for everybody, a decision with its reasons and a protocol.",
      ru: "Запечатанные цены, одно правило для всех, решение с причинами и протокол.",
      az: "Möhürlənmiş qiymətlər, hamı üçün bir qayda, səbəbi yazılmış qərar və protokol.",
    },
    content: {
      en: lazy(() => import("./procurement-tenders/en")),
      ru: lazy(() => import("./procurement-tenders/ru")),
      az: lazy(() => import("./procurement-tenders/az")),
    },
  },
  "procurement-panel": {
    title: { en: "Purchasing panel", ru: "Панель закупок", az: "Təchizat paneli" },
    subtitle: {
      en: "What waits for you, deliveries, spending and savings",
      ru: "Что ждёт вас, поставки, расходы и экономия",
      az: "Sizi gözləyən işlər, çatdırılmalar, xərc və qənaət",
    },
    content: {
      en: lazy(() => import("./procurement-panel/en")),
      ru: lazy(() => import("./procurement-panel/ru")),
      az: lazy(() => import("./procurement-panel/az")),
    },
  },
  "procurement-suppliers": {
    title: {
      en: "Suppliers",
      ru: "Поставщики",
      az: "Təchizatçılar",
    },
    subtitle: {
      en: "The companies you buy from — kept apart from clients, imported from Excel, linked to products.",
      ru: "Компании, у которых вы покупаете: отдельно от клиентов, импорт из Excel, связь с товарами.",
      az: "Alış etdiyiniz şirkətlər: müştərilərdən ayrı, Excel-dən idxal, məhsullarla əlaqə.",
    },
    content: {
      en: lazy(() => import("./procurement-suppliers/en")),
      ru: lazy(() => import("./procurement-suppliers/ru")),
      az: lazy(() => import("./procurement-suppliers/az")),
    },
  },
  "procurement-reports": {
    title: {
      en: "Purchasing reports",
      ru: "Отчёты по закупкам",
      az: "Təchizat hesabatları",
    },
    subtitle: {
      en: "Spend, on-time delivery, delays, margin by deal and approval time for a period — with Excel and PDF.",
      ru: "Расход, своевременность, опоздания, маржа по сделкам и время согласования за период — с Excel и PDF.",
      az: "Dövr üzrə xərc, vaxtında çatdırılma, gecikmələr, sövdələşmələr üzrə marja və təsdiq müddəti — Excel və PDF ilə.",
    },
    content: {
      en: lazy(() => import("./procurement-reports/en")),
      ru: lazy(() => import("./procurement-reports/ru")),
      az: lazy(() => import("./procurement-reports/az")),
    },
  },
  "procurement-settings": {
    title: {
      en: "Approval limits",
      ru: "Лимиты согласования",
      az: "Təsdiq limitləri",
    },
    subtitle: {
      en: "Who approves a purchase order and in what order, by its amount.",
      ru: "Кто и в каком порядке согласует заказ поставщику в зависимости от суммы.",
      az: "Təchizatçı sifarişini məbləğə görə kim və hansı ardıcıllıqla təsdiqləyir.",
    },
    content: {
      en: lazy(() => import("./procurement-settings/en")),
      ru: lazy(() => import("./procurement-settings/ru")),
      az: lazy(() => import("./procurement-settings/az")),
    },
  },
  quotes: {
    title: {
      en: "Quotes (CPQ)",
      ru: "Коммерческие предложения",
      az: "Kommersiya təklifləri (CPQ)",
    },
    subtitle: {
      en: "Configure, price, and quote — the offer document between deal and contract.",
      ru: "Документ между сделкой и договором: что продаёте, по какой цене, как долго цена действительна.",
      az: "Konfiqurasiya et, qiymət ver, təklif elə — satış və müqavilə arasındakı təklif sənədi.",
    },
    content: {
      en: lazy(() => import("./quotes/en")),
      ru: lazy(() => import("./quotes/ru")),
      az: lazy(() => import("./quotes/az")),
    },
  },
  "quote-detail": {
    title: { en: "Quote detail", ru: "Детали предложения", az: "Təklif detalı" },
    subtitle: {
      en: "Build one quote, send it to the customer by a link and follow the answer — line items, discount, PDF.",
      ru: "Соберите предложение, отправьте его клиенту ссылкой и следите за ответом — позиции, скидка, PDF.",
      az: "Təklifi qurun, müştəriyə keçidlə göndərin və cavabı izləyin — sətirlər, endirim, PDF.",
    },
    content: {
      en: lazy(() => import("./quote-detail/en")),
      ru: lazy(() => import("./quote-detail/ru")),
      az: lazy(() => import("./quote-detail/az")),
    },
  },
  contracts: {
    title: { en: "Contracts", ru: "Договоры", az: "Müqavilələr" },
    subtitle: {
      en: "The register of every agreement — create, filter, and open a contract.",
      ru: "Реестр всех договоров — создание, фильтры и открытие договора.",
      az: "Bütün müqavilələrin reyestri — yaradın, süzün və müqaviləni açın.",
    },
    content: {
      en: lazy(() => import("./contracts/en")),
      ru: lazy(() => import("./contracts/ru")),
      az: lazy(() => import("./contracts/az")),
    },
  },
  "contracts-lifecycle": {
    title: { en: "Renewals and delays", ru: "Продления и задержки", az: "Uzadılma və ləngimələr" },
    subtitle: {
      en: "The board for approvals and renewals — what's pending, at-risk, and due.",
      ru: "Доска согласований и продлений — что в ожидании, под риском и к продлению.",
      az: "Təsdiqlər və yenilənmələr lövhəsi — gözləyən, riskdə və vaxtı çatan.",
    },
    content: {
      en: lazy(() => import("./contracts-lifecycle/en")),
      ru: lazy(() => import("./contracts-lifecycle/ru")),
      az: lazy(() => import("./contracts-lifecycle/az")),
    },
  },
  "contracts-milestones": {
    title: { en: "Contract milestones", ru: "Вехи договоров", az: "Müqavilə mərhələləri" },
    subtitle: {
      en: "Track deliverables and payment milestones across contracts.",
      ru: "Отслеживайте поставки и платёжные вехи по договорам.",
      az: "Müqavilələr üzrə təhvil və ödəniş mərhələlərini izləyin.",
    },
    content: {
      en: lazy(() => import("./contracts-milestones/en")),
      ru: lazy(() => import("./contracts-milestones/ru")),
      az: lazy(() => import("./contracts-milestones/az")),
    },
  },
  "contracts-analytics": {
    title: { en: "Contract analytics", ru: "Аналитика договоров", az: "Müqavilə analitikası" },
    subtitle: {
      en: "Value, status mix, renewals and expirations across your contract book.",
      ru: "Стоимость, распределение статусов, продления и истечения по портфелю договоров.",
      az: "Müqavilə portfeli üzrə dəyər, status payı, yenilənmələr və bitmələr.",
    },
    content: {
      en: lazy(() => import("./contracts-analytics/en")),
      ru: lazy(() => import("./contracts-analytics/ru")),
      az: lazy(() => import("./contracts-analytics/az")),
    },
  },
  "contracts-request": {
    title: { en: "Contract request", ru: "Запрос договора", az: "Müqavilə sorğusu" },
    subtitle: {
      en: "Submit a request for a new contract to be drafted and approved.",
      ru: "Подайте запрос на создание и согласование нового договора.",
      az: "Yeni müqavilənin hazırlanması və təsdiqi üçün sorğu göndərin.",
    },
    content: {
      en: lazy(() => import("./contracts-request/en")),
      ru: lazy(() => import("./contracts-request/ru")),
      az: lazy(() => import("./contracts-request/az")),
    },
  },
  tasks: {
    title: {
      en: "Tasks (recurring + templates)",
      ru: "Задачи (повторы + шаблоны)",
      az: "Tapşırıqlar (təkrarlar + şablonlar)",
    },
    subtitle: {
      en: "Track work that needs doing — plus power features for repeat workflows.",
      ru: "Отслеживайте работу — плюс мощные фичи для повторяющихся процессов.",
      az: "Görüləcək işləri izləyin — plus təkrarlanan proseslər üçün güclü funksiyalar.",
    },
    content: {
      en: lazy(() => import("./tasks/en")),
      ru: lazy(() => import("./tasks/ru")),
      az: lazy(() => import("./tasks/az")),
    },
  },
  "task-detail": {
    title: { en: "Task detail", ru: "Карточка задачи", az: "Tapşırıq detalları" },
    subtitle: {
      en: "Work a single task: status pipeline, assignee, checklist, attachments, comments, edit/delete.",
      ru: "Работа с одной задачей: конвейер статусов, исполнитель, чеклист, вложения, комментарии, ред./удаление.",
      az: "Bir tapşırığı işləmək: status xətti, icraçı, çek-list, qoşmalar, şərhlər, redaktə/silmə.",
    },
    content: {
      en: lazy(() => import("./task-detail/en")),
      ru: lazy(() => import("./task-detail/ru")),
      az: lazy(() => import("./task-detail/az")),
    },
  },
  leads: {
    title: { en: "Leads", ru: "Лиды", az: "Lidlər" },
    subtitle: {
      en: "Work the leads list — saved views, filters, bulk actions, and Da Vinci insights.",
      ru: "Работайте со списком лидов — виды, фильтры, массовые действия и подсказки Da Vinci.",
      az: "Lid siyahısı ilə işləyin — görünüşlər, filtrlər, kütləvi əməliyyatlar və Da Vinci anlayışları.",
    },
    content: {
      en: lazy(() => import("./leads/en")),
      ru: lazy(() => import("./leads/ru")),
      az: lazy(() => import("./leads/az")),
    },
  },
  deals: {
    title: { en: "Deals", ru: "Сделки", az: "Sövdələşmələr" },
    subtitle: {
      en: "Work the deals pipeline — list/board views, filters, and bulk stage moves.",
      ru: "Работайте с воронкой сделок — список/доска, фильтры и массовая смена стадий.",
      az: "Sövdə huni ilə işləyin — siyahı/lövhə görünüşləri, filtrlər və kütləvi mərhələ dəyişikliyi.",
    },
    content: {
      en: lazy(() => import("./deals/en")),
      ru: lazy(() => import("./deals/ru")),
      az: lazy(() => import("./deals/az")),
    },
  },
  contacts: {
    title: { en: "Contacts", ru: "Контакты", az: "Kontaktlar" },
    subtitle: {
      en: "Manage the contacts list — saved views, filters, and bulk actions.",
      ru: "Управляйте списком контактов — виды, фильтры и массовые действия.",
      az: "Kontakt siyahısını idarə edin — görünüşlər, filtrlər və kütləvi əməliyyatlar.",
    },
    content: {
      en: lazy(() => import("./contacts/en")),
      ru: lazy(() => import("./contacts/ru")),
      az: lazy(() => import("./contacts/az")),
    },
  },
  companies: {
    title: { en: "Companies", ru: "Компании", az: "Şirkətlər" },
    subtitle: {
      en: "Manage the companies list — saved views, filters, and bulk actions.",
      ru: "Управляйте списком компаний — виды, фильтры и массовые действия.",
      az: "Şirkət siyahısını idarə edin — görünüşlər, filtrlər və kütləvi əməliyyatlar.",
    },
    content: {
      en: lazy(() => import("./companies/en")),
      ru: lazy(() => import("./companies/ru")),
      az: lazy(() => import("./companies/az")),
    },
  },
  reports: {
    title: {
      en: "Reports (pre-built + No-Code builder)",
      ru: "Отчёты (готовые + No-Code конструктор)",
      az: "Hesabatlar (hazır + No-Code konstruktor)",
    },
    subtitle: {
      en: "Read the numbers, or build your own slice with the report builder.",
      ru: "Читайте цифры или соберите свою выборку конструктором отчётов.",
      az: "Rəqəmləri oxuyun, ya da hesabat konstruktoru ilə öz kəsiyinizi qurun.",
    },
    content: {
      en: lazy(() => import("./reports/en")),
      ru: lazy(() => import("./reports/ru")),
      az: lazy(() => import("./reports/az")),
    },
  },
  "voip-insights": {
    title: { en: "Conversation Intelligence", ru: "Аналитика разговоров", az: "Söhbət analitikası" },
    subtitle: {
      en: "Which calls need attention and why — signals with their quotes, the customer's mood, how the call ended.",
      ru: "Какие звонки требуют внимания и почему — сигналы с цитатами, настроение клиента, чем закончился разговор.",
      az: "Hansı zənglər diqqət tələb edir və niyə — sitatlı siqnallar, müştərinin əhvalı, söhbətin necə bitdiyi.",
    },
    content: {
      en: lazy(() => import("./voip-insights/en")),
      ru: lazy(() => import("./voip-insights/ru")),
      az: lazy(() => import("./voip-insights/az")),
    },
  },
  "inbox-legacy": {
    title: { en: "Inbox (legacy)", ru: "Инбокс (старый)", az: "Gələnlər (köhnə)" },
    subtitle: {
      en: "The classic single-column inbox view of customer conversations.",
      ru: "Классический одноколоночный вид входящих диалогов.",
      az: "Müştəri söhbətlərinin klassik tək-sütunlu görünüşü.",
    },
    content: {
      en: lazy(() => import("./inbox-legacy/en")),
      ru: lazy(() => import("./inbox-legacy/ru")),
      az: lazy(() => import("./inbox-legacy/az")),
    },
  },
  "chatbot-rules": {
    title: { en: "Auto-replies", ru: "Автоответы", az: "Avtomatik cavablar" },
    subtitle: {
      en: "Rules by which the bot answers by itself and hands the conversation to the right person.",
      ru: "Правила, по которым бот отвечает сам и передаёт переписку нужному человеку.",
      az: "Botun özü cavab verdiyi və yazışmanı lazımi adama verdiyi qaydalar.",
    },
    content: {
      en: lazy(() => import("./chatbot-rules/en")),
      ru: lazy(() => import("./chatbot-rules/ru")),
      az: lazy(() => import("./chatbot-rules/az")),
    },
  },
  "inbox-materials": {
    title: { en: "Materials", ru: "Материалы", az: "Materiallar" },
    subtitle: {
      en: "Plans, catalogues, pictures and videos that are sent to customers.",
      ru: "Планы, каталоги, картинки и видео, которые уходят клиентам.",
      az: "Müştərilərə göndərilən planlar, kataloqlar, şəkillər və videolar.",
    },
    content: {
      en: lazy(() => import("./inbox-materials/en")),
      ru: lazy(() => import("./inbox-materials/ru")),
      az: lazy(() => import("./inbox-materials/az")),
    },
  },
  "inbox-analytics": {
    title: { en: "Inbox analytics", ru: "Аналитика переписки", az: "Gələnlər analitikası" },
    subtitle: {
      en: "Volume, response times, and channel mix across your inbox conversations.",
      ru: "Объём, время ответа и распределение по каналам по диалогам инбокса.",
      az: "Gələnlər söhbətləri üzrə həcm, cavab vaxtı və kanal payı.",
    },
    content: {
      en: lazy(() => import("./inbox-analytics/en")),
      ru: lazy(() => import("./inbox-analytics/ru")),
      az: lazy(() => import("./inbox-analytics/az")),
    },
  },
  "inbox-ai-agent": {
    title: { en: "AI agent", ru: "ИИ-агент", az: "AI agent" },
    subtitle: {
      en: "Who answers each channel, what the AI says and knows, how it learns — on one page.",
      ru: "Кто отвечает на каждом канале, что ИИ говорит и знает, как он учится — на одной странице.",
      az: "Hər kanalda kim cavab verir, AI nə deyir və nə bilir, necə öyrənir — bir səhifədə.",
    },
    content: {
      en: lazy(() => import("./inbox-ai-agent/en")),
      ru: lazy(() => import("./inbox-ai-agent/ru")),
      az: lazy(() => import("./inbox-ai-agent/az")),
    },
  },
  "ai-own-key": {
    title: { en: "Your own Gemini key", ru: "Свой ключ Gemini", az: "Öz Gemini açarı" },
    subtitle: {
      en: "For administrators: get a key from Google, turn billing on and enter it — step by step.",
      ru: "Для администраторов: получить ключ у Google, включить оплату и ввести его — по шагам.",
      az: "Administratorlar üçün: Google-dan açar almaq, ödənişi qoşmaq və onu daxil etmək — addım-addım.",
    },
    content: {
      en: lazy(() => import("./ai-own-key/en")),
      ru: lazy(() => import("./ai-own-key/ru")),
      az: lazy(() => import("./ai-own-key/az")),
    },
  },
  "inbox-ai-training": {
    title: { en: "AI training", ru: "Обучение ИИ", az: "AI-ın öyrədilməsi" },
    subtitle: {
      en: "The AI learns from how your team answers; readiness, character, knowledge and handing the channel over.",
      ru: "ИИ учится на ответах сотрудников: готовность, характер, знания и передача канала ИИ.",
      az: "AI əməkdaşların cavablarından öyrənir: hazırlıq, xarakter, biliklər və kanalın AI-a ötürülməsi.",
    },
    content: {
      en: lazy(() => import("./inbox-ai-training/en")),
      ru: lazy(() => import("./inbox-ai-training/ru")),
      az: lazy(() => import("./inbox-ai-training/az")),
    },
  },
  "loyalty-builder": {
    title: { en: "Loyalty Builder", ru: "Конструктор лояльности", az: "Loyallıq konstruktoru" },
    subtitle: {
      en: "Assemble your loyalty program end to end — tiers, earn rules, and rewards in one flow.",
      ru: "Соберите программу лояльности от и до — уровни, правила начисления и награды в одном потоке.",
      az: "Loyallıq proqramını başdan-sona qurun — səviyyələr, qazanma qaydaları və mükafatlar bir axında.",
    },
    content: {
      en: lazy(() => import("./loyalty-builder/en")),
      ru: lazy(() => import("./loyalty-builder/ru")),
      az: lazy(() => import("./loyalty-builder/az")),
    },
  },
  macros: {
    title: { en: "One-click actions", ru: "Действия одной кнопкой", az: "Bir düyməlik əməliyyatlar" },
    subtitle: {
      en: "Save a sequence of ticket actions, fire it in one click.",
      ru: "Сохраните цепочку действий над тикетом, запускайте одним кликом.",
      az: "Ticket əməliyyatları ardıcıllığını saxlayın, bir kliklə işə salın.",
    },
    content: {
      en: lazy(() => import("./macros/en")),
      ru: lazy(() => import("./macros/ru")),
      az: lazy(() => import("./macros/az")),
    },
  },
  "campaign-orchestrator": {
    title: {
      en: "Journeys (campaign orchestrator)",
      ru: "Журнеи (конструктор кампаний)",
      az: "Journey-lər (kampaniya orkestratoru)",
    },
    subtitle: {
      en: "Multi-step automations with goals, branches, and A/B splits.",
      ru: "Многошаговые автоматизации с целями, ветками и A/B-сплитами.",
      az: "Hədəfləri, qollanmaları və A/B bölmələri olan çoxaddımlı avtomatlaşdırmalar.",
    },
    content: {
      en: lazy(() => import("./campaign-orchestrator/en")),
      ru: lazy(() => import("./campaign-orchestrator/ru")),
      az: lazy(() => import("./campaign-orchestrator/az")),
    },
  },
  "energy-overview": {
    title: { en: "Energy & Utilities — landing", ru: "Энергетика и ЖКХ — стартовая", az: "Enerji və Kommunal — giriş" },
    subtitle: {
      en: "The vertical's landing: utility-customers list, stat cards, search + status filter, drill-down.",
      ru: "Стартовая страница вертикали: список клиентов ЖКХ, карточки, поиск + фильтр статуса, переход в карточку.",
      az: "Vertikalın giriş səhifəsi: kommunal müştərilər siyahısı, statistika kartları, axtarış + status filtri, detala keçid.",
    },
    content: {
      en: lazy(() => import("./energy-overview/en")),
      ru: lazy(() => import("./energy-overview/ru")),
      az: lazy(() => import("./energy-overview/az")),
    },
  },
  "health-overview": {
    title: { en: "Health Cloud — overview", ru: "Облако здравоохранения — стартовая", az: "Sağlamlıq Buludu — giriş" },
    subtitle: {
      en: "The Health Cloud landing: four stat cards, patient search/status filter, row-click into records.",
      ru: "Стартовая страница: четыре метрики, поиск пациентов/фильтр статуса, переход в карточку по строке.",
      az: "Health Cloud giriş: dörd statistika kartı, xəstə axtarışı/status filtri, sətirə klik ilə karta keçid.",
    },
    content: {
      en: lazy(() => import("./health-overview/en")),
      ru: lazy(() => import("./health-overview/ru")),
      az: lazy(() => import("./health-overview/az")),
    },
  },
  "insurance-overview": {
    title: { en: "Insurance Cloud — landing", ru: "Страховое облако — стартовая", az: "Sığorta Buludu — giriş" },
    subtitle: {
      en: "Policy holders list, four stat cards, search/status filter, table, drill-down into holder detail.",
      ru: "Список страхователей, четыре метрики, поиск/фильтр статуса, таблица, переход в карточку.",
      az: "Sığortalılar siyahısı, dörd statistika kartı, axtarış/status filtri, cədvəl, detala keçid.",
    },
    content: {
      en: lazy(() => import("./insurance-overview/en")),
      ru: lazy(() => import("./insurance-overview/ru")),
      az: lazy(() => import("./insurance-overview/az")),
    },
  },
  "media-overview": {
    title: { en: "Media Cloud — overview", ru: "Медиа Облако — обзор", az: "Media Buludu — ümumi baxış" },
    subtitle: {
      en: "Subscriber list, stat cards, search/status filter, and opening a subscriber's detail.",
      ru: "Список подписчиков, карточки статистики, поиск/фильтр статуса и переход в карточку подписчика.",
      az: "Abunəçilər siyahısı, statistika kartları, axtarış/status filtri və abunəçi detalına keçid.",
    },
    content: {
      en: lazy(() => import("./media-overview/en")),
      ru: lazy(() => import("./media-overview/ru")),
      az: lazy(() => import("./media-overview/az")),
    },
  },
  "public-sector-overview": {
    title: { en: "Public Sector — overview", ru: "Госсектор — обзор", az: "Dövlət sektoru — icmal" },
    subtitle: {
      en: "The Public Sector vertical's landing: citizen registry, stat cards, search, status filter.",
      ru: "Стартовая страница вертикали «Госсектор»: реестр граждан, карточки статистики, поиск, фильтр статуса.",
      az: "Dövlət sektoru vertikalının giriş səhifəsi: vətəndaş reyestri, statistika kartları, axtarış, status filtri.",
    },
    content: {
      en: lazy(() => import("./public-sector-overview/en")),
      ru: lazy(() => import("./public-sector-overview/ru")),
      az: lazy(() => import("./public-sector-overview/az")),
    },
  },
  tickets: {
    title: { en: "Tickets", ru: "Тикеты", az: "Dəstək Mərkəzi" },
    subtitle: {
      en: "Support ticket management with SLA tracking.",
      ru: "Управление тикетами поддержки с отслеживанием SLA.",
      az: "SLA izləmə ilə dəstək biletlərini idarə et.",
    },
    content: {
      en: lazy(() => import("./tickets/en")),
      ru: lazy(() => import("./tickets/ru")),
      az: lazy(() => import("./tickets/az")),
    },
  },
  "knowledge-base": {
    title: { en: "Knowledge Base", ru: "База знаний", az: "Bilik bazası" },
    subtitle: {
      en: "Create, categorize, publish, and search articles for customers and your team.",
      ru: "Создавайте, распределяйте по категориям, публикуйте и ищите статьи для клиентов и команды.",
      az: "Müştərilər və komanda üçün məqalələr yaradın, kateqoriyalara bölün, nəşr edin və axtarın.",
    },
    content: {
      en: lazy(() => import("./knowledge-base/en")),
      ru: lazy(() => import("./knowledge-base/ru")),
      az: lazy(() => import("./knowledge-base/az")),
    },
  },
  segments: {
    title: { en: "Segments", ru: "Сегменты", az: "Seqmentlər" },
    subtitle: {
      en: "Split contacts into named groups by criteria — for targeted campaigns and analytics.",
      ru: "Разбейте контакты на именованные группы по критериям — для целевых рассылок и аналитики.",
      az: "Kontaktları meyarlara görə adlı qruplara bölün — hədəfli kampaniyalar və analitika üçün.",
    },
    content: {
      en: lazy(() => import("./segments/en")),
      ru: lazy(() => import("./segments/ru")),
      az: lazy(() => import("./segments/az")),
    },
  },
  "campaign-roi": {
    title: { en: "Campaign ROI", ru: "ROI кампаний", az: "Kampaniya ROI" },
    subtitle: {
      en: "Read each email/SMS campaign's revenue and return on investment — cards, attribution, funnel, linked deals.",
      ru: "Читайте выручку и ROI каждой email/SMS-кампании — карточки, атрибуция, воронка, привязанные сделки.",
      az: "Hər email/SMS kampaniyasının gəlirini və ROI-nu oxuyun — kartlar, atribusiya, huni, əlaqəli sövdələr.",
    },
    content: {
      en: lazy(() => import("./campaign-roi/en")),
      ru: lazy(() => import("./campaign-roi/ru")),
      az: lazy(() => import("./campaign-roi/az")),
    },
  },
  "attribution-models": {
    title: { en: "Attribution models", ru: "Модели атрибуции", az: "Atribusiya modelləri" },
    subtitle: {
      en: "How a won deal's revenue is split across the campaigns that contributed.",
      ru: "Как выручка выигранной сделки распределяется между кампаниями, которые в неё вложились.",
      az: "Qazanılan sövdənin gəlirinin töhfə verən kampaniyalar arasında necə bölünməsi.",
    },
    content: {
      en: lazy(() => import("./attribution-models/en")),
      ru: lazy(() => import("./attribution-models/ru")),
      az: lazy(() => import("./attribution-models/az")),
    },
  },
  "email-templates": {
    title: { en: "Email templates", ru: "Email-шаблоны", az: "Email şablonları" },
    subtitle: {
      en: "Create and manage reusable email templates personalized with variables.",
      ru: "Создавайте и ведите многоразовые email-шаблоны с переменными.",
      az: "Dəyişənlərlə fərdiləşən təkrar istifadəli email şablonları yaradın və idarə edin.",
    },
    content: {
      en: lazy(() => import("./email-templates/en")),
      ru: lazy(() => import("./email-templates/ru")),
      az: lazy(() => import("./email-templates/az")),
    },
  },
  "email-log": {
    title: { en: "Email log", ru: "Журнал email", az: "Email Jurnalı" },
    subtitle: {
      en: "History and delivery status of all sent and received emails.",
      ru: "История и статус доставки всех отправленных и полученных писем.",
      az: "Bütün göndərilmiş və alınmış emaillərin tarixi və çatdırılma statusu.",
    },
    content: {
      en: lazy(() => import("./email-log/en")),
      ru: lazy(() => import("./email-log/ru")),
      az: lazy(() => import("./email-log/az")),
    },
  },
  "loyalty-dashboard": {
    title: { en: "Loyalty dashboard", ru: "Панель лояльности", az: "Loyallıq paneli" },
    subtitle: {
      en: "How the program is going: who came and came back, sales on cards, what to do now and the till's operations.",
      ru: "Как идёт программа: кто пришёл и вернулся, продажи по картам, что сделать сейчас и операции кассы.",
      az: "Proqram necə gedir: kim gəldi və qayıtdı, kartla satışlar, indi nə etmək lazımdır və kassa əməliyyatları.",
    },
    content: {
      en: lazy(() => import("./loyalty-dashboard/en")),
      ru: lazy(() => import("./loyalty-dashboard/ru")),
      az: lazy(() => import("./loyalty-dashboard/az")),
    },
  },
  "loyalty-pos": {
    title: { en: "Loyalty till", ru: "Касса лояльности", az: "Loyallıq kassası" },
    subtitle: {
      en: "Find the customer, type the amount — a promo code and points if needed; the program works out the rest.",
      ru: "Найдите клиента, введите сумму — при желании промокод и баллы; остальное посчитает программа.",
      az: "Müştərini tapın, məbləği yazın — istəsəniz promokod və xal; qalanını proqram hesablayacaq.",
    },
    content: {
      en: lazy(() => import("./loyalty-pos/en")),
      ru: lazy(() => import("./loyalty-pos/ru")),
      az: lazy(() => import("./loyalty-pos/az")),
    },
  },
  "loyalty-tiers": {
    title: { en: "Loyalty tiers", ru: "Уровни лояльности", az: "Loyallıq səviyyələri" },
    subtitle: {
      en: "Set up the tier ladder — code, name, threshold and earn multiplier per tier.",
      ru: "Настройте лестницу уровней — код, название, порог и множитель начисления.",
      az: "Səviyyə pilləkənini qurun — hər səviyyəyə kod, ad, hədd və qazanma əmsalı.",
    },
    content: {
      en: lazy(() => import("./loyalty-tiers/en")),
      ru: lazy(() => import("./loyalty-tiers/ru")),
      az: lazy(() => import("./loyalty-tiers/az")),
    },
  },
  "loyalty-earn-rules": {
    title: { en: "What earns points", ru: "За что дают баллы", az: "Xallar nəyə görə verilir" },
    subtitle: {
      en: "Define which events earn how many points, and the conditions that apply.",
      ru: "Задайте, какие события сколько баллов начисляют и при каких условиях.",
      az: "Hansı hadisələrin nə qədər xal qazandırdığını və hansı şərtlərlə təyin edin.",
    },
    content: {
      en: lazy(() => import("./loyalty-earn-rules/en")),
      ru: lazy(() => import("./loyalty-earn-rules/ru")),
      az: lazy(() => import("./loyalty-earn-rules/az")),
    },
  },
  "loyalty-campaigns": {
    title: { en: "Campaigns", ru: "Кампании", az: "Kampaniyalar" },
    subtitle: {
      en: "Receipt campaigns with instant prizes: set one up, review receipts, hand prizes over.",
      ru: "Акции по чекам с мгновенными призами: создать, проверить чеки, выдать призы.",
      az: "Qəbzlə uduşlu kampaniyalar: qurmaq, qəbzləri yoxlamaq, hədiyyələri vermək.",
    },
    content: {
      en: lazy(() => import("./loyalty-campaigns/en")),
      ru: lazy(() => import("./loyalty-campaigns/ru")),
      az: lazy(() => import("./loyalty-campaigns/az")),
    },
  },
  "loyalty-promo-codes": {
    title: { en: "Promo codes", ru: "Промокоды", az: "Promo kodlar" },
    subtitle: {
      en: "Create discount / points promo codes and track redemption.",
      ru: "Создавайте промокоды на скидку / баллы и отслеживайте погашение.",
      az: "Endirim / xal promo kodları yaradın və istifadəni izləyin.",
    },
    content: {
      en: lazy(() => import("./loyalty-promo-codes/en")),
      ru: lazy(() => import("./loyalty-promo-codes/ru")),
      az: lazy(() => import("./loyalty-promo-codes/az")),
    },
  },
  sequences: {
    title: {
      en: "Sequences (automated follow-up cadences)",
      ru: "Цепочки (автоматические касания)",
      az: "Zəncirlər (avtomatik təqib ardıcıllıqları)",
    },
    subtitle: {
      en: "Build a multi-step email / call / task cadence and let the runner work every enrolled lead and contact.",
      ru: "Соберите многошаговую цепочку писем / звонков / задач, а раннер проведёт по ней каждого лида и контакт.",
      az: "Çoxaddımlı e-poçt / zəng / tapşırıq zənciri qurun, runner isə hər lid və kontaktı onunla aparsın.",
    },
    content: {
      en: lazy(() => import("./sequences/en")),
      ru: lazy(() => import("./sequences/ru")),
      az: lazy(() => import("./sequences/az")),
    },
  },
  "crm-dashboard": {
    title: {
      en: "Dashboard & Notifications",
      ru: "Дашборд и уведомления",
      az: "İdarə paneli və bildirişlər",
    },
    subtitle: {
      en: "Your one-screen executive overview, plus the alert feed for everything that needs you.",
      ru: "Обзорный экран бизнеса и лента уведомлений обо всём, что требует внимания.",
      az: "Biznesin tək ekranlıq icmalı və diqqət tələb edən hər şey üçün bildiriş lenti.",
    },
    content: {
      en: lazy(() => import("./crm-dashboard/en")),
      ru: lazy(() => import("./crm-dashboard/ru")),
      az: lazy(() => import("./crm-dashboard/az")),
    },
  },
  "help-center": {
    title: {
      en: "Using Help",
      ru: "Как пользоваться справкой",
      az: "Köməkdən istifadə",
    },
    subtitle: {
      en: "Open the right guide, understand what is contextual, and return to your work without losing your place.",
      ru: "Открывайте справку нужного раздела, понимайте её контекст и возвращайтесь к работе без потери места.",
      az: "Düzgün bölmə təlimatını açın, onun kontekstini anlayın və yerinizi itirmədən işə qayıdın.",
    },
    content: {
      en: lazy(() => import("./help-center/en")),
      ru: lazy(() => import("./help-center/ru")),
      az: lazy(() => import("./help-center/az")),
    },
  },
  "ai-assistant": {
    title: {
      en: "Da Vinci AI Assistant",
      ru: "ИИ-ассистент Da Vinci",
      az: "Da Vinci süni intellekt köməkçisi",
    },
    subtitle: {
      en: "Ask focused CRM questions, read verified results, and review actions before they change data.",
      ru: "Задавайте точные вопросы по CRM, читайте проверяемые результаты и проверяйте действия до изменения данных.",
      az: "CRM üzrə dəqiq suallar verin, yoxlanılan nəticələri oxuyun və məlumat dəyişməzdən əvvəl əməliyyatları nəzərdən keçirin.",
    },
    content: {
      en: lazy(() => import("./ai-assistant/en")),
      ru: lazy(() => import("./ai-assistant/ru")),
      az: lazy(() => import("./ai-assistant/az")),
    },
  },
  campaigns: {
    title: { en: "Campaigns", ru: "Кампании", az: "Kampaniyalar" },
    subtitle: {
      en: "Send an email/SMS campaign to an audience and track delivery + engagement.",
      ru: "Отправьте email/SMS-кампанию аудитории и отслеживайте доставку и вовлечённость.",
      az: "Auditoriyaya email/SMS kampaniyası göndərin, çatdırılma və cəlbi izləyin.",
    },
    content: {
      en: lazy(() => import("./campaigns/en")),
      ru: lazy(() => import("./campaigns/ru")),
      az: lazy(() => import("./campaigns/az")),
    },
  },
  "cdp-insights": {
    title: { en: "Customer Insights", ru: "Аналитика клиентов", az: "Müştəri analitikası" },
    subtitle: {
      en: "The unified customer view — KPI trends, segments, and who to act on.",
      ru: "Единый профиль клиента — тренды KPI, сегменты и с кем работать.",
      az: "Vahid müştəri görünüşü — KPI trendləri, seqmentlər və kiminlə işləmək.",
    },
    content: {
      en: lazy(() => import("./cdp-insights/en")),
      ru: lazy(() => import("./cdp-insights/ru")),
      az: lazy(() => import("./cdp-insights/az")),
    },
  },
  "cdp-merge-queue": {
    title: { en: "Identity Merge Queue", ru: "Очередь слияния профилей", az: "Profil birləşdirmə növbəsi" },
    subtitle: {
      en: "Review likely-duplicate profile pairs and merge them into one customer.",
      ru: "Просматривайте вероятные дубликаты профилей и объединяйте в одного клиента.",
      az: "Ehtimal olunan dublikat profil cütlərini nəzərdən keçirin və bir müştəridə birləşdirin.",
    },
    content: {
      en: lazy(() => import("./cdp-merge-queue/en")),
      ru: lazy(() => import("./cdp-merge-queue/ru")),
      az: lazy(() => import("./cdp-merge-queue/az")),
    },
  },
  "analytics-home": {
    title: { en: "Company figures", ru: "Показатели компании", az: "Şirkətin göstəriciləri" },
    subtitle: {
      en: "One page for the whole company: what grew, what got worse, and the records behind every figure.",
      ru: "Одна страница на всю компанию: что выросло, что ухудшилось и какие записи стоят за каждой цифрой.",
      az: "Bütün şirkət bir səhifədə: nə artıb, nə pisləşib və hər rəqəmin arxasında hansı qeydlər var.",
    },
    content: {
      en: lazy(() => import("./analytics-home/en")),
      ru: lazy(() => import("./analytics-home/ru")),
      az: lazy(() => import("./analytics-home/az")),
    },
  },
  "report-builder": {
    title: { en: "Report Builder", ru: "Конструктор отчётов", az: "Hesabat konstruktoru" },
    subtitle: {
      en: "Build a custom report with no code — pick a source, columns, filters, and chart.",
      ru: "Соберите отчёт без кода — выберите источник, колонки, фильтры и график.",
      az: "Kodsuz xüsusi hesabat qurun — mənbə, sütunlar, filtrlər və qrafik seçin.",
    },
    content: {
      en: lazy(() => import("./report-builder/en")),
      ru: lazy(() => import("./report-builder/ru")),
      az: lazy(() => import("./report-builder/az")),
    },
  },
  "ai-scoring": {
    title: { en: "Lead ranking", ru: "Рейтинг лидов", az: "Lidlərin reytinqi" },
    subtitle: {
      en: "How the AI ranks leads by conversion likelihood, and what drives the score.",
      ru: "Как ИИ ранжирует лидов по вероятности конверсии и что влияет на оценку.",
      az: "Süni intellektin lidləri konversiya ehtimalına görə necə sıraladığı və skoru nəyin formalaşdırdığı.",
    },
    content: {
      en: lazy(() => import("./ai-scoring/en")),
      ru: lazy(() => import("./ai-scoring/ru")),
      az: lazy(() => import("./ai-scoring/az")),
    },
  },
  surveys: {
    title: {
      en: "Surveys & NPS",
      ru: "Опросы и NPS",
      az: "Sorğular və NPS",
    },
    subtitle: {
      en: "Send surveys, collect responses, and track NPS / CSAT / CES over time.",
      ru: "Отправляйте опросы, собирайте ответы и отслеживайте NPS / CSAT / CES.",
      az: "Sorğu göndərin, cavab toplayın və NPS / CSAT / CES göstəricilərini izləyin.",
    },
    content: {
      en: lazy(() => import("./surveys/en")),
      ru: lazy(() => import("./surveys/ru")),
      az: lazy(() => import("./surveys/az")),
    },
  },
  "social-monitoring": {
    title: {
      en: "Social Monitoring",
      ru: "Мониторинг соцсетей",
      az: "Sosial media monitorinqi",
    },
    subtitle: {
      en: "Track mentions and messages across social channels and turn them into action.",
      ru: "Отслеживайте упоминания и сообщения в соцсетях и превращайте их в действия.",
      az: "Sosial kanallarda qeydləri və mesajları izləyin və onları əməliyyata çevirin.",
    },
    content: {
      en: lazy(() => import("./social-monitoring/en")),
      ru: lazy(() => import("./social-monitoring/ru")),
      az: lazy(() => import("./social-monitoring/az")),
    },
  },
  "account-engagement": {
    title: {
      en: "Account Engagement (ABM)",
      ru: "Вовлечённость аккаунтов (ABM)",
      az: "Hesab cəlbi (ABM)",
    },
    subtitle: {
      en: "An account-based view: engagement score, ICP grade, and 30-day intent signals.",
      ru: "ABM-вид: балл вовлечённости, ICP-оценка и сигналы намерения за 30 дней.",
      az: "ABM görünüşü: cəlb balı, ICP qiyməti və 30 günlük niyyət siqnalları.",
    },
    content: {
      en: lazy(() => import("./account-engagement/en")),
      ru: lazy(() => import("./account-engagement/ru")),
      az: lazy(() => import("./account-engagement/az")),
    },
  },
  "ai-actions": {
    title: {
      en: "AI Actions",
      ru: "AI-действия",
      az: "AI əməliyyatları",
    },
    subtitle: {
      en: "Advisor signals, evidence, approval queue, and execution history in one operating center.",
      ru: "Сигналы Advisor, доказательства, очередь согласования и история исполнения в одном операционном центре.",
      az: "Advisor siqnalları, sübutlar, təsdiq növbəsi və icra tarixçəsi vahid əməliyyat mərkəzində.",
    },
    content: {
      en: lazy(() => import("./ai-actions/en")),
      ru: lazy(() => import("./ai-actions/ru")),
      az: lazy(() => import("./ai-actions/az")),
    },
  },
  projects: {
    title: {
      en: "Projects",
      ru: "Проекты",
      az: "Layihələr",
    },
    subtitle: {
      en: "Plan and track delivery work as projects, separate from the sales pipeline.",
      ru: "Планируйте и отслеживайте проектную работу отдельно от воронки продаж.",
      az: "Layihə işini satış boru kəmərindən ayrı planlaşdırın və izləyin.",
    },
    content: {
      en: lazy(() => import("./projects/en")),
      ru: lazy(() => import("./projects/ru")),
      az: lazy(() => import("./projects/az")),
    },
  },
  products: {
    title: {
      en: "Products & Services",
      ru: "Продукты и услуги",
      az: "Məhsullar və Xidmətlər",
    },
    subtitle: {
      en: "Your reusable catalog of services, products, add-ons, and consulting — with price, currency, features, and tags.",
      ru: "Переиспользуемый каталог услуг, продуктов, дополнений и консалтинга — с ценой, валютой, возможностями и тегами.",
      az: "Xidmət, məhsul, əlavə və konsaltinqin təkrar istifadəli kataloqu — qiymət, valyuta, xüsusiyyətlər və teqlərlə.",
    },
    content: {
      en: lazy(() => import("./products/en")),
      ru: lazy(() => import("./products/ru")),
      az: lazy(() => import("./products/az")),
    },
  },
  events: {
    title: {
      en: "Events",
      ru: "Мероприятия",
      az: "Tədbirlər",
    },
    subtitle: {
      en: "Plan conferences and webinars, invite or let people self-register, then track attendance, budget, and ROI.",
      ru: "Планируйте конференции и вебинары, приглашайте или давайте регистрироваться самим, отслеживайте посещаемость, бюджет и ROI.",
      az: "Konfrans və vebinarları planlayın, dəvət edin və ya özünü-qeydiyyata icazə verin, sonra iştirakı, büdcəni və ROI-nı izləyin.",
    },
    content: {
      en: lazy(() => import("./events/en")),
      ru: lazy(() => import("./events/ru")),
      az: lazy(() => import("./events/az")),
    },
  },
  "web-chat": {
    title: {
      en: "Web Chat Inbox",
      ru: "Входящие веб-чата",
      az: "Veb-çat gələnləri",
    },
    subtitle: {
      en: "Reply to live website-chat visitors, take conversations over from the AI, and escalate to a ticket.",
      ru: "Отвечайте посетителям живого веб-чата, перехватывайте диалоги у ИИ и эскалируйте в тикет.",
      az: "Canlı veb-çat ziyarətçilərinə cavab verin, söhbətləri AI-dan öz üzərinizə götürün və biletə eskalasiya edin.",
    },
    content: {
      en: lazy(() => import("./web-chat/en")),
      ru: lazy(() => import("./web-chat/ru")),
      az: lazy(() => import("./web-chat/az")),
    },
  },
  complaints: {
    title: {
      en: "Complaints & Suggestions Register",
      ru: "Реестр жалоб и предложений",
      az: "Şikayət və təkliflər reyestri",
    },
    subtitle: {
      en: "Log every complaint or suggestion as a ticket — brand, product, risk, and department — with AI triage, history, and xlsx import/export.",
      ru: "Фиксируйте каждую жалобу или предложение как тикет — бренд, продукт, риск и подразделение — с ИИ-разбором, историей и импортом/экспортом xlsx.",
      az: "Hər şikayəti və ya təklifi ticket kimi qeyd edin — marka, məhsul, risk və şöbə — süni intellekt təsnifatı, tarixçə və xlsx idxal/ixracı ilə.",
    },
    content: {
      en: lazy(() => import("./complaints/en")),
      ru: lazy(() => import("./complaints/ru")),
      az: lazy(() => import("./complaints/az")),
    },
  },
  "agent-desktop": {
    title: { en: "Operator workspace", ru: "Рабочее место оператора", az: "Operatorun iş yeri" },
    subtitle: {
      en: "Your support home screen — availability toggle, live KPI cards, team gauges, open-cases queue, and the agent leaderboard.",
      ru: "Домашний экран поддержки — переключатель статуса, живые KPI-карточки, командные шкалы, очередь открытых обращений и рейтинг агентов.",
      az: "Dəstək ana ekranınız — əlçatanlıq açarı, canlı KPI kartları, komanda göstəriciləri, açıq müraciətlər növbəsi və agent reytinqi.",
    },
    content: {
      en: lazy(() => import("./agent-desktop/en")),
      ru: lazy(() => import("./agent-desktop/ru")),
      az: lazy(() => import("./agent-desktop/az")),
    },
  },
  entitlements: {
    title: {
      en: "Support terms",
      ru: "Условия поддержки",
      az: "Dəstək şərtləri",
    },
    subtitle: {
      en: "Create customer-level support terms, bind companies to SLA policies, and monitor granular milestone health beyond the headline first-response and resolution clocks.",
      ru: "Создавайте условия поддержки на уровне клиента, связывайте компании с SLA-политиками и отслеживайте здоровье вех сверх главных таймеров первого ответа и решения.",
      az: "Müştəri səviyyəli dəstək şərtləri yaradın, şirkətləri SLA siyasətlərinə bağlayın və ilk cavab/həll taymerlərindən əlavə mərhələ sağlamlığını izləyin.",
    },
    content: {
      en: lazy(() => import("./entitlements/en")),
      ru: lazy(() => import("./entitlements/ru")),
      az: lazy(() => import("./entitlements/az")),
    },
  },
  "agent-calendar": {
    title: { en: "Operator calendar", ru: "Календарь операторов", az: "Operatorların təqvimi" },
    subtitle: {
      en: "Review tickets, tasks, events and activities by week or selected day. Select an item for details, then open its source record when a link is available.",
      ru: "Просматривайте тикеты, задачи, мероприятия и активности за неделю или выбранный день. Откройте подробности элемента, затем исходную запись, если для неё есть ссылка.",
      az: "Tiketlərə, tapşırıqlara, tədbirlərə və fəaliyyətlərə həftə və ya seçilmiş gün üzrə baxın. Elementin təfərrüatlarını, sonra keçid varsa mənbə qeydini açın.",
    },
    content: {
      en: lazy(() => import("./agent-calendar/en")),
      ru: lazy(() => import("./agent-calendar/ru")),
      az: lazy(() => import("./agent-calendar/az")),
    },
  },
  voip: {
    title: {
      en: "Calls & Conversation Intelligence",
      ru: "Звонки и аналитика разговоров",
      az: "Zənglər və söhbət analitikası",
    },
    subtitle: {
      en: "Log every call against a contact, then let AI surface sentiment, action items, competitors, and coaching from the transcript.",
      ru: "Фиксируйте каждый звонок в контакте, а ИИ достаёт из расшифровки настроение, задачи, конкурентов и подсказки для разбора.",
      az: "Hər zəngi kontakta qeyd edin, süni intellekt isə transkriptdən əhval-ruhiyyəni, tapşırıqları, rəqibləri və təlim ipucularını çıxarsın.",
    },
    content: {
      en: lazy(() => import("./voip/en")),
      ru: lazy(() => import("./voip/ru")),
      az: lazy(() => import("./voip/az")),
    },
  },
  invoices: {
    title: { en: "Invoices", ru: "Счета", az: "Fakturalar" },
    subtitle: {
      en: "Who owes how much, how late it is, and how to remind them.",
      ru: "Кто сколько должен, на сколько просрочил и как напомнить.",
      az: "Kim nə qədər borcludur, nə qədər gecikib və necə xatırlatmalı.",
    },
    content: {
      en: lazy(() => import("./invoices/en")),
      ru: lazy(() => import("./invoices/ru")),
      az: lazy(() => import("./invoices/az")),
    },
  },
  subscriptions: {
    title: { en: "Subscriptions", ru: "Подписки", az: "Abunəliklər" },
    subtitle: {
      en: "Recurring-revenue health: status KPIs, MRR by plan, trials ending, past-due.",
      ru: "Здоровье регулярной выручки: KPI статусов, MRR по плану, истекающие пробные, просрочка.",
      az: "Təkrarlanan gəlirin sağlamlığı: status KPI-ları, plan üzrə MRR, bitən sınaqlar, gecikmiş.",
    },
    content: {
      en: lazy(() => import("./subscriptions/en")),
      ru: lazy(() => import("./subscriptions/ru")),
      az: lazy(() => import("./subscriptions/az")),
    },
  },
  "product-profit": {
    title: { en: "Profit by product", ru: "Прибыль по товарам", az: "Məhsul üzrə qazanc" },
    subtitle: {
      en: "Which goods earn and which are sold at a loss.",
      ru: "Какой товар зарабатывает, а какой продаётся в убыток.",
      az: "Hansı mal qazandırır, hansı zərərinə satılır.",
    },
    content: {
      en: lazy(() => import("./product-profit/en")),
      ru: lazy(() => import("./product-profit/ru")),
      az: lazy(() => import("./product-profit/az")),
    },
  },
  "finance-forecast": {
    title: { en: "Cash flow forecast", ru: "Прогноз денежного потока", az: "Pul axını proqnozu" },
    subtitle: {
      en: "Will the money last the next 13 weeks, and what to do about the hard one.",
      ru: "Хватит ли денег на 13 недель и что делать с трудной неделей.",
      az: "Növbəti 13 həftə pul çatırmı və çətin həftə üçün nə etməli.",
    },
    content: {
      en: lazy(() => import("./finance-forecast/en")),
      ru: lazy(() => import("./finance-forecast/ru")),
      az: lazy(() => import("./finance-forecast/az")),
    },
  },
  "finance-bills": {
    title: { en: "Supplier bills", ru: "Счета поставщиков", az: "Təchizatçı hesabları" },
    subtitle: {
      en: "Enter a bill, attach its file, correct a mistake and record the payment.",
      ru: "Внесите счёт, приложите файл, исправьте ошибку и запишите оплату.",
      az: "Hesabı daxil edin, faylını əlavə edin, səhvi düzəldin və ödənişi qeyd edin.",
    },
    content: {
      en: lazy(() => import("./finance-bills/en")),
      ru: lazy(() => import("./finance-bills/ru")),
      az: lazy(() => import("./finance-bills/az")),
    },
  },
  "finance-e-qaime": {
    title: { en: "E-qaimə", ru: "E-qaimə", az: "E-qaimə" },
    subtitle: {
      en: "Electronic invoices by what there is to do: answer, write to payments, check the company.",
      ru: "Электронные накладные по делам: ответить, записать в платежи, проверить компанию.",
      az: "Elektron qaimələr işə görə: cavab vermək, ödənişə yazmaq, şirkəti yoxlamaq.",
    },
    content: {
      en: lazy(() => import("./finance-e-qaime/en")),
      ru: lazy(() => import("./finance-e-qaime/ru")),
      az: lazy(() => import("./finance-e-qaime/az")),
    },
  },
  "finance-settings": {
    title: { en: "Finance settings", ru: "Настройки финансов", az: "Maliyyə parametrləri" },
    subtitle: {
      en: "The invoice your customer sees, the letter it goes with, and where news about money comes.",
      ru: "Счёт, который видит клиент, письмо к нему и куда приходят уведомления о деньгах.",
      az: "Müştərinin gördüyü hesab, onunla gedən məktub və pul bildirişləri hara gəlir.",
    },
    content: {
      en: lazy(() => import("./finance-settings/en")),
      ru: lazy(() => import("./finance-settings/ru")),
      az: lazy(() => import("./finance-settings/az")),
    },
  },
  "finance-funds": {
    title: { en: "Designated funds", ru: "Целевые фонды", az: "Məqsədli fondlar" },
    subtitle: {
      en: "How much money is really free, and what is kept for taxes, salaries and purchases.",
      ru: "Сколько денег на самом деле свободно и что отложено на налоги, зарплату и покупки.",
      az: "Nə qədər pul həqiqətən sərbəstdir, vergiyə, maaşa və alışa nə ayrılıb.",
    },
    content: {
      en: lazy(() => import("./finance-funds/en")),
      ru: lazy(() => import("./finance-funds/ru")),
      az: lazy(() => import("./finance-funds/az")),
    },
  },
  "finance-bank": {
    title: { en: "Bank", ru: "Банк", az: "Bank" },
    subtitle: {
      en: "Upload the bank's statement, confirm what was paid, see every payment and the cash desk.",
      ru: "Загрузите выписку, подтвердите оплаты, смотрите приход и расход, счета и кассу.",
      az: "Çıxarışı yükləyin, ödənişləri təsdiqləyin, gələn və gedən pula, hesablara və kassaya baxın.",
    },
    content: {
      en: lazy(() => import("./finance-bank/en")),
      ru: lazy(() => import("./finance-bank/ru")),
      az: lazy(() => import("./finance-bank/az")),
    },
  },
  "finance-overview": {
    title: { en: "Finance panel", ru: "Панель финансов", az: "Maliyyə paneli" },
    subtitle: {
      en: "How much money there is, what waits today, the months and what the money went on.",
      ru: "Сколько денег, что ждёт сегодня, месяцы и на что ушли деньги.",
      az: "Nə qədər pul var, bu gün nə gözləyir, aylar və pulun nəyə getdiyi.",
    },
    content: {
      en: lazy(() => import("./finance-overview/en")),
      ru: lazy(() => import("./finance-overview/ru")),
      az: lazy(() => import("./finance-overview/az")),
    },
  },
  profitability: {
    title: { en: "Profitability", ru: "Прибыльность", az: "Gəlirlilik" },
    subtitle: {
      en: "Cost-model analytics: what each service and client really costs, and the margin.",
      ru: "Аналитика модели затрат: во сколько реально обходится сервис и клиент, и маржа.",
      az: "Xərc modeli analitikası: hər xidmət və müştəri nəyə başa gəlir və marja.",
    },
    content: {
      en: lazy(() => import("./profitability/en")),
      ru: lazy(() => import("./profitability/ru")),
      az: lazy(() => import("./profitability/az")),
    },
  },
  pricing: {
    title: { en: "Pricing model", ru: "Модель ценообразования", az: "Qiymət modeli" },
    subtitle: {
      en: "Build a revenue scenario with percentage adjustments, edit real prices, manage add-on sales.",
      ru: "Стройте сценарий дохода процентными корректировками, редактируйте цены, ведите допродажи.",
      az: "Faiz düzəlişləri ilə gəlir ssenarisi qurun, real qiymətləri redaktə edin, əlavə satışları idarə edin.",
    },
    content: {
      en: lazy(() => import("./pricing/en")),
      ru: lazy(() => import("./pricing/ru")),
      az: lazy(() => import("./pricing/az")),
    },
  },
  forecast: {
    title: { en: "Forecast", ru: "Прогноз", az: "Proqnoz" },
    subtitle: {
      en: "Project quarterly revenue: committed, best-case, and weighted pipeline at a glance.",
      ru: "Прогноз выручки на квартал: подтверждённое, лучший случай и взвешенная воронка.",
      az: "Rüblük gəlir proqnozu: təsdiqlənmiş, ən yaxşı hal və çəkili huni bir baxışda.",
    },
    content: {
      en: lazy(() => import("./forecast/en")),
      ru: lazy(() => import("./forecast/ru")),
      az: lazy(() => import("./forecast/az")),
    },
  },
  "forecast-snapshots": {
    title: { en: "Forecast history", ru: "История прогноза", az: "Proqnozun tarixçəsi" },
    subtitle: {
      en: "Freeze today's forecast as a snapshot, then measure accuracy when the period closes.",
      ru: "Зафиксируйте сегодняшний прогноз снимком и измерьте точность по закрытии периода.",
      az: "Bugünkü proqnozu anlıq görüntü kimi dondur, dövr bağlananda dəqiqliyi ölç.",
    },
    content: {
      en: lazy(() => import("./forecast-snapshots/en")),
      ru: lazy(() => import("./forecast-snapshots/ru")),
      az: lazy(() => import("./forecast-snapshots/az")),
    },
  },
  "forecast-waterfall": {
    title: { en: "What changed in the period", ru: "Что изменилось за период", az: "Dövr ərzində nə dəyişdi" },
    subtitle: {
      en: "Read how your pipeline moved over the chosen period — bars per transition type, net delta, and a detailed table.",
      ru: "Читайте, как двигалась воронка за выбранный период — столбцы по типам перехода, чистое изменение и подробная таблица.",
      az: "Satış boru xəttinin seçilmiş dövrdə necə hərəkət etdiyini oxu — keçid tipləri üzrə sütunlar, xalis dəyişiklik və ətraflı cədvəl.",
    },
    content: {
      en: lazy(() => import("./forecast-waterfall/en")),
      ru: lazy(() => import("./forecast-waterfall/ru")),
      az: lazy(() => import("./forecast-waterfall/az")),
    },
  },
  "forecast-velocity": {
    title: { en: "How long a sale takes", ru: "Сколько дней идёт продажа", az: "Satış neçə gün çəkir" },
    subtitle: {
      en: "Read how long deals sit in each stage, spot p90-over-30-days bottlenecks, and see which stage slows your funnel most.",
      ru: "Узнайте, сколько сделки сидят на каждой стадии, найдите узкие места (p90 > 30 дней) и какая стадия тормозит воронку сильнее всего.",
      az: "Sövdələrin hər mərhələdə nə qədər ilişdiyini oxu, p90 > 30 gün darboğazları aşkar et və hansı mərhələnin hunini ən çox ləngitdiyini gör.",
    },
    content: {
      en: lazy(() => import("./forecast-velocity/en")),
      ru: lazy(() => import("./forecast-velocity/ru")),
      az: lazy(() => import("./forecast-velocity/az")),
    },
  },
  "ai-command-center": {
    title: {
      en: "AI Command Center (Da Vinci)",
      ru: "Центр управления Da Vinci",
      az: "Da Vinci İdarəetmə Mərkəzi",
    },
    subtitle: {
      en: "Monitor your AI agent's conversations, KPIs and traces on the Dashboard, then shape its behavior, escalation and guardrails in the Agent Constructor.",
      ru: "Следите за диалогами, KPI и трассировками ИИ-агента на Дашборде, затем настраивайте его поведение, эскалацию и ограничения в Конструкторе агента.",
      az: "Agentinizin söhbətlərini, KPI-larını və izləmələrini İdarə panelində izləyin, sonra onun davranışını, eskalasiyasını və məhdudiyyətlərini Agent Konstruktorunda formalaşdırın.",
    },
    content: {
      en: lazy(() => import("./ai-command-center/en")),
      ru: lazy(() => import("./ai-command-center/ru")),
      az: lazy(() => import("./ai-command-center/az")),
    },
  },
  "mtm-overview": {
    title: { en: "MTM Dashboard", ru: "Панель MTM", az: "MTM Paneli" },
    subtitle: {
      en: "The Route & Field home screen — the team's day and week in figures, what is waiting for you, and any employee's week.",
      ru: "Главный экран «Маршруты и поле» — день и неделя команды в цифрах, что ждёт решения и неделя любого сотрудника.",
      az: "«Marşrut & Sahə» ana ekranı — komandanın günü və həftəsi rəqəmlərlə, qərar gözləyənlər və istənilən işçinin həftəsi.",
    },
    content: {
      en: lazy(() => import("./mtm-overview/en")),
      ru: lazy(() => import("./mtm-overview/ru")),
      az: lazy(() => import("./mtm-overview/az")),
    },
  },
  "mtm-activity": {
    title: { en: "MTM Activity Journal", ru: "Журнал активности MTM", az: "MTM Fəaliyyət jurnalı" },
    subtitle: {
      en: "A live feed of field events — check-ins, visits, photos and actions across your team.",
      ru: "Живая лента полевых событий — чек-ины, визиты, фото и действия команды.",
      az: "Saha hadisələrinin canlı lenti — check-in-lər, ziyarətlər, fotolar və komandanın hərəkətləri.",
    },
    content: {
      en: lazy(() => import("./mtm-activity/en")),
      ru: lazy(() => import("./mtm-activity/ru")),
      az: lazy(() => import("./mtm-activity/az")),
    },
  },
  "mtm-leaderboard": {
    title: { en: "MTM Leaderboard", ru: "Рейтинг MTM", az: "MTM Reytinqi" },
    subtitle: {
      en: "Rank field agents by their field KPIs over a period.",
      ru: "Ранжируйте полевых агентов по их полевым KPI за период.",
      az: "Saha agentlərini dövr üzrə saha KPI-larına görə sıralayın.",
    },
    content: {
      en: lazy(() => import("./mtm-leaderboard/en")),
      ru: lazy(() => import("./mtm-leaderboard/ru")),
      az: lazy(() => import("./mtm-leaderboard/az")),
    },
  },
  "mtm-map": {
    title: { en: "MTM Live Map", ru: "Карта MTM", az: "MTM Canlı Xəritə" },
    subtitle: {
      en: "See agents and visited points live on the map with their status.",
      ru: "Смотрите агентов и посещённые точки на карте вживую с их статусом.",
      az: "Agentləri və ziyarət olunan nöqtələri statusu ilə xəritədə canlı görün.",
    },
    content: {
      en: lazy(() => import("./mtm-map/en")),
      ru: lazy(() => import("./mtm-map/ru")),
      az: lazy(() => import("./mtm-map/az")),
    },
  },
  "mtm-alerts": {
    title: { en: "MTM Alerts", ru: "Оповещения MTM", az: "MTM Bildirişləri" },
    subtitle: {
      en: "Review field alerts — GPS anomalies, late starts, missed visits and other route signals.",
      ru: "Просматривайте полевые оповещения — GPS-аномалии, поздние старты, пропущенные визиты и другие сигналы маршрутов.",
      az: "Saha bildirişlərini nəzərdən keçirin — GPS anomaliyaları, gec başlamalar, buraxılmış vizitlər və digər marşrut siqnalları.",
    },
    content: {
      en: lazy(() => import("./mtm-alerts/en")),
      ru: lazy(() => import("./mtm-alerts/ru")),
      az: lazy(() => import("./mtm-alerts/az")),
    },
  },
  "mtm-photos": {
    title: { en: "MTM Photos", ru: "Фото MTM", az: "MTM Fotolar" },
    subtitle: {
      en: "Browse visit photos captured in the field, filter and inspect them.",
      ru: "Просматривайте фото визитов с поля, фильтруйте и изучайте их.",
      az: "Sahədə çəkilmiş vizit fotolarını nəzərdən keçirin, filtrləyin və yoxlayın.",
    },
    content: {
      en: lazy(() => import("./mtm-photos/en")),
      ru: lazy(() => import("./mtm-photos/ru")),
      az: lazy(() => import("./mtm-photos/az")),
    },
  },
  "mtm-routes": {
    title: { en: "Routes", ru: "Маршруты", az: "Marşrutlar" },
    subtitle: {
      en: "Plan and track agent routes — daily routes, customer points, list/calendar views and the detail panel.",
      ru: "Планируйте и отслеживайте маршруты агентов — дневные маршруты, точки-клиенты, списки/календарь и панель деталей.",
      az: "Agent marşrutlarını planla və izlə — günlük marşrutlar, müştəri nöqtələri, siyahı/təqvim görünüşü və detal paneli.",
    },
    content: {
      en: lazy(() => import("./mtm-routes/en")),
      ru: lazy(() => import("./mtm-routes/ru")),
      az: lazy(() => import("./mtm-routes/az")),
    },
  },
  "mtm-promotions": {
    title: {
      en: "Pharmacy Promotions",
      ru: "Аптечные акции",
      az: "Aptek aksiyaları",
    },
    subtitle: {
      en: "Record pharmacy facts, review L1/L2 decisions and manage signed campaign rules without confusing previews with posted points.",
      ru: "Фиксируйте факты по аптекам, проверяйте решения L1/L2 и управляйте подписанными правилами кампаний, не путая расчёт с начисленными баллами.",
      az: "Aptek faktlarını qeyd edin, L1/L2 qərarlarını yoxlayın və hesablamanı yazılmış ballarla qarışdırmadan imzalanmış kampaniya qaydalarını idarə edin.",
    },
    content: {
      en: lazy(() => import("./mtm-promotions/en")),
      ru: lazy(() => import("./mtm-promotions/ru")),
      az: lazy(() => import("./mtm-promotions/az")),
    },
  },
  "mtm-merchandising": {
    title: { en: "Merchandising", ru: "Мерчендайзинг", az: "Merçendayzinq" },
    subtitle: {
      en: "Stock, stands and vinyls in pharmacies, as agents saw them.",
      ru: "Сток, стенды и винилы в аптеках — как их увидели агенты.",
      az: "Apteklərdə stok, stendlər və vinillər: agentlər necə görüb.",
    },
    content: {
      en: lazy(() => import("./mtm-merchandising/en")),
      ru: lazy(() => import("./mtm-merchandising/ru")),
      az: lazy(() => import("./mtm-merchandising/az")),
    },
  },
  "mtm-planograms": {
    title: { en: "Planogram", ru: "Планограмма", az: "Planoqram" },
    subtitle: {
      en: "Lay a shelf out, send it to stores and check the photos beside it.",
      ru: "Разложите полку, отправьте в магазины и проверьте фото рядом с ней.",
      az: "Rəfi düzün, mağazalara göndərin və fotoları onunla yan-yana yoxlayın.",
    },
    content: {
      en: lazy(() => import("./mtm-planograms/en")),
      ru: lazy(() => import("./mtm-planograms/ru")),
      az: lazy(() => import("./mtm-planograms/az")),
    },
  },
  "mtm-tasks": {
    title: { en: "Field Tasks", ru: "Полевые задачи", az: "Sahə tapşırıqları" },
    subtitle: {
      en: "See what is overdue and what waits for your review, and open a task in one click.",
      ru: "Что просрочено и что ждёт вашей приёмки — и задача открывается одним кликом.",
      az: "Nəyin gecikdiyini və nəyin qəbulunuzu gözlədiyini görün, tapşırığı bir kliklə açın.",
    },
    content: {
      en: lazy(() => import("./mtm-tasks/en")),
      ru: lazy(() => import("./mtm-tasks/ru")),
      az: lazy(() => import("./mtm-tasks/az")),
    },
  },
  "mtm-visits": {
    title: { en: "Visits", ru: "Визиты", az: "Ziyarətlər" },
    subtitle: {
      en: "The visit log — agent check-ins and check-outs at customer points.",
      ru: "Журнал визитов — чекины и чекауты агентов в точках-клиентах.",
      az: "Ziyarət jurnalı — agentlərin müştəri nöqtələrində giriş və çıxışları.",
    },
    content: {
      en: lazy(() => import("./mtm-visits/en")),
      ru: lazy(() => import("./mtm-visits/ru")),
      az: lazy(() => import("./mtm-visits/az")),
    },
  },
  "mtm-customers": {
    title: {
      en: "Field Customers",
      ru: "Точки",
      az: "Satış nöqtələri",
    },
    subtitle: {
      en: "The outlet directory the Route & Field module plans visits, routes and tasks against.",
      ru: "Справочник торговых точек, к которым модуль «Маршруты и поле» привязывает визиты, маршруты и задачи.",
      az: "«Marşrutlar və sahə» modulunun ziyarət, marşrut və tapşırığı bağladığı satış nöqtələri kataloqu.",
    },
    content: {
      en: lazy(() => import("./mtm-customers/en")),
      ru: lazy(() => import("./mtm-customers/ru")),
      az: lazy(() => import("./mtm-customers/az")),
    },
  },
  "mtm-agents": {
    title: {
      en: "Field Agents (MTM)",
      ru: "Полевые агенты (MTM)",
      az: "Sahə agentləri (MTM)",
    },
    subtitle: {
      en: "The roster of mobile field agents — roles, status, reporting line, and mobile-app login.",
      ru: "Реестр мобильных полевых агентов: роли, статус, линия подчинения и вход в мобильное приложение.",
      az: "Mobil sahə agentlərinin reyestri: rollar, status, tabeçilik xətti və mobil tətbiqə giriş.",
    },
    content: {
      en: lazy(() => import("./mtm-agents/en")),
      ru: lazy(() => import("./mtm-agents/ru")),
      az: lazy(() => import("./mtm-agents/az")),
    },
  },
  "mtm-analytics": {
    title: { en: "MTM Analytics", ru: "MTM Аналитика", az: "MTM Analitika" },
    subtitle: {
      en: "Field-force KPIs, Mars metrics, Trend and Weekly-Comparison charts, agent figures and Excel export.",
      ru: "KPI полевой команды, метрики Mars, графики Тренд и Сравнение по неделям, показатели агентов и экспорт в Excel.",
      az: "Sahə komandasının KPI-ları, Mars metrikaları, Trend və Həftəlik müqayisə qrafikləri, agent göstəriciləri və Excel ixracı.",
    },
    content: {
      en: lazy(() => import("./mtm-analytics/en")),
      ru: lazy(() => import("./mtm-analytics/ru")),
      az: lazy(() => import("./mtm-analytics/az")),
    },
  },
  "mtm-reports": {
    title: { en: "MTM Reports", ru: "Отчёты MTM", az: "MTM Hesabatlar" },
    subtitle: {
      en: "Review field activity by period: visits, agents, routes, GPS and photos.",
      ru: "Просмотр полевой активности по периодам: визиты, агенты, маршруты, GPS и фото.",
      az: "Sahə aktivliyini dövr üzrə nəzərdən keçirin: vizitlər, agentlər, marşrutlar, GPS və fotolar.",
    },
    content: {
      en: lazy(() => import("./mtm-reports/en")),
      ru: lazy(() => import("./mtm-reports/ru")),
      az: lazy(() => import("./mtm-reports/az")),
    },
  },
  "mtm-settings": {
    title: {
      en: "MTM Settings",
      ru: "Настройки MTM",
      az: "MTM Parametrləri",
    },
    subtitle: {
      en: "Tune your Route & Field team: GPS tracking, geofence, visit rules, working hours, alerts, Telegram bot, integrations, and reports — stored per organization.",
      ru: "Настройте команду «Маршруты и Поле»: GPS-трекинг, геозона, правила визитов, рабочие часы, оповещения, Telegram-бот, интеграции и отчёты — в рамках вашей организации.",
      az: "«Marşrut və Sahə» komandanızı tənzimləyin: GPS izləmə, geozona, ziyarət qaydaları, iş saatları, xəbərdarlıqlar, Telegram bot, inteqrasiyalar və hesabatlar — təşkilatınız daxilində.",
    },
    content: {
      en: lazy(() => import("./mtm-settings/en")),
      ru: lazy(() => import("./mtm-settings/ru")),
      az: lazy(() => import("./mtm-settings/az")),
    },
  },
  "health-providers": {
    title: { en: "Health — Providers", ru: "Здравоохранение — Поставщики", az: "Sağlamlıq — Təminatçılar" },
    subtitle: {
      en: "The provider roster — clinicians/facilities, their fields, search and lifecycle.",
      ru: "Реестр поставщиков — клиники/специалисты, их поля, поиск и жизненный цикл.",
      az: "Təminatçı reyestri — klinika/həkimlər, sahələri, axtarış və həyat dövrü.",
    },
    content: {
      en: lazy(() => import("./health-providers/en")),
      ru: lazy(() => import("./health-providers/ru")),
      az: lazy(() => import("./health-providers/az")),
    },
  },
  "health-care-plans": {
    title: { en: "Health — Care Plans", ru: "Здравоохранение — Планы ухода", az: "Sağlamlıq — Baxım planları" },
    subtitle: {
      en: "The care-plan roster tied to patient records — fields, lifecycle and search.",
      ru: "Реестр планов ухода, привязанных к карточкам пациентов — поля, жизненный цикл, поиск.",
      az: "Pasiyent qeydlərinə bağlı baxım planları reyestri — sahələr, həyat dövrü və axtarış.",
    },
    content: {
      en: lazy(() => import("./health-care-plans/en")),
      ru: lazy(() => import("./health-care-plans/ru")),
      az: lazy(() => import("./health-care-plans/az")),
    },
  },
  "health-encounters": {
    title: { en: "Health — Encounters", ru: "Здравоохранение — Приёмы", az: "Sağlamlıq — Qəbullar" },
    subtitle: {
      en: "The clinical-encounters roster on the patient record — fields, lifecycle, search.",
      ru: "Реестр клинических приёмов по карточке пациента — поля, жизненный цикл, поиск.",
      az: "Pasiyent qeydi üzrə klinik qəbullar reyestri — sahələr, həyat dövrü, axtarış.",
    },
    content: {
      en: lazy(() => import("./health-encounters/en")),
      ru: lazy(() => import("./health-encounters/ru")),
      az: lazy(() => import("./health-encounters/az")),
    },
  },
  "insurance-policies": {
    title: { en: "Insurance — Policies", ru: "Страхование — Полисы", az: "Sığorta — Polislər" },
    subtitle: {
      en: "The policy roster — coverage, status, search and the policy lifecycle.",
      ru: "Реестр полисов — покрытие, статус, поиск и жизненный цикл полиса.",
      az: "Polis reyestri — təminat, status, axtarış və polis həyat dövrü.",
    },
    content: {
      en: lazy(() => import("./insurance-policies/en")),
      ru: lazy(() => import("./insurance-policies/ru")),
      az: lazy(() => import("./insurance-policies/az")),
    },
  },
  "insurance-claims": {
    title: { en: "Insurance — Claims", ru: "Страхование — Убытки", az: "Sığorta — Tələblər" },
    subtitle: {
      en: "The claims filed against policies — status, amounts, search and lifecycle.",
      ru: "Убытки, заявленные по полисам — статус, суммы, поиск и жизненный цикл.",
      az: "Polislərə qarşı bildirilən tələblər — status, məbləğlər, axtarış və həyat dövrü.",
    },
    content: {
      en: lazy(() => import("./insurance-claims/en")),
      ru: lazy(() => import("./insurance-claims/ru")),
      az: lazy(() => import("./insurance-claims/az")),
    },
  },
  "insurance-beneficiaries": {
    title: { en: "Insurance — Beneficiaries", ru: "Страхование — Выгодоприобретатели", az: "Sığorta — Vərəsələr" },
    subtitle: {
      en: "Who gets paid — the beneficiary roster against policies, fields and search.",
      ru: "Кому выплачивается — реестр выгодоприобретателей по полисам, поля и поиск.",
      az: "Ödəniş kimə gedir — polislər üzrə vərəsə reyestri, sahələr və axtarış.",
    },
    content: {
      en: lazy(() => import("./insurance-beneficiaries/en")),
      ru: lazy(() => import("./insurance-beneficiaries/ru")),
      az: lazy(() => import("./insurance-beneficiaries/az")),
    },
  },
  "media-content": {
    title: { en: "Content Inventory", ru: "Инвентарь контента", az: "Kontent İnventarı" },
    subtitle: {
      en: "The single catalog of all media items — search, status filter and table (read-only).",
      ru: "Единый каталог всех медиаматериалов — поиск, фильтр статуса и таблица (только для чтения).",
      az: "Bütün media materiallarının vahid kataloqu — axtarış, status filtri və cədvəl (yalnız oxunaqlı).",
    },
    content: {
      en: lazy(() => import("./media-content/en")),
      ru: lazy(() => import("./media-content/ru")),
      az: lazy(() => import("./media-content/az")),
    },
  },
  "media-ad-campaigns": {
    title: { en: "Ad Campaigns", ru: "Рекламные кампании", az: "Reklam Kampaniyaları" },
    subtitle: {
      en: "The Media ad-campaigns list — stat cards, search/status filter, the campaign table, load more.",
      ru: "Список рекламных кампаний Media — карточки, поиск/фильтр статуса, таблица кампаний, загрузка ещё.",
      az: "Media reklam kampaniyaları siyahısı — statistika kartları, axtarış/status filtri, cədvəl, daha çox yüklə.",
    },
    content: {
      en: lazy(() => import("./media-ad-campaigns/en")),
      ru: lazy(() => import("./media-ad-campaigns/ru")),
      az: lazy(() => import("./media-ad-campaigns/az")),
    },
  },
  "public-sector-cases": {
    title: { en: "Cases (Public Sector)", ru: "Дела (Госсектор)", az: "İşlər (Dövlət sektoru)" },
    subtitle: {
      en: "The case register — benefit/complaint/appeal cases by status, priority and due date (read-only).",
      ru: "Реестр дел — льготы/жалобы/апелляции по статусу, приоритету и сроку (только просмотр).",
      az: "İş reyestri — müavinət/şikayət/apellyasiya işləri status, prioritet və son tarixə görə (yalnız baxış).",
    },
    content: {
      en: lazy(() => import("./public-sector-cases/en")),
      ru: lazy(() => import("./public-sector-cases/ru")),
      az: lazy(() => import("./public-sector-cases/az")),
    },
  },
  "public-sector-grants": {
    title: { en: "Grants register", ru: "Реестр грантов", az: "Qrantlar reyestri" },
    subtitle: {
      en: "Browse grant applications, filter by status, find a grant number — read-only.",
      ru: "Просмотр заявок на гранты, фильтр по статусу, поиск номера гранта — только просмотр.",
      az: "Qrant müraciətlərinə bax, statusa görə süz və qrant nömrəsini tap — yalnız oxumaq.",
    },
    content: {
      en: lazy(() => import("./public-sector-grants/en")),
      ru: lazy(() => import("./public-sector-grants/ru")),
      az: lazy(() => import("./public-sector-grants/az")),
    },
  },
  "public-sector-licenses": {
    title: { en: "Licenses", ru: "Лицензии", az: "Lisenziyalar" },
    subtitle: {
      en: "Read the licensing register, filter by status, search by number (read-only).",
      ru: "Читайте реестр лицензий, фильтруйте по статусу, ищите по номеру (только просмотр).",
      az: "Lisenziya reyestrini oxuyun, statusa görə süz və nömrə ilə axtar (yalnız oxumaq).",
    },
    content: {
      en: lazy(() => import("./public-sector-licenses/en")),
      ru: lazy(() => import("./public-sector-licenses/ru")),
      az: lazy(() => import("./public-sector-licenses/az")),
    },
  },
  notifications: {
    title: { en: "Notifications", ru: "Уведомления", az: "Bildirişlər" },
    subtitle: {
      en: "Read, filter and clear system alerts in one place.",
      ru: "Читайте, фильтруйте и разбирайте системные оповещения в одном месте.",
      az: "Sistem xəbərdarlıqlarını oxuyun, filtrləyin və oxunmuş işarələyin.",
    },
    content: {
      en: lazy(() => import("./notifications/en")),
      ru: lazy(() => import("./notifications/ru")),
      az: lazy(() => import("./notifications/az")),
    },
  },
  "settings-dashboard": {
    title: { en: "Dashboard Widgets", ru: "Блоки дашборда", az: "Dashboard Blokları" },
    subtitle: {
      en: "Toggle which widgets appear on the home dashboard — changes are saved automatically.",
      ru: "Включайте/выключайте блоки на главном дашборде — изменения сохраняются автоматически.",
      az: "Ana səhifədə hansı blokların görünəcəyini söndürün/yandırın — dəyişikliklər avtomatik saxlanılır.",
    },
    content: {
      en: lazy(() => import("./settings-dashboard/en")),
      ru: lazy(() => import("./settings-dashboard/ru")),
      az: lazy(() => import("./settings-dashboard/az")),
    },
  },
  "workflow-templates": {
    title: { en: "Workflow Templates", ru: "Шаблоны автоматизаций", az: "Avtomatlaşdırma şablonları" },
    subtitle: {
      en: "Start from a ready-made automation and customize it later.",
      ru: "Начните с готового сценария и настройте под себя.",
      az: "Hazır ssenaridən başlayın və sonra fərdiləşdirin.",
    },
    content: {
      en: lazy(() => import("./workflow-templates/en")),
      ru: lazy(() => import("./workflow-templates/ru")),
      az: lazy(() => import("./workflow-templates/az")),
    },
  },
  "api-keys": {
    title: { en: "API Keys", ru: "API Ключи", az: "API Açarları" },
    subtitle: {
      en: "Create a key, grant scopes, copy the raw key once, and revoke it when needed — admins only.",
      ru: "Создайте ключ, выдайте scope-ы, скопируйте сырой ключ один раз и отзовите при необходимости — только админы.",
      az: "Açar yaradın, scope verin, xam açarı bir dəfə kopyalayın və lazım olanda ləğv edin — yalnız adminlər.",
    },
    content: {
      en: lazy(() => import("./api-keys/en")),
      ru: lazy(() => import("./api-keys/ru")),
      az: lazy(() => import("./api-keys/az")),
    },
  },
  "energy-metering": {
    title: { en: "Energy — Metering", ru: "Энергетика — Учёт", az: "Enerji — Uçot" },
    subtitle: {
      en: "The meter register — metering points per account, readings, search and lifecycle.",
      ru: "Реестр счётчиков — точки учёта по лицевому счёту, показания, поиск и жизненный цикл.",
      az: "Sayğac reyestri — hesab üzrə uçot nöqtələri, göstərişlər, axtarış və həyat dövrü.",
    },
    content: {
      en: lazy(() => import("./energy-metering/en")),
      ru: lazy(() => import("./energy-metering/ru")),
      az: lazy(() => import("./energy-metering/az")),
    },
  },
  "energy-outages": {
    title: { en: "Energy — Outages", ru: "Энергетика — Отключения", az: "Enerji — Kəsintilər" },
    subtitle: {
      en: "Grid and supply outages — status, affected points, search and lifecycle.",
      ru: "Сетевые и поставочные отключения — статус, затронутые точки, поиск и жизненный цикл.",
      az: "Şəbəkə və təchizat kəsintiləri — status, təsirlənən nöqtələr, axtarış və həyat dövrü.",
    },
    content: {
      en: lazy(() => import("./energy-outages/en")),
      ru: lazy(() => import("./energy-outages/ru")),
      az: lazy(() => import("./energy-outages/az")),
    },
  },
  "energy-service-calls": {
    title: { en: "Energy — Service Calls", ru: "Энергетика — Сервисные заявки", az: "Enerji — Servis çağırışları" },
    subtitle: {
      en: "Field-dispatch service calls — status, assignment, search and lifecycle.",
      ru: "Выездные сервисные заявки — статус, назначение, поиск и жизненный цикл.",
      az: "Sahə servis çağırışları — status, təyinat, axtarış və həyat dövrü.",
    },
    content: {
      en: lazy(() => import("./energy-service-calls/en")),
      ru: lazy(() => import("./energy-service-calls/ru")),
      az: lazy(() => import("./energy-service-calls/az")),
    },
  },
  "settings-overview": {
    title: {
      en: "Settings",
      ru: "Настройки",
      az: "Tənzimləmələr",
    },
    subtitle: {
      en: "Your launcher into every configuration area — and the Dashboard Settings card that shows or hides home-screen widgets for the whole organization.",
      ru: "Запускатель во все разделы настройки — и карточка «Настройки дашборда», которая показывает или скрывает виджеты главного экрана для всей организации.",
      az: "Bütün konfiqurasiya sahələrinə başlanğıc nöqtəniz — və əsas ekran vidjetlərini bütün təşkilat üçün göstərən və ya gizlədən «Dashboard Tənzimləmələri» kartı.",
    },
    content: {
      en: lazy(() => import("./settings-overview/en")),
      ru: lazy(() => import("./settings-overview/ru")),
      az: lazy(() => import("./settings-overview/az")),
    },
  },
  pipelines: {
    title: {
      en: "Pipelines & Stages",
      ru: "Воронки и стадии",
      az: "Huni və Mərhələlər",
    },
    subtitle: {
      en: "Build sales pipelines, order and configure their stages, and gate stage transitions with validation rules.",
      ru: "Создавайте воронки продаж, упорядочивайте и настраивайте их стадии и ограничивайте переходы правилами валидации.",
      az: "Satış hunilərini qurun, mərhələlərini sıralayıb konfiqurasiya edin və mərhələ keçidlərini doğrulama qaydaları ilə məhdudlaşdırın.",
    },
    content: {
      en: lazy(() => import("./pipelines/en")),
      ru: lazy(() => import("./pipelines/ru")),
      az: lazy(() => import("./pipelines/az")),
    },
  },
  "settings-workflows": {
    title: {
      en: "Workflows & Templates",
      ru: "Сценарии и шаблоны",
      az: "İş axınları və şablonlar",
    },
    subtitle: {
      en: "No-code automation: build when-then rules from scratch, or apply a ready-made template in one click.",
      ru: "Автоматизация без кода: собирайте правила «когда — тогда» с нуля или применяйте готовый шаблон в один клик.",
      az: "Kodsuz avtomatlaşdırma: «nə vaxt — onda» qaydalarını sıfırdan qurun və ya hazır şablonu bir kliklə tətbiq edin.",
    },
    content: {
      en: lazy(() => import("./settings-workflows/en")),
      ru: lazy(() => import("./settings-workflows/ru")),
      az: lazy(() => import("./settings-workflows/az")),
    },
  },
  "task-templates": {
    title: {
      en: "Task Templates",
      ru: "Шаблоны задач",
      az: "Tapşırıq şablonları",
    },
    subtitle: {
      en: "A reusable library under Settings that pre-fills the New Task form — title, priority, due offset, custom fields, and a checklist, with variables and team sharing.",
      ru: "Библиотека переиспользуемых заготовок в Настройках, которая предзаполняет форму новой задачи — заголовок, приоритет, смещение срока, кастомные поля и чек-лист, с переменными и общим доступом для команды.",
      az: "Tənzimləmələrdə yeni tapşırıq formasını əvvəlcədən dolduran təkrar istifadəli kitabxana — başlıq, prioritet, son tarix sürüşməsi, fərdi sahələr və yoxlama siyahısı, dəyişənlər və komanda paylaşımı ilə.",
    },
    content: {
      en: lazy(() => import("./task-templates/en")),
      ru: lazy(() => import("./task-templates/ru")),
      az: lazy(() => import("./task-templates/az")),
    },
  },
  users: {
    title: { en: "Users", ru: "Пользователи", az: "İstifadəçilər" },
    subtitle: {
      en: "Create accounts, assign roles and departments, set phone and 2FA, manage status.",
      ru: "Создавайте аккаунты, назначайте роли и отделы, настраивайте телефон и 2FA, ведите статус.",
      az: "Hesab yaradın, rol və şöbə təyin edin, telefon və 2FA tənzimləyin, statusu idarə edin.",
    },
    content: {
      en: lazy(() => import("./users/en")),
      ru: lazy(() => import("./users/ru")),
      az: lazy(() => import("./users/az")),
    },
  },
  "field-permissions": {
    title: { en: "Field Permissions", ru: "Разрешения полей", az: "Sahə icazələri" },
    subtitle: {
      en: "Per-role field matrix (Edit / View / Hidden) and record-sharing rules across roles.",
      ru: "Матрица полей по ролям (Редактирование / Просмотр / Скрыто) и правила доступа между ролями.",
      az: "Rol üzrə sahə matrisi (Redaktə / Görünür / Gizli) və rollar arası qeyd paylaşma qaydaları.",
    },
    content: {
      en: lazy(() => import("./field-permissions/en")),
      ru: lazy(() => import("./field-permissions/ru")),
      az: lazy(() => import("./field-permissions/az")),
    },
  },
  roles: {
    title: { en: "Roles & Permissions", ru: "Роли и разрешения", az: "Rollar və icazələr" },
    subtitle: {
      en: "See what each built-in role can do; module access for one employee is set in Users.",
      ru: "Что может каждая встроенная роль; доступ к модулям для сотрудника задаётся в «Пользователях».",
      az: "Hər daxili rol nə edə bilər; əməkdaş üçün modullara giriş «İstifadəçilər»də təyin olunur.",
    },
    content: {
      en: lazy(() => import("./roles/en")),
      ru: lazy(() => import("./roles/ru")),
      az: lazy(() => import("./roles/az")),
    },
  },
  "org-settings": {
    title: { en: "Organization Settings", ru: "Настройки организации", az: "Təşkilat parametrləri" },
    subtitle: {
      en: "Update the company name and logo, and view your plan and limits.",
      ru: "Обновите название и логотип компании, посмотрите тариф и лимиты.",
      az: "Şirkət adını və loqonu yeniləyin, tarif planını və limitləri görün.",
    },
    content: {
      en: lazy(() => import("./org-settings/en")),
      ru: lazy(() => import("./org-settings/ru")),
      az: lazy(() => import("./org-settings/az")),
    },
  },
  "security-settings": {
    title: { en: "Security settings", ru: "Настройки безопасности", az: "Təhlükəsizlik parametrləri" },
    subtitle: {
      en: "2FA (authenticator and SMS), login methods, linked accounts, and API keys.",
      ru: "2FA (authenticator и SMS), способы входа, привязанные аккаунты и API-ключи.",
      az: "2FA (authenticator və SMS), giriş üsulları, bağlı hesablar və API açarları.",
    },
    content: {
      en: lazy(() => import("./security-settings/en")),
      ru: lazy(() => import("./security-settings/ru")),
      az: lazy(() => import("./security-settings/az")),
    },
  },
  "audit-log": {
    title: { en: "Audit Log", ru: "Журнал аудита", az: "Audit Jurnalı" },
    subtitle: {
      en: "Browse, search and sort the read-only activity table.",
      ru: "Просмотр, поиск и сортировка журнала активности (только для чтения).",
      az: "Yalnız-oxunan fəaliyyət cədvəlinə baxış, axtarış və sıralama.",
    },
    content: {
      en: lazy(() => import("./audit-log/en")),
      ru: lazy(() => import("./audit-log/ru")),
      az: lazy(() => import("./audit-log/az")),
    },
  },
  "portal-users": {
    title: { en: "Portal Users", ru: "Пользователи портала", az: "Portal İstifadəçiləri" },
    subtitle: {
      en: "Manage client-portal access: enable/disable sign-in, reset passwords, clear chat, remove contacts.",
      ru: "Управляйте доступом к клиентскому порталу: вход, сброс паролей, очистка чата, удаление контактов.",
      az: "Müştəri portalına girişi idarə edin: girişi aç/bağla, şifrə sıfırla, söhbəti təmizlə, kontakt çıxar.",
    },
    content: {
      en: lazy(() => import("./portal-users/en")),
      ru: lazy(() => import("./portal-users/ru")),
      az: lazy(() => import("./portal-users/az")),
    },
  },
  smtp: {
    title: {
      en: "Company mail (address, domain records, check)",
      ru: "Почта компании (адрес, записи домена, проверка)",
      az: "Şirkət poçtu (ünvan, domen qeydləri, yoxlama)",
    },
    subtitle: {
      en: "Campaigns and letters to customers leave from an address on your company's domain. Connect it in three steps: the address, three DNS records, the check.",
      ru: "Рассылки и письма клиентам уходят с адреса на домене компании. Подключение в три шага: адрес, три записи DNS, проверка.",
      az: "Göndərişlər və müştərilərə məktublar şirkətin domenindəki ünvandan gedir. Üç addımda qoşulur: ünvan, üç DNS qeydi, yoxlama.",
    },
    content: {
      en: lazy(() => import("./smtp/en")),
      ru: lazy(() => import("./smtp/ru")),
      az: lazy(() => import("./smtp/az")),
    },
  },
  "custom-fields": {
    title: { en: "Custom Fields", ru: "Пользовательские поля", az: "Xüsusi sahələr" },
    subtitle: {
      en: "Create, edit and delete your own fields on CRM objects (Contact, Deal, Lead, Company).",
      ru: "Создавайте, редактируйте и удаляйте свои поля на объектах CRM (Контакт, Сделка, Лид, Компания).",
      az: "CRM obyektlərinə (Kontakt, Sövdə, Lid, Şirkət) öz sahələrinizi yaradın, redaktə edin və silin.",
    },
    content: {
      en: lazy(() => import("./custom-fields/en")),
      ru: lazy(() => import("./custom-fields/ru")),
      az: lazy(() => import("./custom-fields/az")),
    },
  },
  "lead-rules": {
    title: { en: "Lead distribution", ru: "Распределение лидов", az: "Lidlərin bölüşdürülməsi" },
    subtitle: {
      en: "Route leads to team members automatically by conditions or round-robin.",
      ru: "Направляйте лиды сотрудникам автоматически по условиям или по очереди.",
      az: "Lidləri şərtlərə və ya növbəyə (round-robin) görə avtomatik komanda üzvlərinə yönləndirin.",
    },
    content: {
      en: lazy(() => import("./lead-rules/en")),
      ru: lazy(() => import("./lead-rules/ru")),
      az: lazy(() => import("./lead-rules/az")),
    },
  },
  "message-snippets": {
    title: { en: "Saved replies", ru: "Готовые ответы", az: "Hazır cavablar" },
    subtitle: {
      en: "Answers you send often: type / in a conversation and pick one.",
      ru: "Частые ответы клиентам: наберите / в переписке и выберите нужный.",
      az: "Tez-tez yazılan cavablar: yazışmada / yazın və lazım olanı seçin.",
    },
    content: {
      en: lazy(() => import("./message-snippets/en")),
      ru: lazy(() => import("./message-snippets/ru")),
      az: lazy(() => import("./message-snippets/az")),
    },
  },
  "web-to-lead": {
    title: { en: "Website lead form", ru: "Форма лида на сайт", az: "Saytdan lid forması" },
    subtitle: {
      en: "Generate and embed a lead-capture form for your website.",
      ru: "Сгенерируйте и встройте форму захвата лидов для вашего сайта.",
      az: "Saytınız üçün lid toplama forması kodu yaradın və yerləşdirin.",
    },
    content: {
      en: lazy(() => import("./web-to-lead/en")),
      ru: lazy(() => import("./web-to-lead/ru")),
      az: lazy(() => import("./web-to-lead/az")),
    },
  },
  "intake-forms": {
    title: { en: "Contract Intake Forms", ru: "Формы запроса договоров", az: "Müqavilə sorğu formaları" },
    subtitle: {
      en: "Build intake forms with questions, contract-field mapping, and default approval stages.",
      ru: "Создавайте формы запроса с вопросами, привязкой к полям договора и этапами согласования.",
      az: "Suallar, müqavilə sahəsinə bağlama və standart təsdiq mərhələləri olan sorğu formaları qurun.",
    },
    content: {
      en: lazy(() => import("./intake-forms/en")),
      ru: lazy(() => import("./intake-forms/ru")),
      az: lazy(() => import("./intake-forms/az")),
    },
  },
  forms: {
    title: { en: "Forms", ru: "Формы", az: "Formalar" },
    subtitle: {
      en: "Create standalone forms with a public URL, track status and stats, and share them.",
      ru: "Создавайте самостоятельные формы с публичным URL, отслеживайте статус и статистику.",
      az: "Açıq URL-li müstəqil formalar yaradın, statusunu və statistikasını izləyin və paylaşın.",
    },
    content: {
      en: lazy(() => import("./forms/en")),
      ru: lazy(() => import("./forms/ru")),
      az: lazy(() => import("./forms/az")),
    },
  },
  offers: {
    title: { en: "Offers", ru: "Предложения", az: "Təkliflər" },
    subtitle: {
      en: "Build a commercial offer, compute line items/currency/VAT/discount, and track it by status.",
      ru: "Соберите коммерческое предложение, посчитайте позиции/валюту/НДС/скидку и отслеживайте по статусу.",
      az: "Kommersiya təklifi yaradın, mövqe/valyuta/ƏDV/endirimi hesablayın və statusa görə izləyin.",
    },
    content: {
      en: lazy(() => import("./offers/en")),
      ru: lazy(() => import("./offers/ru")),
      az: lazy(() => import("./offers/az")),
    },
  },
  billing: {
    title: { en: "Billing", ru: "Биллинг", az: "Hesablaşma" },
    subtitle: {
      en: "The landing page for plans, invoices and payment methods.",
      ru: "Точка входа для тарифов, счетов и методов оплаты.",
      az: "Tariflər, fakturalar və ödəniş üsulları üçün giriş səhifəsi.",
    },
    content: {
      en: lazy(() => import("./billing/en")),
      ru: lazy(() => import("./billing/ru")),
      az: lazy(() => import("./billing/az")),
    },
  },
  "approval-rules": {
    title: { en: "Approval Routing Rules", ru: "Правила маршрутизации согласований", az: "Təsdiq Marşrutu Qaydaları" },
    subtitle: {
      en: "Rules that conditionally add or skip approval-chain stages by contract attributes.",
      ru: "Правила, условно добавляющие или пропускающие этапы согласования по атрибутам договора.",
      az: "Müqavilə atributlarına görə təsdiq mərhələsini şərti əlavə edən/atlayan qaydalar.",
    },
    content: {
      en: lazy(() => import("./approval-rules/en")),
      ru: lazy(() => import("./approval-rules/ru")),
      az: lazy(() => import("./approval-rules/az")),
    },
  },
  "approval-delegates": {
    title: { en: "Who approves for me", ru: "Кто согласует за меня", az: "Mən olmayanda kim razılaşdırır" },
    subtitle: {
      en: "Route your contract approvals to a trusted colleague while out of office.",
      ru: "Перенаправьте согласования договоров доверенному коллеге на время отсутствия.",
      az: "İşdə olmadıqda müqavilə təsdiqlərini etibarlı həmkara yönləndirin.",
    },
    content: {
      en: lazy(() => import("./approval-delegates/en")),
      ru: lazy(() => import("./approval-delegates/ru")),
      az: lazy(() => import("./approval-delegates/az")),
    },
  },
  "sla-policies": {
    title: { en: "Response times (SLA)", ru: "Сроки ответа (SLA)", az: "Cavab müddətləri (SLA)" },
    subtitle: {
      en: "Set response and resolution time targets for tickets, split by priority.",
      ru: "Задайте целевые сроки ответа и решения для тикетов, разделив по приоритету.",
      az: "Biletlər üçün cavab və həll müddəti hədəfləri qurun, prioritetə görə bölün.",
    },
    content: {
      en: lazy(() => import("./sla-policies/en")),
      ru: lazy(() => import("./sla-policies/ru")),
      az: lazy(() => import("./sla-policies/az")),
    },
  },
  channels: {
    title: { en: "Channels", ru: "Каналы", az: "Kanallar" },
    subtitle: {
      en: "Connect messaging channels: Email, Telegram, WhatsApp Business messages, SMS, social. Regular phone providers live in VoIP; WhatsApp Business Calling is prepared from the Channels checklist and uses the WhatsApp API credentials.",
      ru: "Подключайте каналы сообщений: Email, Telegram, WhatsApp Business сообщения, SMS, соцсети. Обычные телефонные провайдеры живут в VoIP; WhatsApp Business Calling готовится через чеклист в Каналах и использует WhatsApp API credentials.",
      az: "Mesaj kanallarını qoşun: E-poçt, Telegram, WhatsApp Business mesajları, SMS, sosial. Adi telefon provayderləri VoIP-dədir; WhatsApp Business Calling Kanallardakı checklist ilə hazırlanır və WhatsApp API credentials istifadə edir.",
    },
    content: {
      en: lazy(() => import("./channels/en")),
      ru: lazy(() => import("./channels/ru")),
      az: lazy(() => import("./channels/az")),
    },
  },
  "web-chat-settings": {
    title: { en: "Website chat", ru: "Чат на сайте", az: "Saytda çat" },
    subtitle: {
      en: "Enable the widget, copy the embed snippet, and tune appearance, behavior, hours, origins.",
      ru: "Включите виджет, скопируйте код встраивания и настройте вид, поведение, часы, домены.",
      az: "Vidceti aktivləşdirin, əlavə kodunu kopyalayın, görünüş, davranış, saatlar və mənbələri tənzimləyin.",
    },
    content: {
      en: lazy(() => import("./web-chat-settings/en")),
      ru: lazy(() => import("./web-chat-settings/ru")),
      az: lazy(() => import("./web-chat-settings/az")),
    },
  },
  "notification-settings": {
    title: { en: "Notification Preferences", ru: "Настройки уведомлений", az: "Bildiriş tənzimləmələri" },
    subtitle: {
      en: "Turn browser/in-app popups on or off per module and tune individual notification kinds.",
      ru: "Включайте/выключайте всплывающие уведомления по модулю и настраивайте отдельные типы.",
      az: "Modullar üzrə brauzer/tətbiq bildirişlərini aç/söndür və ayrı-ayrı növləri tənzimlə.",
    },
    content: {
      en: lazy(() => import("./notification-settings/en")),
      ru: lazy(() => import("./notification-settings/ru")),
      az: lazy(() => import("./notification-settings/az")),
    },
  },
  "custom-domains": {
    title: { en: "Custom Domains", ru: "Пользовательские домены", az: "Xüsusi Domenlər" },
    subtitle: {
      en: "Connect a domain, set the CNAME, verify DNS — so landing pages run on your branded domain.",
      ru: "Подключите домен, настройте CNAME, проверьте DNS — чтобы лендинги работали на вашем домене.",
      az: "Domen qoşun, CNAME qurun, DNS-i yoxlayın — açılış səhifələri öz brendli domeninizdə işləsin.",
    },
    content: {
      en: lazy(() => import("./custom-domains/en")),
      ru: lazy(() => import("./custom-domains/ru")),
      az: lazy(() => import("./custom-domains/az")),
    },
  },
  "email-settings-templates": {
    title: { en: "Email Templates", ru: "Email-шаблоны", az: "Email şablonları" },
    subtitle: {
      en: "Create and manage reusable email templates personalized with variables.",
      ru: "Создавайте и ведите многоразовые email-шаблоны с переменными.",
      az: "Dəyişənlərlə fərdiləşən təkrar istifadəli email şablonları yaradın və idarə edin.",
    },
    content: {
      en: lazy(() => import("./email-settings-templates/en")),
      ru: lazy(() => import("./email-settings-templates/ru")),
      az: lazy(() => import("./email-settings-templates/az")),
    },
  },
  escalation: {
    title: { en: "Who is told about a delay", ru: "Кому сообщать о просрочке", az: "Gecikəndə kimə xəbər verilir" },
    subtitle: {
      en: "Rules that auto-escalate tickets when SLA deadlines are breached.",
      ru: "Правила автоэскалации тикетов при нарушении сроков SLA.",
      az: "SLA müddətləri pozulduqda tiketləri avtomatik eskalə edən qaydalar.",
    },
    content: {
      en: lazy(() => import("./escalation/en")),
      ru: lazy(() => import("./escalation/ru")),
      az: lazy(() => import("./escalation/az")),
    },
  },
  "sales-forecast-settings": {
    title: { en: "Sales Forecast (Settings)", ru: "Прогноз продаж (Настройки)", az: "Satış Proqnozu (Tənzimləmələr)" },
    subtitle: {
      en: "Enter the monthly forecast per revenue service across a year, view with/without VAT, Excel.",
      ru: "Внесите помесячный прогноз по доходному сервису на год, смотрите с НДС и без, Excel.",
      az: "Hər gəlirli xidmət üzrə il boyu aylıq proqnozu daxil edin, ƏDV ilə/ƏDV-siz görün, Excel.",
    },
    content: {
      en: lazy(() => import("./sales-forecast-settings/en")),
      ru: lazy(() => import("./sales-forecast-settings/ru")),
      az: lazy(() => import("./sales-forecast-settings/az")),
    },
  },
  "settings-leaderboard": {
    title: { en: "KPI Arena Configuration", ru: "Настройка KPI Arena", az: "KPI Arena tənzimləməsi" },
    subtitle: {
      en: "Tune MTM weights and status thresholds with a live preview.",
      ru: "Настройте веса MTM и пороги статусов с живым просмотром.",
      az: "MTM çəkilərini və status həddlərini canlı önizləmə ilə tənzimləyin.",
    },
    content: {
      en: lazy(() => import("./settings-leaderboard/en")),
      ru: lazy(() => import("./settings-leaderboard/ru")),
      az: lazy(() => import("./settings-leaderboard/az")),
    },
  },
  boards: {
    title: { en: "Boards", ru: "Доски", az: "Lövhələr" },
    subtitle: {
      en: "Split team work into Kanban boards and manage access and columns.",
      ru: "Разбейте работу на канбан-доски и управляйте доступом и колонками.",
      az: "Komanda işini Kanban lövhələrinə bölün, giriş və sütunları idarə edin.",
    },
    content: {
      en: lazy(() => import("./boards/en")),
      ru: lazy(() => import("./boards/ru")),
      az: lazy(() => import("./boards/az")),
    },
  },
  cobrowse: {
    title: { en: "Cobrowse", ru: "Cobrowse", az: "Cobrowse" },
    subtitle: {
      en: "Create a session, send a join link, and watch the customer's screen live — Pause/Resume/End.",
      ru: "Создайте сессию, отправьте ссылку и смотрите экран клиента вживую — Pause/Resume/End.",
      az: "Sessiya yaradın, qoşulma linki göndərin və müştərinin ekranını canlı izləyin — Pause/Resume/End.",
    },
    content: {
      en: lazy(() => import("./cobrowse/en")),
      ru: lazy(() => import("./cobrowse/ru")),
      az: lazy(() => import("./cobrowse/az")),
    },
  },
  "lead-scoring": {
    title: { en: "Lead Scoring (Da Vinci)", ru: "Скоринг лидов (Da Vinci)", az: "Lid qiymətləndirmə (Da Vinci)" },
    subtitle: {
      en: "Score leads by points and A–F grade, find the hottest ones, and act from the list.",
      ru: "Оценивайте лидов по баллам и грейду A–F, находите горячих и действуйте из списка.",
      az: "Lidləri bal və A–F dərəcəsi üzrə qiymətləndirin, ən qaynarları tapın və siyahıdan hərəkət edin.",
    },
    content: {
      en: lazy(() => import("./lead-scoring/en")),
      ru: lazy(() => import("./lead-scoring/ru")),
      az: lazy(() => import("./lead-scoring/az")),
    },
  },
  leaderboard: {
    title: { en: "KPI Arena", ru: "KPI-арена", az: "KPI Arena" },
    subtitle: {
      en: "Who is reaching the target and who needs help: the race, the bubbles and where each percent comes from.",
      ru: "Кто идёт к цели и кому нужна помощь: гонка, пузыри и откуда берётся каждый процент.",
      az: "Kim hədəfə çatır, kimə kömək lazımdır: yarış, qabarcıqlar və hər faizin haradan gəldiyi.",
    },
    content: {
      en: lazy(() => import("./leaderboard/en")),
      ru: lazy(() => import("./leaderboard/ru")),
      az: lazy(() => import("./leaderboard/az")),
    },
  },
  marketplace: {
    title: { en: "LeadDrive capabilities", ru: "Возможности LeadDrive", az: "LeadDrive imkanları" },
    subtitle: {
      en: "Explore available modules and open their existing settings.",
      ru: "Посмотрите доступные модули и откройте существующие настройки.",
      az: "Əlçatan modullara baxın və mövcud parametrləri açın.",
    },
    content: {
      en: lazy(() => import("./marketplace/en")),
      ru: lazy(() => import("./marketplace/ru")),
      az: lazy(() => import("./marketplace/az")),
    },
  },
  profile: {
    title: { en: "My Profile", ru: "Мой профиль", az: "Profilim" },
    subtitle: {
      en: "Your personal cabinet: avatar, password, 2FA, language & time zone, theme and sign-in history.",
      ru: "Личный кабинет: аватар, пароль, 2FA, язык и часовой пояс, тема и история входов.",
      az: "Şəxsi kabinet: avatar, şifrə, 2FA, dil və saat qurşağı, tema və daxilolma tarixçəsi.",
    },
    content: {
      en: lazy(() => import("./profile/en")),
      ru: lazy(() => import("./profile/ru")),
      az: lazy(() => import("./profile/az")),
    },
  },
  "invoice-create": {
    title: { en: "Create Invoice", ru: "Создать счёт", az: "Hesab-faktura yarat" },
    subtitle: {
      en: "Three questions: for whom, what for, by when — then check and send.",
      ru: "Три вопроса: кому, за что, до какого дня — и отправить.",
      az: "Üç sual: kimə, nəyə görə, nə vaxta qədər — sonra yoxlayıb göndərin.",
    },
    content: {
      en: lazy(() => import("./invoice-create/en")),
      ru: lazy(() => import("./invoice-create/ru")),
      az: lazy(() => import("./invoice-create/az")),
    },
  },
  "invoice-whatsapp": {
    title: { en: "WhatsApp reminders of payment", ru: "Напоминания об оплате в WhatsApp", az: "WhatsApp ilə ödəniş xatırlatmaları" },
    subtitle: {
      en: "The CRM reminds a customer from the company's own number and waits for you once they answer.",
      ru: "CRM сама напоминает клиенту с номера компании, а после его ответа ждёт вас.",
      az: "CRM müştəriyə şirkətin nömrəsindən özü xatırladır, cavab gələndə sizi gözləyir.",
    },
    content: {
      en: lazy(() => import("./invoice-whatsapp/en")),
      ru: lazy(() => import("./invoice-whatsapp/ru")),
      az: lazy(() => import("./invoice-whatsapp/az")),
    },
  },
  "invoices-recurring": {
    title: { en: "Recurring Invoices", ru: "Повторяющиеся счета", az: "Təkrarlanan hesab-fakturalar" },
    subtitle: {
      en: "Set rules that auto-generate and email invoices on a fixed cadence.",
      ru: "Настройте правила автогенерации и отправки счетов с фиксированной периодичностью.",
      az: "Sabit dövriyyə ilə hesab-fakturaları avtomatik hazırlayan və göndərən qaydalar qurun.",
    },
    content: {
      en: lazy(() => import("./invoices-recurring/en")),
      ru: lazy(() => import("./invoices-recurring/ru")),
      az: lazy(() => import("./invoices-recurring/az")),
    },
  },
  "invoices-reconcile": {
    title: { en: "Statements of account", ru: "Сверка с клиентами", az: "Müştərilərlə üzləşmə" },
    subtitle: {
      en: "Do customers see the same debt? Send everybody the statement, get their answer by a link and find the difference.",
      ru: "Видят ли клиенты тот же долг? Отправьте всем акт, получите ответ по ссылке и найдите разницу.",
      az: "Müştərilər eyni borcu görürmü? Hamıya akt göndərin, linkdə cavab alın və fərqi tapın.",
    },
    content: {
      en: lazy(() => import("./invoices-reconcile/en")),
      ru: lazy(() => import("./invoices-reconcile/ru")),
      az: lazy(() => import("./invoices-reconcile/az")),
    },
  },
  "complaint-new": {
    title: { en: "New complaint / suggestion", ru: "Новая жалоба / предложение", az: "Yeni şikayət / təklif" },
    subtitle: {
      en: "Log a customer request, use AI to suggest department and risk, then save.",
      ru: "Зарегистрируйте обращение, предложите отдел и риск через AI, сохраните.",
      az: "Müştəri müraciətini qeyd edin, AI ilə şöbə və riski təklif edin və yadda saxlayın.",
    },
    content: {
      en: lazy(() => import("./complaint-new/en")),
      ru: lazy(() => import("./complaint-new/ru")),
      az: lazy(() => import("./complaint-new/az")),
    },
  },
  "complaints-import": {
    title: { en: "Import complaints register (xlsx)", ru: "Импорт реестра жалоб (xlsx)", az: "Şikayətlər reyestrinin idxalı (xlsx)" },
    subtitle: {
      en: "Drag-and-drop the Excel complaints register, review the preview, and bulk-import.",
      ru: "Перетащите Excel-реестр жалоб, проверьте предпросмотр и массово импортируйте.",
      az: "Excel şikayət reyestrini sürüşdür-burax ilə yükləyin, ön baxışı yoxlayın və kütləvi idxal edin.",
    },
    content: {
      en: lazy(() => import("./complaints-import/en")),
      ru: lazy(() => import("./complaints-import/ru")),
      az: lazy(() => import("./complaints-import/az")),
    },
  },
  "whatsapp-channel": {
    title: { en: "WhatsApp Business channel", ru: "Канал WhatsApp Business", az: "WhatsApp Business kanalı" },
    subtitle: {
      en: "Verify WhatsApp Business messaging, wire the webhook, sync templates from Meta, map notifications. WhatsApp Business Calling uses the same Meta app and number, then needs the separate calls-event checklist in Channels.",
      ru: "Проверьте WhatsApp Business сообщения, подключите webhook, синхронизируйте шаблоны из Meta, настройте уведомления. WhatsApp Business Calling использует тот же Meta app и номер, затем требует отдельный чеклист calls events в Каналах.",
      az: "WhatsApp Business mesajlarını yoxlayın, webhook-u qoşun, Meta şablonlarını sinxronlaşdırın, bildirişləri təyin edin. WhatsApp Business Calling eyni Meta app və nömrədən istifadə edir, sonra Kanallarda ayrıca calls events checklist tələb edir.",
    },
    content: {
      en: lazy(() => import("./whatsapp-channel/en")),
      ru: lazy(() => import("./whatsapp-channel/ru")),
      az: lazy(() => import("./whatsapp-channel/az")),
    },
  },
  "board-view": {
    title: { en: "Kanban board", ru: "Канбан-доска", az: "Kanban lövhəsi" },
    subtitle: {
      en: "Manage tasks across columns with drag-and-drop, filter, create tasks, and view reports.",
      ru: "Управляйте задачами по колонкам перетаскиванием, фильтруйте, создавайте задачи, смотрите отчёты.",
      az: "Tapşırıqları sütunlar üzrə sürüklə-burax ilə idarə et, filtrlə, yarat və hesabatlara bax.",
    },
    content: {
      en: lazy(() => import("./board-view/en")),
      ru: lazy(() => import("./board-view/ru")),
      az: lazy(() => import("./board-view/az")),
    },
  },
  "board-settings": {
    title: { en: "Board configuration", ru: "Конфигурация доски", az: "Lövhə konfiqurasiyası" },
    subtitle: {
      en: "Set a board's columns (statuses), task/event types, custom fields, and table-view columns.",
      ru: "Настройте колонки доски (статусы), типы задач/событий, доп. поля и колонки таблицы.",
      az: "Lövhənin sütunlarını (statuslar), tapşırıq/event tiplərini, sahələri və cədvəl sütunlarını qurun.",
    },
    content: {
      en: lazy(() => import("./board-settings/en")),
      ru: lazy(() => import("./board-settings/ru")),
      az: lazy(() => import("./board-settings/az")),
    },
  },
  "lead-detail": {
    title: { en: "Lead Detail", ru: "Карточка лида", az: "Lid kartı" },
    subtitle: {
      en: "What to do with a lead now, how to write down a call, and when to turn it into a deal.",
      ru: "Что сделать с лидом сейчас, как записать звонок и когда превратить его в сделку.",
      az: "Lidlə indi nə etmək, zəngi necə yazmaq və onu nə vaxt sövdələşməyə çevirmək.",
    },
    content: {
      en: lazy(() => import("./lead-detail/en")),
      ru: lazy(() => import("./lead-detail/ru")),
      az: lazy(() => import("./lead-detail/az")),
    },
  },
  "deal-detail": {
    title: { en: "Deal Detail", ru: "Карточка сделки", az: "Sövdə kartı" },
    subtitle: {
      en: "Work a deal: move stages, track amount and close date, log activity and related records.",
      ru: "Ведите сделку: меняйте этапы, отслеживайте сумму и дату закрытия, фиксируйте активность.",
      az: "Sövdəni idarə et: mərhələləri dəyiş, məbləğ və bağlanma tarixini izlə, fəaliyyət qeyd et.",
    },
    content: {
      en: lazy(() => import("./deal-detail/en")),
      ru: lazy(() => import("./deal-detail/ru")),
      az: lazy(() => import("./deal-detail/az")),
    },
  },
  "contact-detail": {
    title: { en: "Contact Detail", ru: "Карточка контакта", az: "Kontakt kartı" },
    subtitle: {
      en: "Open a contact, view its company/deals/activity, edit fields, and start communication.",
      ru: "Откройте контакт, смотрите компанию/сделки/активность, редактируйте поля и начинайте общение.",
      az: "Kontaktı açın, şirkət/sövdə/fəaliyyətini görün, sahələri redaktə edin və ünsiyyətə başlayın.",
    },
    content: {
      en: lazy(() => import("./contact-detail/en")),
      ru: lazy(() => import("./contact-detail/ru")),
      az: lazy(() => import("./contact-detail/az")),
    },
  },
  "company-detail": {
    title: { en: "Company Detail", ru: "Карточка компании", az: "Şirkət kartı" },
    subtitle: {
      en: "Open a company, view its contacts/deals/contracts, edit details, and track activity.",
      ru: "Откройте компанию, смотрите контакты/сделки/договоры, редактируйте данные и активность.",
      az: "Şirkəti açın, kontakt/sövdə/müqavilələrini görün, məlumatları redaktə edin və fəaliyyəti izləyin.",
    },
    content: {
      en: lazy(() => import("./company-detail/en")),
      ru: lazy(() => import("./company-detail/ru")),
      az: lazy(() => import("./company-detail/az")),
    },
  },
  "contacts-list": {
    title: { en: "Contacts List", ru: "Список контактов", az: "Kontaktlar siyahısı" },
    subtitle: {
      en: "Browse, search, filter and bulk-act on contacts; pick columns and open any record.",
      ru: "Просматривайте, ищите, фильтруйте и массово действуйте с контактами; выбирайте колонки.",
      az: "Kontaktları nəzərdən keçirin, axtarın, filtrləyin və kütləvi əməliyyat edin; sütunları seçin.",
    },
    content: {
      en: lazy(() => import("./contacts-list/en")),
      ru: lazy(() => import("./contacts-list/ru")),
      az: lazy(() => import("./contacts-list/az")),
    },
  },
  "campaign-detail": {
    title: { en: "Campaign Detail", ru: "Карточка кампании", az: "Kampaniya kartı" },
    subtitle: {
      en: "Open a campaign: review audience and content, send or schedule, and read the results.",
      ru: "Откройте кампанию: проверьте аудиторию и контент, отправьте или запланируйте, читайте результаты.",
      az: "Kampaniyanı açın: auditoriya və məzmunu yoxlayın, göndərin və ya planlayın və nəticələri oxuyun.",
    },
    content: {
      en: lazy(() => import("./campaign-detail/en")),
      ru: lazy(() => import("./campaign-detail/ru")),
      az: lazy(() => import("./campaign-detail/az")),
    },
  },
  "ticket-detail": {
    title: { en: "Ticket Detail", ru: "Карточка тикета", az: "Tiket kartı" },
    subtitle: {
      en: "Work a ticket: reply, change status/priority/assignee, and track the SLA and history.",
      ru: "Ведите тикет: отвечайте, меняйте статус/приоритет/исполнителя, следите за SLA и историей.",
      az: "Tiketi idarə et: cavab ver, status/prioritet/icraçını dəyiş və SLA və tarixçəni izlə.",
    },
    content: {
      en: lazy(() => import("./ticket-detail/en")),
      ru: lazy(() => import("./ticket-detail/ru")),
      az: lazy(() => import("./ticket-detail/az")),
    },
  },
  "contract-detail": {
    title: { en: "Contract Detail", ru: "Карточка договора", az: "Müqavilə kartı" },
    subtitle: {
      en: "Open a contract: read its terms and status, submit for approval, and track the lifecycle.",
      ru: "Откройте договор: читайте условия и статус, отправляйте на согласование, следите за жизненным циклом.",
      az: "Müqaviləni açın: şərtlər və statusu oxuyun, təsdiqə göndərin və həyat dövrünü izləyin.",
    },
    content: {
      en: lazy(() => import("./contract-detail/en")),
      ru: lazy(() => import("./contract-detail/ru")),
      az: lazy(() => import("./contract-detail/az")),
    },
  },
  "invoice-detail": {
    title: { en: "Invoice detail", ru: "Карточка счёта", az: "Hesab-faktura kartı" },
    subtitle: {
      en: "Send the invoice, record a payment, let the CRM remind by itself.",
      ru: "Отправьте счёт, запишите оплату, включите напоминания CRM.",
      az: "Hesabı göndərin, ödənişi yazın, CRM-in xatırlatmasını yandırın.",
    },
    content: {
      en: lazy(() => import("./invoice-detail/en")),
      ru: lazy(() => import("./invoice-detail/ru")),
      az: lazy(() => import("./invoice-detail/az")),
    },
  },
  "offer-detail": {
    title: { en: "Offer record", ru: "Карточка предложения", az: "Təklif kartı" },
    subtitle: {
      en: "Open an offer, send it, get a PDF, and convert it to an invoice once approved.",
      ru: "Откройте предложение, отправьте его, получите PDF и преобразуйте в счёт после утверждения.",
      az: "Bir təklifi açın, göndərin, PDF alın və təsdiqlənəndən sonra hesab-fakturaya çevirin.",
    },
    content: {
      en: lazy(() => import("./offer-detail/en")),
      ru: lazy(() => import("./offer-detail/ru")),
      az: lazy(() => import("./offer-detail/az")),
    },
  },
  "product-detail": {
    title: { en: "Product detail", ru: "Карточка продукта", az: "Məhsul kartı" },
    subtitle: {
      en: "Review, edit and delete a single product or service.",
      ru: "Просмотр, редактирование и удаление одного продукта или услуги.",
      az: "Bir məhsul və ya xidmətə baxın, redaktə edin və silin.",
    },
    content: {
      en: lazy(() => import("./product-detail/en")),
      ru: lazy(() => import("./product-detail/ru")),
      az: lazy(() => import("./product-detail/az")),
    },
  },
  "project-detail": {
    title: { en: "Project detail", ru: "Карточка проекта", az: "Layihə kartı" },
    subtitle: {
      en: "Manage tasks, milestones, the team and budget on one screen.",
      ru: "Управляйте задачами, этапами, командой и бюджетом на одном экране.",
      az: "Tapşırıqları, mərhələləri, komandanı və büdcəni bir ekranda idarə edin.",
    },
    content: {
      en: lazy(() => import("./project-detail/en")),
      ru: lazy(() => import("./project-detail/ru")),
      az: lazy(() => import("./project-detail/az")),
    },
  },
  "event-detail": {
    title: { en: "Event detail", ru: "Детали мероприятия", az: "Tədbir detalları" },
    subtitle: {
      en: "Manage status, add participants and send invitations, track budget and metrics.",
      ru: "Управляйте статусом, добавляйте участников и приглашения, следите за бюджетом и показателями.",
      az: "Statusu idarə edin, iştirakçı əlavə edin və dəvətnamə göndərin, büdcə və göstəriciləri izləyin.",
    },
    content: {
      en: lazy(() => import("./event-detail/en")),
      ru: lazy(() => import("./event-detail/ru")),
      az: lazy(() => import("./event-detail/az")),
    },
  },
  "survey-detail": {
    title: { en: "Survey detail page", ru: "Страница опроса", az: "Sorğu səhifəsi" },
    subtitle: {
      en: "Who is unhappy and waits for a call, what the answers speak about, and reminding those who have not answered.",
      ru: "Кто недоволен и ждёт звонка, о чём говорят ответы и как напомнить тем, кто не ответил.",
      az: "Kim narazıdır və zəng gözləyir, cavablar nədən danışır, cavab verməyənlərə necə xatırlatmaq olar.",
    },
    content: {
      en: lazy(() => import("./survey-detail/en")),
      ru: lazy(() => import("./survey-detail/ru")),
      az: lazy(() => import("./survey-detail/az")),
    },
  },
  "kb-article-detail": {
    title: { en: "Knowledge Base — Article detail", ru: "База знаний — Детали статьи", az: "Bilik bazası — Məqalə detalı" },
    subtitle: {
      en: "Read, edit, switch published/draft status, or delete an article.",
      ru: "Прочитайте, отредактируйте, переключите статус опубликовано/черновик или удалите статью.",
      az: "Məqaləni oxuyun, redaktə edin, nəşr/qaralama statusunu dəyişin və ya silin.",
    },
    content: {
      en: lazy(() => import("./kb-article-detail/en")),
      ru: lazy(() => import("./kb-article-detail/ru")),
      az: lazy(() => import("./kb-article-detail/az")),
    },
  },
  "loyalty-account-detail": {
    title: { en: "Loyalty account detail", ru: "Карточка счёта лояльности", az: "Loyallıq hesabı detalları" },
    subtitle: {
      en: "Review a member's points balance, manually credit or redeem points, track history.",
      ru: "Просмотр баланса баллов участника, ручное начисление или списание баллов, история транзакций.",
      az: "Üzvün bal balansına baxın, əl ilə bal yazın və ya silin və əməliyyat tarixçəsini izləyin.",
    },
    content: {
      en: lazy(() => import("./loyalty-account-detail/en")),
      ru: lazy(() => import("./loyalty-account-detail/ru")),
      az: lazy(() => import("./loyalty-account-detail/az")),
    },
  },
  "energy-customer-detail": {
    title: { en: "Energy customer detail", ru: "Карточка клиента (энергетика)", az: "Kommunal müştəri kartı" },
    subtitle: {
      en: "See one utility customer's full picture — account, service address, meters and service calls.",
      ru: "Полная картина по одному коммунальному клиенту — счёт, адрес, счётчики и сервисные заявки.",
      az: "Bir kommunal müştərinin tam mənzərəsi — hesab, xidmət ünvanı, sayğaclar və xidmət müraciətləri.",
    },
    content: {
      en: lazy(() => import("./energy-customer-detail/en")),
      ru: lazy(() => import("./energy-customer-detail/ru")),
      az: lazy(() => import("./energy-customer-detail/az")),
    },
  },
  "health-patient-detail": {
    title: { en: "Patient detail", ru: "Карточка пациента", az: "Pasiyent kartı" },
    subtitle: {
      en: "Open a patient record: demographics, encounters, care plans and related history.",
      ru: "Откройте карточку пациента: данные, обращения, планы ухода и связанная история.",
      az: "Pasiyent kartını açın: məlumatlar, müraciətlər, baxım planları və əlaqəli tarixçə.",
    },
    content: {
      en: lazy(() => import("./health-patient-detail/en")),
      ru: lazy(() => import("./health-patient-detail/ru")),
      az: lazy(() => import("./health-patient-detail/az")),
    },
  },
  "insurance-holder-detail": {
    title: { en: "Policy holder detail", ru: "Карточка страхователя", az: "Sığortalı kartı" },
    subtitle: {
      en: "Open a policy holder: their policies, claims, beneficiaries and contact details.",
      ru: "Откройте страхователя: его полисы, претензии, выгодоприобретатели и контакты.",
      az: "Sığortalını açın: polislər, tələblər, benefisiarlar və əlaqə məlumatları.",
    },
    content: {
      en: lazy(() => import("./insurance-holder-detail/en")),
      ru: lazy(() => import("./insurance-holder-detail/ru")),
      az: lazy(() => import("./insurance-holder-detail/az")),
    },
  },
  "media-subscriber-detail": {
    title: { en: "Subscriber detail", ru: "Карточка подписчика", az: "Abunəçi kartı" },
    subtitle: {
      en: "Open a media subscriber: their subscription, content access and ad-campaign links.",
      ru: "Откройте подписчика: подписка, доступ к контенту и связи с рекламными кампаниями.",
      az: "Media abunəçisini açın: abunə, məzmuna giriş və reklam kampaniyası bağlantıları.",
    },
    content: {
      en: lazy(() => import("./media-subscriber-detail/en")),
      ru: lazy(() => import("./media-subscriber-detail/ru")),
      az: lazy(() => import("./media-subscriber-detail/az")),
    },
  },
  "cobrowse-session-detail": {
    title: { en: "Manage a cobrowse session", ru: "Управление сессией cobrowse", az: "Cobrowse sessiyasını idarə et" },
    subtitle: {
      en: "Invite the customer, watch their screen live, pause, and end the session.",
      ru: "Пригласите клиента, смотрите его экран вживую, ставьте на паузу и завершайте сессию.",
      az: "Müştərini dəvət edin, ekranını canlı izləyin, fasilə verin və sessiyanı bitirin.",
    },
    content: {
      en: lazy(() => import("./cobrowse-session-detail/en")),
      ru: lazy(() => import("./cobrowse-session-detail/ru")),
      az: lazy(() => import("./cobrowse-session-detail/az")),
    },
  },
  "complaint-detail": {
    title: { en: "Complaint card", ru: "Карточка жалобы", az: "Şikayət kartı" },
    subtitle: {
      en: "Open one complaint record: change its status, review details and reply to the customer.",
      ru: "Откройте запись жалобы: измените статус, проверьте детали и ответьте клиенту.",
      az: "Bir şikayət qeydini açın: statusu dəyişin, məlumatları yoxlayın və müştəriyə cavab yazın.",
    },
    content: {
      en: lazy(() => import("./complaint-detail/en")),
      ru: lazy(() => import("./complaint-detail/ru")),
      az: lazy(() => import("./complaint-detail/az")),
    },
  },
  "contract-editor": {
    title: { en: "Contract body editor", ru: "Редактор тела договора", az: "Müqavilə mətn redaktoru" },
    subtitle: {
      en: "Write, format, fill in variables, and export the contract body to PDF — with autosave.",
      ru: "Пишите, форматируйте, заполняйте переменные и экспортируйте тело договора в PDF — с автосохранением.",
      az: "Müqavilə mətnini yazın, formatlayın, dəyişənləri doldurun və PDF ixrac edin — avtomatik saxlama ilə.",
    },
    content: {
      en: lazy(() => import("./contract-editor/en")),
      ru: lazy(() => import("./contract-editor/ru")),
      az: lazy(() => import("./contract-editor/az")),
    },
  },
  "form-detail": {
    title: { en: "Form editor", ru: "Редактор формы", az: "Forma redaktoru" },
    subtitle: {
      en: "Add fields, set metadata, save a draft, and publish a public lead-capture form.",
      ru: "Добавьте поля, настройте метаданные, сохраните черновик и опубликуйте публичную форму.",
      az: "Sahələri əlavə edin, metaməlumatı tənzimləyin, qaralama saxlayın və ictimai formanı dərc edin.",
    },
    content: {
      en: lazy(() => import("./form-detail/en")),
      ru: lazy(() => import("./form-detail/ru")),
      az: lazy(() => import("./form-detail/az")),
    },
  },
  "invoice-edit": {
    title: { en: "Edit an invoice", ru: "Редактирование счёта", az: "Hesab-fakturanı redaktə et" },
    subtitle: {
      en: "Change an existing invoice's client, line items, details and totals, then save.",
      ru: "Измените у существующего счёта клиента, позиции, детали и итоги, затем сохраните.",
      az: "Mövcud hesab-fakturanın müştərisini, mövqelərini, detallarını və yekununu dəyişib saxlayın.",
    },
    content: {
      en: lazy(() => import("./invoice-edit/en")),
      ru: lazy(() => import("./invoice-edit/ru")),
      az: lazy(() => import("./invoice-edit/az")),
    },
  },
  quotas: {
    title: { en: "Sales targets", ru: "Планы продаж", az: "Satış planları" },
    subtitle: {
      en: "Set a quarterly quota per rep and watch live attainment against won deals.",
      ru: "Поставьте менеджеру квоту на квартал и следите за выполнением по выигранным сделкам.",
      az: "Hər satıcıya rüblük kvota qoyun və udulmuş sövdələr üzrə icranı canlı izləyin.",
    },
    content: {
      en: lazy(() => import("./quotas/en")),
      ru: lazy(() => import("./quotas/ru")),
      az: lazy(() => import("./quotas/az")),
    },
  },
  territories: {
    title: { en: "Sales Territories", ru: "Территории продаж", az: "Satış əraziləri" },
    subtitle: {
      en: "Carve the market into named territories with coverage rules and member reps.",
      ru: "Разбейте рынок на именованные территории с правилами охвата и участниками.",
      az: "Bazarı əhatə qaydaları və üzv nümayəndələri olan adlı ərazilərə bölün.",
    },
    content: {
      en: lazy(() => import("./territories/en")),
      ru: lazy(() => import("./territories/ru")),
      az: lazy(() => import("./territories/az")),
    },
  },
  integrations: {
    title: {
      en: "Integrations & API Keys",
      ru: "Интеграции и API-ключи",
      az: "İnteqrasiyalar və API açarları",
    },
    subtitle: {
      en: "Push events out with webhooks, Google Calendar and Slack — and let external systems read and write your data over the REST API with scoped keys.",
      ru: "Отправляйте события наружу через вебхуки, Google Calendar и Slack — и давайте внешним системам читать и писать ваши данные через REST API с помощью ключей со скоупами.",
      az: "Hadisələri webhook-lar, Google Calendar və Slack ilə çölə ötürün — və scope-lu açarlarla xarici sistemlərə REST API üzərindən məlumatınızı oxuyub yazmağa imkan verin.",
    },
    content: {
      en: lazy(() => import("./integrations/en")),
      ru: lazy(() => import("./integrations/ru")),
      az: lazy(() => import("./integrations/az")),
    },
  },
  "settings-voip": {
    title: {
      en: "VoIP Settings",
      ru: "Настройки VoIP",
      az: "VoIP Parametrləri",
    },
    subtitle: {
      en: "Connect one telephony provider — Twilio, 3CX, Asterisk, or Custom SIP — so the CRM can place click-to-call calls, log them automatically, and optionally record.",
      ru: "Подключите одного провайдера телефонии — Twilio, 3CX, Asterisk или Custom SIP — чтобы CRM звонила по клику, логировала звонки автоматически и при желании записывала их.",
      az: "Bir telefon provayderini — Twilio, 3CX, Asterisk və ya Custom SIP — qoşun ki, CRM kliklə zəng etsin, zəngləri avtomatik qeydə alsın və istəsəniz yazsın.",
    },
    content: {
      en: lazy(() => import("./settings-voip/en")),
      ru: lazy(() => import("./settings-voip/ru")),
      az: lazy(() => import("./settings-voip/az")),
    },
  },
  "ai-automation": {
    title: {
      en: "AI Automation",
      ru: "ИИ-автоматизация",
      az: "AI Avtomatlaşdırma",
    },
    subtitle: {
      en: "Delegate CRM work in three tiers — Analytics watches, Review drafts for your approval, Autopilot acts. Plus the monthly AI budget, delivery channels, briefing subscriptions, and the shadow-action review queue.",
      ru: "Передавайте рутину CRM на трёх уровнях: Аналитика наблюдает, Проверка готовит черновик на ваше подтверждение, Автопилот действует. А также месячный бюджет ИИ, каналы доставки, подписки на сводки и очередь shadow-действий на согласование.",
      az: "CRM işini üç səviyyədə ötürün: Analitika izləyir, Baxış sizin təsdiqiniz üçün qaralama hazırlayır, Avtopilot icra edir. Həmçinin aylıq AI büdcəsi, çatdırılma kanalları, xülasə abunələri və shadow-əməliyyat təsdiq növbəsi.",
    },
    content: {
      en: lazy(() => import("./ai-automation/en")),
      ru: lazy(() => import("./ai-automation/ru")),
      az: lazy(() => import("./ai-automation/az")),
    },
  },
  "contract-templates": {
    title: {
      en: "Contract Templates & Clauses",
      ru: "Шаблоны договоров и пункты",
      az: "Müqavilə şablonları və bəndlər",
    },
    subtitle: {
      en: "Build reusable contract blueprints with {{variables}}, manage the governed clause library, and generate versioned contracts in seconds.",
      ru: "Создавайте переиспользуемые шаблоны договоров с {{переменными}}, управляйте библиотекой согласованных пунктов и генерируйте версионированные договоры за секунды.",
      az: "{{dəyişənlər}} ilə təkrar istifadəli müqavilə şablonları qurun, idarə olunan bənd kitabxanasını idarə edin və versiyalanmış müqavilələri saniyələr ərzində yaradın.",
    },
    content: {
      en: lazy(() => import("./contract-templates/en")),
      ru: lazy(() => import("./contract-templates/ru")),
      az: lazy(() => import("./contract-templates/az")),
    },
  },
}

/**
 * Resolve an article for a slug + locale, with safe English fallback.
 * Returns null only if the slug itself is unknown (caller should guard).
 */
export function resolveHelpArticle(
  slug: HelpSlug,
  locale: HelpLocale
): { component: LazyExoticComponent<ComponentType>; title: string; subtitle: string; locale: HelpLocale } | null {
  const entry = HELP_REGISTRY[slug]
  if (!entry) return null
  const chosen: HelpLocale = entry.content[locale] ? locale : "en"
  const component = entry.content[chosen]
  if (!component) return null
  return {
    component,
    title: entry.title[locale] ?? entry.title.en,
    subtitle: entry.subtitle[locale] ?? entry.subtitle.en,
    locale: chosen,
  }
}
