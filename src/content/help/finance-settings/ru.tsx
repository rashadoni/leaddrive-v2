"use client"

/** «Maliyyə parametrləri» (/finance/settings): the invoice on its own sheet, its letter, where the alerts come (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceSettingsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отправляете клиентам счета от имени компании" goal="Чтобы счёт, письмо и уведомления о деньгах были такими, как нужно вам">
        В меню откройте <HelpKey>Настройки финансов</HelpKey>. На первой вкладке стоит сам счёт, который получает клиент: нажмите на место, которое хотите изменить, и справа откроется вопрос.
      </HelpScenario>

      <HelpSection title="Новая компания: три вопроса">
        <HelpStep n={1}>
          <p>Введите VÖEN и нажмите <HelpKey>Найти</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Название и адрес приходят из налоговой и сразу видны на счёте.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Впишите IBAN и название банка, нажмите <HelpKey>Дальше</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Неверный IBAN станет красным: CRM проверяет цифры сама.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Ответьте на вопрос <HelpKey>Вы плательщик НДС?</HelpKey> и нажмите <HelpKey>Готово</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Итог счёта меняется сразу. Можно выписывать первый счёт.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Измените одно место счёта">
        <HelpStep n={1}>
          <p>Нажмите на листе название компании, номер, срок, счёт в банке или подпись. Можно выбрать и из списка <HelpKey>Что изменить?</HelpKey></p>
          <HelpCallout kind="see" label="Что вы увидите">Всё, что вы пишете, сразу видно на листе, над ним стоит «Ещё не сохранено».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Сохранить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Новые счета уходят в таком виде. У отправленных номер и срок не меняются.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Рядом со словом <HelpKey>Цвет</HelpKey> выберите цвет, а в разделе <HelpKey>Ваша компания</HelpKey> нажмите <HelpKey>Загрузить логотип</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Цвет и логотип одинаковы на листе, в PDF, в письме и на странице, которую открывает клиент.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>В разделе <HelpKey>Подпись и печать</HelpKey> загрузите фото на белой бумаге.</p>
          <HelpCallout kind="see" label="Что вы увидите">Белый фон CRM уберёт сама. Подпись и печать стоят в счёте и письмах, которые уходят клиенту.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Включите оплату картой">
        <HelpStep n={1}>
          <p>Откройте <HelpKey>Оплата картой</HelpKey> и введите логин и пароль, которые дал Kapital Bank.</p>
          <HelpCallout kind="see" label="Что вы увидите">Банк даёт их, когда вы заключаете с ним договор.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Проверить и включить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">CRM сначала спросит банк. Если данные неверные, ничего не включится и будет написано почему.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Напишите письмо">
        <HelpStep n={1}>
          <p>Откройте вкладку <HelpKey>Письмо</HelpKey>, нажмите на текст и пишите.</p>
          <HelpCallout kind="see" label="Что вы увидите">Цветные места (компания, номер, сумма, срок) CRM заполняет сама для каждого клиента.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Удалённое место верните кнопкой справа, потом нажмите <HelpKey>Отправить себе</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Пробное письмо придёт на ваш адрес. Клиенту ничего не уходит.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Куда слать уведомления?">
        <HelpStep n={1}>
          <p>На вкладке <HelpKey>Уведомления</HelpKey> у каждой строки выберите <HelpKey>В программе</HelpKey>, <HelpKey>Telegram</HelpKey> или <HelpKey>Письмо</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Каждое нажатие сохраняется сразу, справа видно, как придёт уведомление.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>В блоке <HelpKey>Подключите Telegram</HelpKey> нажмите <HelpKey>Подключить</HelpKey> и добавьте бота в вашу финансовую группу.</p>
          <HelpCallout kind="see" label="Что вы увидите">CRM сама найдёт группу и покажет её название. Номера переписывать не нужно.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Рядом с группой нажмите <HelpKey>Слать сюда</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В группу придёт пробное сообщение. Если бота уберут из группы, здесь будет написано.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>Счёт, письмо и оплату картой меняет администратор, уведомления — ещё и тот, кто ведёт финансы. Реквизиты те же, что «Наши реквизиты» в договорах: измените в одном месте, изменится и в другом.</p>
    </div>
  )
}
