"use client"

/** «Мы платим» (/finance/pay): the list, a new payment, the consent and the payment itself (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBillsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы платите поставщикам" goal="Видеть, кому, сколько и когда платить, и знать, хватит ли денег">
        Откройте в меню <HelpKey>Мы платим</HelpKey>. Сверху стоит, сколько всего нужно заплатить, под ним платежи. Все счета поставщиков в одном списке.
      </HelpScenario>

      <HelpSection title="Хватит ли денег">
        <HelpStep n={1}>
          <p>В полосе <HelpKey>Хватит ли денег?</HelpKey> стоят деньги на счетах, потом просроченные платежи, платежи этой и следующей недели.</p>
          <HelpCallout kind="see" label="Что вы увидите">Написано, до какого дня денег хватит и сколько не хватает, чтобы оплатить всё. Деньги берутся из выписки банка: нет выписки, и CRM сумму не называет.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите на любой столбик.</p>
          <HelpCallout kind="see" label="Что вы увидите">В списке останутся только платежи, посчитанные в нём. Нажмите ещё раз, и вернутся все.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как добавить платёж">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый платёж</HelpKey>. Если есть файл счёта (PDF или фото), выберите его кнопкой <HelpKey>Выбрать файл</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Da Vinci прочитает файл и заполнит поля. Сверьте поля с зелёной меткой с документом рядом, ошибку исправьте.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Файла нет, ответьте на три вопроса: кому, за что и сколько, до какого дня.</p>
          <HelpCallout kind="see" label="Что вы увидите">Чего не хватает, написано рядом с кнопкой. Для аренды и интернета включите <HelpKey>Повторять каждый месяц</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Добавить в список</HelpKey>. Если сумма большая, кнопка называется <HelpKey>Отправить на согласие</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите"><HelpKey>В черновик</HelpKey>: платёж ещё не считается долгом, его можно открыть и дополнить потом.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Счета, пришедшие через e-qaimə">
        <HelpStep n={1}>
          <p>В группе <HelpKey>Нужно проверить</HelpKey> стоят накладные поставщиков, которые никто не смотрел. Нажмите <HelpKey>Проверить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Поля заполнены из накладной. Если такая покупка уже есть в списке, CRM скажет об этом и предложит привязать накладную к тому счёту: долг не запишется дважды.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Согласие руководителя">
        <HelpStep n={1}>
          <p>Под списком написано, с какой суммы нужно согласие. Меняет это администратор.</p>
          <HelpCallout kind="see" label="Что вы увидите">Платёж на такую сумму ждёт ответа руководителя, ему приходит уведомление. Без согласия оплата не записывается.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Руководитель нажимает <HelpKey>Согласен</HelpKey> или <HelpKey>Отказать</HelpKey>. Для отказа нужна причина.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ приходит уведомлением тому, кто добавил платёж. Если сумму потом увеличили, согласие спрашивается снова. На свой платёж согласиться может только администратор.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как оплатить">
        <HelpStep n={1}>
          <p>Нажмите в строке <HelpKey>Оплатить</HelpKey>. Скопируйте номер счёта поставщика и отправьте деньги в своём банке.</p>
          <HelpCallout kind="see" label="Что вы увидите">CRM деньги из банка не отправляет, она записывает оплату.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Выберите, с какого счёта, сколько и когда заплатили, и нажмите <HelpKey>Оплатил, записать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Можно платить частями: остаток останется в списке. Ошибочную оплату снимает администратор.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Чтобы оплатить несколько, нажмите <HelpKey>Оплатить на этой неделе</HelpKey>. <HelpKey>Список для банка</HelpKey>: файл Excel с номерами счетов.</p>
          <HelpCallout kind="see" label="Что вы увидите">Когда загрузите выписку банка, CRM найдёт в ней оплату и напишет, что банк подтвердил.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Другие виды списка">
        <HelpStep n={1}>
          <p><HelpKey>По поставщикам</HelpKey>: кому и сколько вы должны и на сколько дней опаздывает самый старый долг.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Каждый месяц</HelpKey>: платежи, которые создаются сами. Переключатель справа останавливает и включает.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Платежи видят те, кому открыты «Финансы». Добавляют и записывают оплату администратор, менеджер и финансист. Удалить платёж и снять записанную оплату может только администратор. Файлы хранятся зашифрованными.</HelpCallout>
    </div>
  )
}
