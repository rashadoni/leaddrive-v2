"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/earn-rules/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyEarnRulesHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за программу лояльности" goal="Настроить, за что и сколько баллов получает клиент">
        Раздел: <HelpKey>Лояльность</HelpKey> → <HelpKey>За что дают баллы</HelpKey>. Каждое правило отвечает на один вопрос: за что клиент получает баллы.
      </HelpScenario>

      <HelpSection title="Создать правило">
        <HelpStep n={1}>
          <strong>За что.</strong> Нажмите <HelpKey>Новое правило</HelpKey> и выберите повод: покупка, регистрация, день рождения, привёл знакомого, отзыв, опрос, выигранная сделка или своё событие.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Сколько баллов.</strong> За покупку — по сумме (за каждый 1 ₼) или каждый раз одинаково. За остальное баллы всегда одинаковы. Рядом видно, сколько получит каждый уровень.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Условия.</strong> Название правила, срок и получает ли высокий уровень больше. Под <HelpKey>Точные условия</HelpKey> — категория товара и порядок.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Потом">
        <HelpStep n={1}>
          <strong>Выключить.</strong> Переключатель в списке останавливает правило, начисленные баллы остаются.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Изменить.</strong> <HelpKey>Редактировать</HelpKey>. Повод не меняется: для другого повода сделайте новое правило.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Подходят два правила.</strong> Сработает то, у которого число порядка больше.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Совет">
        Для начала хватит двух правил: 1 балл за каждый 1 ₼ и небольшой подарок за регистрацию.
      </HelpCallout>
    </div>
  )
}
