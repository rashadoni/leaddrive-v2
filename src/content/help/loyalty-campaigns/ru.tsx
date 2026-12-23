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
          <strong>Название и даты.</strong> Нажмите <HelpKey>Новая кампания</HelpKey>. Шагов пять, и рядом видно, что получится: здесь — телефон покупателя. Напишите название, выберите срок.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Товары.</strong> Сколько товаров нужно в чеке и какие считаются. Добавьте и надпись с чека; в чеке рядом проверьте, узнаёт ли система строку.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Призы.</strong> Число, шанс и дневной предел каждого приза. Сто коробок рядом показывают, сколько из них с призом. Закончившийся приз и приз с исчерпанным пределом не выпадает.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Магазины.</strong> Один QR-код на всех или каждому магазину свой. Здесь же — где победитель забирает приз.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Проверка и запуск.</strong> Посмотрите всё и нажмите <HelpKey>Запустить кампанию</HelpKey>. Не готово — <HelpKey>Сохранить черновик</HelpKey>. Потом скачайте QR-код на вкладке <HelpKey>Обзор</HelpKey> и распечатайте.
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
          <strong>Изменение правил.</strong> Нажмите <HelpKey>Редактировать</HelpKey> рядом с названием кампании. Даты, товары и призы начатой кампании меняются, когда другой менеджер или администратор одобрит изменение вверху страницы кампании; до этого действуют прежние правила. Название и магазины меняются сразу.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Цены.</strong> Вкладка <HelpKey>Цены</HelpKey> показывает по чекам, где и почём продают ваш товар. Найдите в списке ниже товар конкурента и нажмите <HelpKey>Это конкурент</HelpKey>: его цена встанет рядом с вашей. Считаются только чеки, присланные в эту кампанию, а не весь рынок.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Совет">
        Добавьте незнакомое название из чека к товару во вкладке <HelpKey>Правила</HelpKey> — следующий такой чек система примет сама.
      </HelpCallout>
    </div>
  )
}
