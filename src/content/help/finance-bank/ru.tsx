"use client"

/** Finance → Bank: the statement, the questions, came and went, the cash desk (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceBankHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы бухгалтер или владелец бизнеса" goal="Знать, сколько денег на счетах и в кассе, и не отмечать оплаты руками">
        Откройте в меню <HelpKey>Банк</HelpKey>. Вы загружаете выписку из интернет-банка: CRM показывает остаток, находит, какие счета оплачены, а чего не знает — спрашивает у вас.
      </HelpScenario>

      <HelpSection title="Как загрузить выписку">
        <HelpStep n={1}>
          <p>Если счёта ещё нет, нажмите <HelpKey>Добавить счёт</HelpKey>: достаточно названия, банка и валюты.</p>
          <HelpCallout kind="see" label="Что вы увидите">Счёт появляется наверху, рядом с остатками.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Скачайте в интернет-банке выписку за нужные дни: Excel (.xlsx), CSV, MT940 или файл для 1С. PDF не подходит.</p>
          <HelpCallout kind="see" label="Что вы увидите">Файл лежит у вас на компьютере. С самим банком CRM не связана.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Загрузить выписку</HelpKey>, выберите счёт, потом <HelpKey>Выбрать файл</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Написано, сколько строк прочитано и сколько из них новых, остаток обновился.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Если CRM видит такую таблицу впервые, она покажет столбцы. Проверьте под каждым, что в нём, и нажмите <HelpKey>Верно, читать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ запоминается: в следующей выписке этого банка она не спросит.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Подтвердите то, что CRM нашла сама">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Посмотреть и подтвердить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В каждой строке — какой счёт оплачен и почему CRM так думает: номер, VÖEN, сумма.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Снимите галочку с сомнительного и нажмите <HelpKey>Подтвердить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Оплаты записаны днём из банка, долг по счетам уменьшился. Строка без галочки ушла в вопросы.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Ответьте на вопросы">
        <HelpStep n={1}>
          <p>На вкладке <HelpKey>Вопросы</HelpKey> стоит один вопрос: что написал банк и что думает CRM. Если верно, нажмите <HelpKey>Да, это он</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Оплата записана. Если денег меньше, чем в счёте, заранее написано, сколько останется долга.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если это другое, выберите рядом: <HelpKey>Комиссия банка</HelpKey>, <HelpKey>Зарплата</HelpKey>, <HelpKey>Налоги</HelpKey>, <HelpKey>Перевод на свой счёт</HelpKey> или <HelpKey>Другой счёт</HelpKey> и <HelpKey>Счёт поставщика</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Перевод между своими счетами не считается ни приходом, ни расходом. Когда такая операция повторится, CRM предложит ваш прежний ответ.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Не знаете — <HelpKey>Не знаю, потом</HelpKey>. Записывать не нужно ничего — <HelpKey>Не учитывать эту строку</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Открывается следующий вопрос. Пропущенный остаётся в списке.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Если один перевод оплатил несколько счетов">
        <HelpStep n={1}>
          <p>Когда клиент оплатил несколько счетов одним переводом, CRM сама отмечает эти счета. Проверьте и, если нужно, поменяйте галочки. Если CRM этого не предложила, нажмите рядом с вопросом <HelpKey>Несколько счетов</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Цветная полоса показывает, как делятся деньги. Под каждым счётом написано, закроется он полностью или сколько останется долга.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если деньги остались, выберите, что это: аванс, другой доход или лишнее, что вы вернёте. Потом нажмите «Да, записать на 2 счёта» (на кнопке стоит число счетов).</p>
          <HelpCallout kind="see" label="Что вы увидите">У каждого счёта своя оплата днём из банка. Ошиблись — <HelpKey>Ошибка, вернуть всё</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Если остался аванс, откройте следующий отправленный счёт этого клиента и нажмите «Записать 100,00 ₼ из аванса».</p>
          <HelpCallout kind="see" label="Что вы увидите">Долг по счёту уменьшился, а в банке ничего не изменилось: эти деньги пришли раньше. Так же работает то, что вы отправили поставщику вперёд.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Приход и расход">
        <HelpStep n={1}>
          <p>Откройте <HelpKey>Приход и расход</HelpKey> и выберите месяц, счёт или кассу.</p>
          <HelpCallout kind="see" label="Что вы увидите">Три цифры сверху — сумма списка под ними. Нажмите <HelpKey>Пришло</HelpKey> или <HelpKey>Ушло</HelpKey>, и останется только эта сторона.</HelpCallout>
        </HelpStep>
        <dl className="rounded-md border p-3">
          <HelpDef term="Банк подтвердил">Деньги есть в выписке, и сказано, что это.</HelpDef>
          <HelpDef term="Не проверено">Деньги есть в выписке, но ещё не сказано, что это. В сумму они входят.</HelpDef>
          <HelpDef term="В выписке нет">Оплата записана руками, но в выписке за этот день её нет. Проверьте: возможно, деньги не ушли.</HelpDef>
          <HelpDef term="День неизвестен">Счёт отмечен оплаченным, а сама оплата не записана. Стоит в дне самого счёта.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Счета и касса">
        <HelpStep n={1}>
          <p>На вкладке <HelpKey>Счета в банке</HelpKey> нажмите у кассы <HelpKey>Пересчитать</HelpKey> и напишите, сколько в ней денег.</p>
          <HelpCallout kind="see" label="Что вы увидите">Касса появляется рядом с остатками. Записанные потом оплаты наличными меняют её сами.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Загруженные файлы лежат ниже: <HelpKey>Скачать</HelpKey> вернёт файл.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если ни на одну строку ещё не ответили, администратор может удалить выписку.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как проверить расходы">
        <HelpStep n={1}>
          <p>Откройте вверху вкладку <HelpKey>Проверка расходов</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">CRM показывает расходы из выписок за 12 месяцев, на которые стоит посмотреть: один платёж ушёл дважды, ежемесячный платёж подорожал, сумма без документа уходит каждый месяц.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>На каждой карточке выберите ответ: что вы сделаете или что расход верный.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ запоминается, карточка уходит вниз. <HelpKey>Вернуть</HelpKey> возвращает её. Сама CRM ничего не отменяет и денег обратно не просит.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как исправить ошибку">
        <HelpStep n={1}>
          <p>Сразу после ответа нажмите <HelpKey>Вернуть</HelpKey> в сообщении внизу экрана.</p>
          <HelpCallout kind="see" label="Что вы увидите">Строка снова ждёт ответа, записанная оплата снята.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Позже это делает администратор: открывает оплату в списке <HelpKey>Приход и расход</HelpKey> и нажимает <HelpKey>Ошибка, проверить заново</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">У оплаты, записанной руками, кнопка называется <HelpKey>Отменить оплату</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Если работает и «Бухгалтерия»">
        <HelpStep n={1}>
          <p>Если счёт ведёт учёт, на его выписку отвечают только в «Бухгалтерии»: одна операция не записывается дважды. Туда ведёт кнопка <HelpKey>Открыть выписку</HelpKey>. Здесь по-прежнему видно все деньги, которые пришли и ушли.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Фильтр <HelpKey>Нет в учёте</HelpKey> показывает оплаты клиентов, которые записаны здесь, но в учёт не попали, например оплату картой. Кнопка <HelpKey>Принять</HelpKey> открывает уже заполненный документ.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>Счета, которые учёт не ведёт, например долларовый, проверяют здесь, как раньше.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Повторная загрузка той же выписки не создаёт дублей: CRM узнаёт строки, которые уже есть.</li>
          <li>Если оплату уже записали руками, CRM свяжет с ней строку банка, а не запишет второй раз.</li>
          <li>Если выписке больше недели, это написано рядом со счётом.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Выписку видят сотрудники, которым открыты «Финансы». Файл хранится зашифрованным. На вопросы отвечают те, кто может записывать оплаты.</HelpCallout>
    </div>
  )
}
