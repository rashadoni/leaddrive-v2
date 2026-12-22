"use client"

/** «Kampaniyalar» — receipt campaigns with instant prizes (src/app/(dashboard)/loyalty/campaigns/page.tsx). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyCampaignsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы менеджер по маркетингу или руководитель бренда" goal="Провести акцию с призами за чек для покупателей в магазинах">
        Раздел: <HelpKey>Лояльность</HelpKey> → <HelpKey>Кампании</HelpKey>. Покупатель открывает QR в магазине, подтверждает номер, присылает фото чека и сразу узнаёт, выиграл ли приз.
      </HelpScenario>

      <HelpSection title="Создать кампанию">
        <HelpStep n={1}>
          <strong>Новая кампания.</strong> Нажмите <HelpKey>Новая кампания</HelpKey>, укажите название, даты и сколько товаров нужно в одном чеке.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Товары.</strong> Напишите название товара и то, как он напечатан в чеке. По этой надписи система его узнаёт.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Призы.</strong> Количество, шанс и дневной лимит. Приз, который закончился или исчерпал дневной лимит, не выпадает.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Магазины.</strong> Не обязательно. Каждый магазин получает свой QR-код.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Запуск.</strong> После <HelpKey>Запустить</HelpKey> QR-код работает. Скачайте его во вкладке <HelpKey>Обзор</HelpKey> и распечатайте.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Каждый день">
        <HelpStep n={1}>
          <strong>Чеки.</strong> Чеки, в которых система не уверена, ждут в списке <HelpKey>Ждут проверки</HelpKey>. Откройте фото, примите чек или отклоните с причиной: её увидит и покупатель.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Выдача приза.</strong> Во вкладке <HelpKey>Призы</HelpKey> введите код покупателя и нажмите <HelpKey>Приз выдан</HelpKey>. Код действует один раз. Это может сделать и кассир.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Изменение правил.</strong> Даты, товары и призы начатой кампании меняются, когда второй сотрудник одобрит изменение в <HelpKey>Обзоре</HelpKey>. Название и магазины меняются сразу.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Совет">
        Добавьте незнакомое название из чека к товару во вкладке <HelpKey>Правила</HelpKey> — следующий такой чек система примет сама.
      </HelpCallout>
    </div>
  )
}
