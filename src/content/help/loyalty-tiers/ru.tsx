"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/tiers/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyTiersHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за программу лояльности" goal="Настроить уровни, по которым поднимаются клиенты">
        Раздел: <HelpKey>Лояльность</HelpKey> → <HelpKey>Уровни</HelpKey>. Чем больше баллов набрал клиент, тем выше уровень и тем больше баллов за каждую покупку.
      </HelpScenario>

      <HelpSection title="Настроить уровни">
        <HelpStep n={1}>
          <strong>Пять готовых.</strong> Если список пуст, одна кнопка создаёт уровни от Бронзы до Бриллианта. Потом поменяйте названия и баллы.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Свой уровень.</strong> Нажмите <HelpKey>Новый уровень</HelpKey> и ответьте на три вопроса: как называется, со скольких баллов начинается, насколько больше баллов за покупку.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Проверить место.</strong> На лестнице рядом этот уровень обведён рамкой. Число справа — сколько он получит за покупку, которая даёт обычному клиенту 100 баллов.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Потом">
        <HelpStep n={1}>
          <strong>Поменять число баллов.</strong> Часть клиентов может перейти на другой уровень — форма об этом напомнит.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Выключить и удалить.</strong> На выключенный уровень никто не переходит. Клиенты удалённого уровня переходят на другой, подходящий по баллам; баллы не уменьшаются.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Совет">
        Чаще всего хватает трёх уровней: следующую ступень клиент должен видеть близко.
      </HelpCallout>
    </div>
  )
}
