"use client"

/** The card of a company (companies/[id]) — help article (Russian). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function CompanyDetailHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы работаете с компаниями-клиентами" goal="Открыть карточку компании, понять, как с ней дела, и сделать следующий шаг">
        Карточка открывается нажатием на компанию в списке. Тёмная полоса вверху говорит, как обстоят дела, и предлагает следующий шаг. Ниже — связь, вкладки и подробности. Поле, скрытое для вашей роли, здесь не показывается.
      </HelpScenario>

      <HelpSection title="Что на странице">
        <p>В полосе — название, состояние («3 сделки в работе», «Давно нет новостей», «Добавьте контактное лицо») и кнопки. Справа — сумма сделок в работе, отдельно по каждой валюте, контакты, договоры в силе, последняя запись и день, когда компанию добавили в CRM.</p>
        <p>«Давно нет новостей» появляется, когда сделка открыта, а последняя запись, звонок или письмо были больше 30 дней назад.</p>
        <p>Под полосой — телефон, почта, сайт и город. Рядом с телефоном — кнопка звонка: она начинает настоящий звонок.</p>
      </HelpSection>

      <HelpSection title="Сделать следующий шаг">
        <HelpStep n={1}>
          <p>Нажмите светлую кнопку в полосе.</p>
          <HelpCallout kind="see" label="Что вы увидите">Это главное на сейчас: открыть сделку, добавить контакт, записать разговор или создать сделку. Рядом — остальные действия, на которые у вас есть права.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Записать</HelpKey> открывает форму на вкладке «История».</p>
          <HelpCallout kind="see" label="Что вы увидите">Выберите: заметка, звонок, письмо или встреча. Напишите, о чём договорились, и нажмите <HelpKey>Сохранить</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Новая сделка</HelpKey> и <HelpKey>Новый договор</HelpKey> сразу подставляют эту компанию.</p>
          <HelpCallout kind="see" label="Что вы увидите">После сохранения сделка появляется в карточке.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Вкладки">
        <HelpStep n={1}>
          <p><HelpKey>Обзор</HelpKey> — сделки в работе, последние записи, подписи, свои поля и сведения о компании.</p>
          <HelpCallout kind="see" label="Что вы увидите">Справа: VÖEN, директор, адрес, ответственный, кредитный лимит и банк. Пустые строки не показываются. Свои поля правятся на месте: <HelpKey>Изменить поля</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Контакты</HelpKey> — люди компании.</p>
          <HelpCallout kind="see" label="Что вы увидите"><HelpKey>Добавить контакт</HelpKey> создаёт человека сразу в этой компании, <HelpKey>Привязать существующий</HelpKey> находит того, кто уже есть. <HelpKey>Убрать из компании</HelpKey> отвязывает контакт, но не удаляет его.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Сделки</HelpKey>, <HelpKey>Лиды</HelpKey> и <HelpKey>Договоры</HelpKey> — всё, что связано с компанией.</p>
          <HelpCallout kind="see" label="Что вы увидите">Нажмите строку, чтобы открыть запись. Лиды и договоры видят те, кому они открыты.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>История</HelpKey> — заметки, звонки, письма, сообщения, обращения и сделки по порядку, новые сверху.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сделка и обращение открываются нажатием.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p><HelpKey>Звонки</HelpKey> — последние 20 звонков.</p>
          <HelpCallout kind="see" label="Что вы увидите">Направление, чем закончился, сколько длился и с кем. Если телефония не подключена, вкладка так и скажет.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p><HelpKey>Ценообразование</HelpKey> есть только у компаний с профилем цен.</p>
          <HelpCallout kind="see" label="Что вы увидите">Нажмите категорию, чтобы увидеть услуги.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Изменить данные">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Редактировать</HelpKey> вверху справа.</p>
          <HelpCallout kind="see" label="Что вы увидите">Откроется форма с текущими данными. Обязательно только название.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Исправьте и сохраните.</p>
          <HelpCallout kind="see" label="Что вы увидите">Карточка сразу покажет новое.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">У аптеки из 1С карточка открывается на вкладке «Заказы». Название, адрес и телефон такой аптеки меняются в 1С.</HelpCallout>
    </div>
  )
}
