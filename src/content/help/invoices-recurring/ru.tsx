"use client"

/** Invoices that write themselves — the list, the card, a new one (Russian; rewritten 2026-12-28 with the screens). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesRecurringHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы каждый месяц выставляете одним и тем же клиентам одинаковые счета" goal="Настроить счёт один раз, чтобы дальше он появлялся сам">
        Откройте <HelpKey>Счета клиентам</HelpKey> и выберите вид <HelpKey>Каждый месяц</HelpKey>. Сверху стоит, на какую сумму счета создадутся сами в этом или следующем месяце и в какие дни. Ниже — клиенты.
      </HelpScenario>

      <HelpSection title="Как завести новый">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый ежемесячный счёт</HelpKey>, выберите клиента и услугу из каталога.</p>
          <HelpCallout kind="see" label="Что вы увидите">Рядом сразу рисуется сам счёт, каким его получит клиент.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Ответьте, в какой день он нужен: первое число, последний день, <HelpKey>Другой день</HelpKey> или другой период.</p>
          <HelpCallout kind="see" label="Что вы увидите">В блоке <HelpKey>Вот так пойдёт</HelpKey> стоят ближайшие даты и сумма за год.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Выберите, как его отправлять: <HelpKey>Пусть уходит сам</HelpKey> или <HelpKey>Сначала посмотрю я</HelpKey>, и нажмите <HelpKey>Создать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если первый счёт приходится на сегодня, он появится сразу. «Сначала посмотрю я» — это черновик и уведомление вам: клиенту без вас ничего не уйдёт.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как поднять цены многим сразу">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Поднять цены</HelpKey>, выберите процент и месяц, с которого цена новая.</p>
          <HelpCallout kind="see" label="Что вы увидите">У каждого клиента показаны прежняя и новая сумма. Уберите галочку у тех, кого повышение не касается.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Чтобы клиенты узнали заранее, оставьте галочку <HelpKey>Предупредить клиентов письмом: новая цена и с какого месяца</HelpKey>. Текст открывает <HelpKey>Посмотреть письмо</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Письмо уходит с почты вашей компании. Кому писать некуда, помечен словами «нет почты». Созданные раньше счета не меняются.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Карточка клиента: один счёт за другим">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Открыть</HelpKey> в строке клиента. Каждый месяц стоит плиткой: оплачен, просрочен, черновик или ещё впереди.</p>
          <HelpCallout kind="see" label="Что вы увидите">Нажмите на плитку, и под ней появятся номер, дни и кнопка: у просроченного <HelpKey>Напомнить</HelpKey>, у черновика <HelpKey>Проверить и отправить</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Кнопка <HelpKey>Изменить цену</HelpKey> спрашивает новую сумму счёта и с какого месяца она действует.</p>
          <HelpCallout kind="see" label="Что вы увидите">До этого месяца счета идут по прежней цене. Передумали — нажмите <HelpKey>Отменить</HelpKey> рядом с новой ценой.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Кнопка «Пропустить январь» убирает один ближайший счёт, следующий придёт в свой день.</p>
          <HelpCallout kind="see" label="Что вы увидите">Пропуск можно вернуть, пока день не настал.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Остановить</HelpKey> прекращает новые счета, <HelpKey>Возобновить</HelpKey> продолжает с ближайшего дня.</p>
          <HelpCallout kind="see" label="Что вы увидите">Месяцы, пока счёт стоял, не накопятся. Счета, которые уже созданы, остаются.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Сколько это будет идти">
        <HelpStep n={1}>
          <p>Под вопросом <HelpKey>До каких пор?</HelpKey> выберите: <HelpKey>Пока не остановлю</HelpKey>, <HelpKey>До даты</HelpKey> или <HelpKey>Число счетов</HelpKey>.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Счета по договору стоят в этом же списке. Их цену и срок меняет сам договор, поэтому здесь можно только посмотреть, а кнопка <HelpKey>Открыть договор</HelpKey> ведёт к нему.</HelpCallout>
      <HelpCallout kind="security">Список видят те, кому открыты «Финансы». Заводить, менять и останавливать могут те, кто пишет счета, удалить может администратор.</HelpCallout>
    </div>
  )
}
