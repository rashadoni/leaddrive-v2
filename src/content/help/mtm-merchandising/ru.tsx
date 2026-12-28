"use client"

import { HelpCallout, HelpKey, HelpScenario, HelpSection } from "@/components/help/help-content"

export default function MtmMerchandisingHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за товары в аптеках" goal="Видеть, где что закончилось и на месте ли стенды">
        Агенты делают короткую проверку в визите, а вы видите результат здесь.
      </HelpScenario>

      <HelpSection title="Подготовьте один раз">
        <p>Нажмите <HelpKey>Параметры</HelpKey>. Кнопкой <HelpKey>Добавить товары</HelpKey> выберите товары, по которым пишется сток: они берутся из 1С или из «Продуктов и услуг». Можно отметить несколько сразу и записать им один бренд.</p>
        <HelpCallout kind="tip">У каждой проверки три уровня: <HelpKey>Нет</HelpKey>, <HelpKey>Есть</HelpKey>, <HelpKey>Обязательно</HelpKey>. Без обязательной агент не сможет завершить визит.</HelpCallout>
      </HelpSection>

      <HelpSection title="Сток">
        <p>В строке аптека, в столбце товар. Под числом разница с предыдущим визитом. <HelpKey>Закончились</HelpKey> оставляет только аптеки, где чего-то нет.</p>
        <HelpCallout kind="tip">«Не проверено» — это не ноль: агент не написал число по этому товару.</HelpCallout>
      </HelpSection>

      <HelpSection title="Стенды">
        <p>Нажмите <HelpKey>Выдать стенд</HelpKey>, напишите название, выберите дату и аптеки. В следующем визите агент ответит с фото, на месте ли он.</p>
        <HelpCallout kind="tip">Забрали стенд — нажмите <HelpKey>Забрали</HelpKey>: агент больше не будет его проверять.</HelpCallout>
      </HelpSection>

      <HelpSection title="Винилы">
        <p>Последний визит в каждую аптеку: сколько винилов, в каком они состоянии и что написал агент. Нажатие на фото открывает его целиком.</p>
        <HelpCallout kind="tip">Если фото ещё в телефоне, написано «Фото в пути». Оно придёт само, когда появится интернет.</HelpCallout>
      </HelpSection>

      <HelpSection title="Что делает агент">
        <p>Начинает визит в аптеке и нажимает <HelpKey>Merçendayzinq</HelpKey>. Внутри сток, стенды и винилы. Без интернета ответы ждут в телефоне и потом уходят сами.</p>
      </HelpSection>
    </div>
  )
}
