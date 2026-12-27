"use client"

/** A new customer invoice — three questions (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceCreateHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы пишете новый счёт" goal="Подготовить и отправить счёт за минуту">
        <HelpKey>Счета клиентам</HelpKey> → <HelpKey>Новый счёт</HelpKey>. Слева три вопроса, справа сам документ: всё, что пишете, сразу видно на нём.
      </HelpScenario>

      <HelpSection title="Как заполнить">
        <HelpStep n={1}>
          <p>«Кому?»: нажмите одного из последних клиентов или начните писать название.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если компании ещё нет, её можно создать прямо здесь.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«За что?»: нажмите товар из каталога или напишите сами через <HelpKey>Пустая строка</HelpKey>. Поправьте количество и цену.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сумма справа считается сразу. Нужен НДС: включите переключатель под строками, цены пишутся без НДС.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>«До какого дня оплатить?»: выберите число дней или нажмите <HelpKey>Другой день</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если такой счёт нужен каждый месяц, включите <HelpKey>Повторять каждый месяц</HelpKey>: со следующего месяца черновик появится сам.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Нажмите <HelpKey>Проверить и отправить</HelpKey>. Если отправлять рано, нажмите <HelpKey>В черновик</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Счёт сохранится, и откроется форма отправки. Клиенту он уйдёт, только когда вы отправите его там.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Дополнительно">
        <HelpStep n={1}>
          <p>Контакт, сделка, договор, скидка, валюта, язык документа, подписант и примечание лежат под <HelpKey>Дополнительно</HelpKey>. Ничего из этого не обязательно.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нужны пояснение или скидка к одной строке: нажмите под ней <HelpKey>Добавить пояснение или скидку</HelpKey>.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Реквизиты и печать вашей компании берутся из раздела «Настройки счетов».</HelpCallout>
    </div>
  )
}
