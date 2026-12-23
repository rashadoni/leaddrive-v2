"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/promo-codes/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyPromoCodesHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за программу лояльности" goal="Дать клиенту код на скидку и убедиться, что касса посчитает её верно">
        Раздел: <HelpKey>Лояльность</HelpKey> → <HelpKey>Промокоды</HelpKey>. В списке у каждого кода видны скидка, условие и сколько раз им воспользовались.
      </HelpScenario>

      <HelpSection title="Создать код">
        <HelpStep n={1}>
          <strong>Скидка и код.</strong> Нажмите <HelpKey>Новый код</HelpKey>. Выберите скидку процентом или суммой, потом напишите слово, которое назовёт клиент: латинские буквы и цифры. Готовые примеры заполняют всё одним нажатием.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Срок.</strong> <HelpKey>Всегда</HelpKey>, готовый срок или свои даты. Последний день тоже считается: код действует до вечера.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Условия.</strong> Наименьшая сумма покупки, сколько раз всего и сколько раз одному клиенту. Если ничего не указать, код действует для всех и без ограничений.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Проверить.</strong> Поменяйте сумму покупки в купоне рядом: касса считает так же. Если код на эту покупку не действует, написано почему.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Потом">
        <HelpStep n={1}>
          <strong>Выключить.</strong> Переключатель в списке сразу останавливает код, история остаётся.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Изменить.</strong> <HelpKey>Редактировать</HelpKey>. Сам код и вид скидки не меняются, остальное меняется.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Удалить.</strong> Удаляется только код, которым ни разу не пользовались. Использованный — выключите.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Совет">
        Для рекламы ограничьте, сколько раз всего можно использовать код; для скидки на первую покупку поставьте 1 раз на клиента.
      </HelpCallout>
    </div>
  )
}
