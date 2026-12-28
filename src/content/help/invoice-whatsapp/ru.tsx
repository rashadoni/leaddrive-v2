"use client"

/** Payment reminders from the company's own WhatsApp number (2026-12-28, docs/mockups/whatsapp-reminders). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceWhatsappHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Ваши клиенты забывают платить" goal="Чтобы напоминание само уходило с WhatsApp-номера компании">
        Над списком «Счета» нажмите <HelpKey>Напоминания в WhatsApp</HelpKey>.
      </HelpScenario>

      <HelpSection title="Как включить">
        <HelpStep n={1}>
          <p>Выберите номер, посмотрите дни и нажмите <HelpKey>Включить</HelpKey>. Это делает администратор.</p>
          <HelpCallout kind="see" label="Что вы увидите">Meta проверяет текст: обычно несколько минут, иногда день. Когда одобрят, придёт уведомление. До этого напоминания уходят письмом.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Чтобы сдвинуть день, нажмите кнопки под ним, для нового дня нажмите <HelpKey>Добавить день</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Дни действуют для новых счетов. В старом счёте меняйте их на его странице.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Отправить пробу себе</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сообщение придёт на номер из вашего профиля. Напоминанием оно не считается.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Когда клиент ответил">
        <HelpStep n={1}>
          <p>Приходит уведомление, счёт встаёт в список <HelpKey>Ответили</HelpKey>. Откройте переписку кнопкой <HelpKey>Ответить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сама CRM по этому счёту больше не пишет и ждёт вашего решения.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>На странице счёта выберите: <HelpKey>Через 3 дня</HelpKey>, <HelpKey>Через неделю</HelpKey> или <HelpKey>Больше не писать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В выбранный день напоминание уйдёт снова, если оплаты ещё нет.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Остановить одно напоминание">
        <HelpStep n={1}>
          <p>В списке <HelpKey>Уйдут сегодня</HelpKey> нажмите рядом со счётом <HelpKey>Не слать</HelpKey>. Передумали — нажмите <HelpKey>Пусть уйдёт</HelpKey>.</p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Кому уйдёт письмо">
        <HelpStep n={1}>
          <p>Если у клиента нет WhatsApp, не записан номер или он написал STOP, CRM отправит письмо.</p>
          <HelpCallout kind="see" label="Что вы увидите">Причина написана рядом со счётом. Номер исправляют в карточке клиента.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Текст сообщения не меняется: Meta одобряет его как служебный, одно сообщение стоит около 4 гяпиков. Деньги Meta берёт с вашего аккаунта WhatsApp.</HelpCallout>
      <HelpCallout kind="security">Включает и выключает администратор. Отправлять и останавливать могут администратор, менеджер и финансист. Слова клиента видит только тот, кому открыты «Входящие».</HelpCallout>
    </div>
  )
}
