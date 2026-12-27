"use client"

/** Finance → A/P: a supplier's bill — entered, corrected, paid (2026-12-14). The figures above the list are in "finance-overview". */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBillsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы бухгалтер или владелец бизнеса" goal="Знать, кому и сколько вы должны, и держать сами счета под рукой">
        Откройте <HelpKey>Финансы</HelpKey> и вкладку <HelpKey>Кредиторка (A/P)</HelpKey>. Здесь стоят счета, которые выставили вам поставщики.
      </HelpScenario>

      <HelpSection title="Как внести счёт">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый счёт</HelpKey> и начните вводить название поставщика.</p>
          <HelpCallout kind="see" label="Что вы увидите">Список ваших поставщиков. Нет нужного — его можно создать здесь же. Можно и просто оставить название: счёт сохранится без карточки поставщика.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Укажите номер, за что счёт, сумму, валюту и дату счёта. Если известен срок оплаты, поставьте и его.</p>
          <HelpCallout kind="see" label="Что вы увидите">Чего не хватает, написано красным у самого поля.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Прикрепить файл</HelpKey> и выберите счёт поставщика: PDF, фото, Excel или Word, до 9 МБ каждый, не больше десяти. Затем <HelpKey>Создать счёт</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Счёт появится в списке. Скрепка рядом с номером показывает, сколько файлов приложено.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как заполнить счёт из файла">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый счёт</HelpKey> и вверху окна кнопкой <HelpKey>Выбрать файл</HelpKey> выберите счёт поставщика: PDF или фото (JPG, PNG, WEBP). То же окно открывает кнопка <HelpKey>Da Vinci</HelpKey> в верхней панели — «Прочитать счёт поставщика из файла».</p>
          <HelpCallout kind="see" label="Что вы увидите">До полуминуты — надпись «читаю», потом заполненные поля: поставщик, номер, сумма, валюта, дата. Файл стоит рядом с полями — чтобы сверить.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Посмотрите на пометку у каждого поля: <HelpKey>из файла</HelpKey> — значение взято из файла; <HelpKey>в файле нет</HelpKey> — в файле этого нет, поле пустое; <HelpKey>не прочиталось</HelpKey> — в файле есть, но прочитать не получилось. Пустое заполните сами, ошибку исправьте.</p>
          <HelpCallout kind="see" label="Что вы увидите">Как только вы меняете поле, пометка исчезает: это уже написали вы.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Сохранить черновиком</HelpKey>. Если всё верно, в списке у этой строки нажмите <HelpKey>В работу</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Счёт в списке со статусом «Черновик», прочитанный файл приложен к нему. Черновик не считается долгом и не бывает просроченным — только после «В работу».</HelpCallout>
        </HelpStep>
        <HelpCallout kind="security">Da Vinci сам ничего не сохраняет и не платит и не придумывает того, чего в файле нет. Чтение оплачивается из лимита ИИ компании («Настройки → ИИ и расходы»).</HelpCallout>
      </HelpSection>

      <HelpSection title="Как исправить счёт">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Изменить</HelpKey> в строке счёта или сам его номер.</p>
          <HelpCallout kind="see" label="Что вы увидите">То же окно с заполненными полями, файлами и списком оплат.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Поправьте, что нужно, и нажмите <HelpKey>Сохранить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Остаток и статус пересчитаются сами. Оплаты остаются на месте.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как записать оплату">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Оплатить</HelpKey>. Сумма — сколько осталось, день — сегодня; поменяйте, если платили иначе.</p>
          <HelpCallout kind="see" label="Что вы увидите">Остаток уменьшится, а оплата встанет в «Обзор» и «Платежи» тем днём, который вы указали.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Что CRM не даст сделать">
        <ul className="list-disc space-y-1 pl-5">
          <li>Поменять валюту счёта, по которому уже есть оплаты.</li>
          <li>Поставить сумму меньше уже оплаченной.</li>
          <li>Оплатить больше, чем осталось, или оплатить счёт второй раз: ни кнопкой, ни платёжным поручением.</li>
          <li>Отменить счёт, по которому есть оплата. Сначала администратор снимает её: <HelpKey>Изменить</HelpKey> → «Оплаты по счёту» → <HelpKey>Снять</HelpKey>.</li>
          <li>Внести второй счёт того же поставщика с тем же номером в том же году. У другого поставщика номер может совпадать.</li>
        </ul>
      </HelpSection>

      <HelpCallout kind="security">Счёт и его файлы видят те, кому открыты «Финансы». Файлы хранятся зашифрованными. Удалить счёт или файл может только администратор; вместе со счётом удаляются его оплаты и файлы.</HelpCallout>
    </div>
  )
}
