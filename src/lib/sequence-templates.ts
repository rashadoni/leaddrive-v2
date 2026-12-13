/**
 * Ready examples on the empty «Сценарии продаж» page (owner 2026-12-08, step 1 of the section's plan:
 * «Пустая страница без подсказок»). An example only fills the form — nothing is saved until the person
 * presses «Сохранить», and the text is theirs to reword. Fields in the text are the composer's own
 * ({{first_name}}), filled when the touch is worked. A text is ready to send as it is: no «…» to fill in and no
 * company name — a deal starts these plans in one press, often for a person without a company.
 */
import type { Locale } from "@/i18n/routing"

export type SequenceTemplateStep = {
  type: "email" | "call" | "task" | "sms" | "whatsapp"
  /** Days after the previous step (after enrollment for the first). */
  delayDays: number
  subject: string
  body: string
}

export type SequenceTemplate = {
  key: string
  name: string
  description: string
  /** Lead sources enrolled by themselves (form.autoEnroll*), the same codes the lead routes write. */
  autoEnrollSources: string[]
  /** Starts by itself when a quote of the deal is sent to the client (step 3, 2026-12-08). */
  autoStartOnQuote: boolean
  steps: SequenceTemplateStep[]
}

type Text = { name: string; description: string; steps: Array<[string, string]> }
type Shape = { key: string; autoEnrollSources: string[]; autoStartOnQuote?: boolean; steps: Array<{ type: SequenceTemplateStep["type"]; delayDays: number }> }

const SHAPES: Shape[] = [
  {
    key: "website-lead",
    autoEnrollSources: ["web_form", "landing_page"],
    steps: [
      { type: "call", delayDays: 0 },
      { type: "email", delayDays: 1 },
      { type: "whatsapp", delayDays: 2 },
      { type: "call", delayDays: 4 },
    ],
  },
  {
    key: "after-quote",
    autoEnrollSources: [],
    autoStartOnQuote: true,
    steps: [
      { type: "call", delayDays: 2 },
      { type: "email", delayDays: 1 },
      { type: "whatsapp", delayDays: 2 },
      { type: "task", delayDays: 2 },
    ],
  },
  {
    key: "cold-contact",
    autoEnrollSources: [],
    steps: [
      { type: "email", delayDays: 0 },
      { type: "call", delayDays: 3 },
      { type: "email", delayDays: 2 },
      { type: "email", delayDays: 7 },
    ],
  },
  {
    key: "win-back",
    autoEnrollSources: [],
    steps: [
      { type: "whatsapp", delayDays: 0 },
      { type: "call", delayDays: 3 },
      { type: "email", delayDays: 4 },
    ],
  },
]

