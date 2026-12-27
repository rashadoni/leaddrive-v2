"use client"

/** The correction of customer invoice (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceEditHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы исправляете счёт" goal="Исправить ошибку, не трогая остального">
        Откройте счёт и нажмите <HelpKey>Изменить</HelpKey>. Это та же форма, что у нового счёта, только заполненная.
      </HelpScenario>

      <HelpSection title="Что можно изменить">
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
        </HelpStep>
        <HelpStep n={4}>
          <p>Нажмите <HelpKey>Сохранить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Остаток пересчитается сам, оплаты останутся. По прежней ссылке клиент увидит исправленный счёт.</HelpCallout>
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

      <HelpCallout kind="security">Полностью оплаченный счёт не изменяется. Если нужно, сделайте новый через <HelpKey>Ещё</HelpKey> → <HelpKey>Сделать копию</HelpKey>.</HelpCallout>
    </div>
  )
}
