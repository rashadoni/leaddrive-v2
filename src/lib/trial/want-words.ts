import type { TrialWant } from "./trial"

/** What the person ticked, as whoever sells reads it in the CRM (Azerbaijani) … */
export const TRIAL_WANT_LEAD_WORDS: Record<TrialWant, string> = {
  sales: "satış", chat: "yazışmalar", docs: "müqavilələr", fin: "maliyyə", hr: "kadr uçotu", meet: "görüşlər", tasks: "tapşırıqlar",
}

/** … and as the owner reads it in his letter and on the page where he decides (Russian). */
export const TRIAL_WANT_WORDS: Record<TrialWant, string> = {
  sales: "Продажи", chat: "Переписка", docs: "Договоры", fin: "Счета и финансы", hr: "Кадры и зарплата", meet: "Встречи", tasks: "Задачи",
}