const TEXT: Record<Locale, Record<string, Text>> = {
  ru: {
    "website-lead": {
      name: "Новая заявка с сайта",
      description: "Перезвонить в первый час, потом письмо и сообщение, пока интерес не остыл.",
      steps: [
        ["Позвонить по заявке", "Позвонить в течение часа: узнать, что нужно, и договориться о следующем шаге."],
        ["{{first_name}}, спасибо за заявку", "Здравствуйте, {{first_name}}!\n\nСпасибо за заявку. Коротко пришлю, чем можем помочь, и предложу время для разговора — когда вам удобно?"],
        ["Сообщение в WhatsApp", "{{first_name}}, добрый день! Это по вашей заявке на сайте — удобно ли сегодня обсудить пару минут?"],
        ["Последняя попытка дозвониться", "Если не дозвонились — оставить короткое голосовое или сообщение и отметить исход."],
      ],
    },
    "after-quote": {
      name: "После коммерческого предложения",
      description: "КП отправлено, клиент молчит: уточнить, ответить на вопросы, решить, что дальше.",
      steps: [
        ["Уточнить, получил ли КП", "Позвонить: получил ли клиент предложение, есть ли вопросы, кто ещё решает."],
        ["Ответы на вопросы по предложению", "Здравствуйте, {{first_name}}!\n\nЕсли по предложению остались вопросы — отвечу письмом или созвонимся на 10 минут. Что удобнее?"],
        ["Напоминание в WhatsApp", "{{first_name}}, добрый день! Удалось посмотреть наше предложение?"],
        ["Решить: продолжать или закрыть", "Нет ответа после трёх касаний — решить с руководителем: другой контакт, новая цена или закрыть сделку."],
      ],
    },
    "cold-contact": {
      name: "Знакомство с новым клиентом",
      description: "Первое письмо, звонок, напоминание и вежливое последнее письмо.",
      steps: [
        ["Знакомство: чем можем быть полезны", "Здравствуйте, {{first_name}}!\n\nДумаю, мы можем быть вам полезны. Удобно ли созвониться на 15 минут на этой неделе? Коротко расскажу, чем занимаемся."],
        ["Звонок после письма", "Позвонить: получил ли письмо, кто у них отвечает за этот вопрос."],
        ["Коротко напомню о себе", "{{first_name}}, коротко напомню о письме. Если сейчас не время — скажите, когда вернуться к разговору."],
        ["Последнее письмо", "{{first_name}}, больше не буду беспокоить. Если вопрос станет актуальным — просто ответьте на это письмо."],
      ],
    },
    "win-back": {
      name: "Вернуть клиента, который пропал",
      description: "Клиент давно не покупал: напомнить о себе и предложить повод вернуться.",
      steps: [
        ["Сообщение в WhatsApp", "{{first_name}}, добрый день! Давно не общались — как у вас дела? Есть новости, которые могут быть интересны."],
        ["Звонок", "Позвонить: что изменилось у клиента, почему перестал покупать, что можем предложить."],
        ["Предложение для возвращения", "Здравствуйте, {{first_name}}!\n\nХотим снова поработать с вами и готовы сделать предложение под вашу задачу. Если интересно — просто ответьте на это письмо."],
      ],
    },
  },
  az: {
    "website-lead": {
      name: "Saytdan yeni müraciət",
      description: "İlk saatda zəng, sonra məktub və mesaj — maraq soyumamış.",
      steps: [
        ["Müraciətə görə zəng", "Bir saat ərzində zəng edin: nə lazım olduğunu öyrənin və növbəti addımı razılaşdırın."],
        ["{{first_name}}, müraciətiniz üçün təşəkkür edirik", "Salam, {{first_name}}!\n\nMüraciətiniz üçün təşəkkür edirik. Qısaca necə kömək edə biləcəyimizi yazacağam və danışmaq üçün vaxt təklif edəcəyəm — sizə nə vaxt rahatdır?"],
        ["WhatsApp mesajı", "{{first_name}}, salam! Saytdakı müraciətinizlə bağlı yazıram — bu gün bir-iki dəqiqə danışmaq rahatdırmı?"],
        ["Son zəng cəhdi", "Zəng çatmasa — qısa səsli mesaj və ya yazı qoyun və nəticəni qeyd edin."],
      ],
    },
    "after-quote": {
      name: "Kommersiya təklifindən sonra",
      description: "Təklif göndərilib, müştəri susur: dəqiqləşdirin, suallara cavab verin, sonrakını həll edin.",
      steps: [
        ["Təklifi alıbmı — dəqiqləşdirin", "Zəng edin: müştəri təklifi alıbmı, sualı varmı, qərarı başqa kim verir."],
        ["Təklif üzrə suallara cavab", "Salam, {{first_name}}!\n\nTəklif üzrə sualınız qalıbsa — məktubla cavab verərəm və ya 10 dəqiqəlik zəng edək. Hansı rahatdır?"],
        ["WhatsApp-da xatırlatma", "{{first_name}}, salam! Təklifimizə baxmaq mümkün oldumu?"],
        ["Qərar: davam etmək, yoxsa bağlamaq", "Üç toxunuşdan sonra cavab yoxdursa — rəhbərlə həll edin: başqa kontakt, yeni qiymət və ya sövdələşməni bağlamaq."],
      ],
    },
    "cold-contact": {
      name: "Yeni müştəri ilə tanışlıq",
      description: "İlk məktub, zəng, xatırlatma və nəzakətli son məktub.",
      steps: [
        ["Tanışlıq: sizə necə faydalı ola bilərik", "Salam, {{first_name}}!\n\nDüşünürəm ki, sizə faydalı ola bilərik. Bu həftə 15 dəqiqəlik zəng rahatdırmı? Nə ilə məşğul olduğumuzu qısaca danışaram."],
        ["Məktubdan sonra zəng", "Zəng edin: məktubu alıbmı, bu məsələyə onlarda kim baxır."],
        ["Qısaca xatırladıram", "{{first_name}}, məktubu qısaca xatırladıram. İndi vaxt deyilsə — nə vaxt qayıdaq, deyin."],
        ["Son məktub", "{{first_name}}, daha narahat etməyəcəyəm. Məsələ aktual olsa — sadəcə bu məktuba cavab yazın."],
      ],
    },
    "win-back": {
      name: "İtən müştərini geri qaytarmaq",
      description: "Müştəri çoxdandır almır: özünüzü xatırladın və qayıtmaq üçün səbəb təklif edin.",
      steps: [
        ["WhatsApp mesajı", "{{first_name}}, salam! Çoxdandır danışmırıq — işləriniz necədir? Sizə maraqlı ola biləcək yeniliklərimiz var."],
        ["Zəng", "Zəng edin: müştəridə nə dəyişib, niyə almır, nə təklif edə bilərik."],
        ["Qayıtmaq üçün təklif", "Salam, {{first_name}}!\n\nSizinlə yenidən işləmək istəyirik və sizə uyğun təklif hazırlaya bilərik. Maraqlıdırsa, sadəcə bu məktuba cavab yazın."],
      ],
    },
  },
  en: {
    "website-lead": {
      name: "New website enquiry",
      description: "Call within the first hour, then an email and a message while the interest is warm.",
      steps: [
        ["Call about the enquiry", "Call within the hour: find out what they need and agree the next step."],
        ["{{first_name}}, thank you for your enquiry", "Hello {{first_name}},\n\nThank you for your enquiry. I'll briefly share how we can help and suggest a time to talk — when suits you?"],
        ["WhatsApp message", "{{first_name}}, hello! It's about your enquiry on our website — is today good for a couple of minutes?"],
        ["Last attempt to call", "If nobody answers, leave a short voice note or message and record the outcome."],
      ],
    },
    "after-quote": {
      name: "After a quote",
      description: "The quote is sent and the client is silent: check in, answer questions, decide what's next.",
      steps: [
        ["Check the quote arrived", "Call: did they get the quote, any questions, who else decides."],
        ["Answers about the quote", "Hello {{first_name}},\n\nIf any questions about the quote remain, I'll answer by email or we can talk for 10 minutes. Which suits you?"],
        ["WhatsApp reminder", "{{first_name}}, hello! Did you have a chance to look at our quote?"],
        ["Decide: continue or close", "No answer after three touches — decide with your manager: another contact, a new price or close the deal."],
      ],
    },
    "cold-contact": {
      name: "Introducing yourself",
      description: "A first email, a call, a reminder and a polite last email.",
      steps: [
        ["How we can be useful to you", "Hello {{first_name}},\n\nI think we can be useful to you. Would a 15-minute call this week work? I'll briefly explain what we do."],
        ["Call after the email", "Call: did they get the email, who handles this at their company."],
        ["A short reminder", "{{first_name}}, a short reminder about my email. If now isn't the time, tell me when to come back to it."],
        ["Last email", "{{first_name}}, I won't bother you again. If this becomes relevant, just reply to this email."],
      ],
    },
    "win-back": {
      name: "Win back a client who went quiet",
      description: "The client hasn't bought in a while: remind them of you and give a reason to come back.",
      steps: [
        ["WhatsApp message", "{{first_name}}, hello! It's been a while — how are things? We have news you may find useful."],
        ["Call", "Call: what changed for the client, why they stopped buying, what we can offer."],
        ["An offer to come back", "Hello {{first_name}},\n\nWe would like to work with you again and can prepare an offer for your task. If you're interested, just reply to this email."],
      ],
    },
  },
}

export function sequenceTemplates(locale: Locale): SequenceTemplate[] {
  const text = TEXT[locale] ?? TEXT.ru
  return SHAPES.map((shape) => {
    const words = text[shape.key]
    return {
      key: shape.key,
      name: words.name,
      description: words.description,
      autoEnrollSources: shape.autoEnrollSources,
      autoStartOnQuote: shape.autoStartOnQuote ?? false,
      steps: shape.steps.map((step, index) => ({ ...step, subject: words.steps[index][0], body: words.steps[index][1] })),
    }
  })
}
