"use client"

/** Finance → E-qaimə: bringing the invoices in, answering, writing to payments, checks, purchases (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceEQaimeHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы бухгалтер или владелец бизнеса" goal="Видеть электронные накладные рядом с платежами и не переписывать их руками">
        Откройте в меню <HelpKey>E-qaimə</HelpKey>. Накладные с портала e-Taxes стоят здесь по делам: какая ждёт вашего ответа, какой ещё нет в платежах, что уже оплачено.
      </HelpScenario>

      <HelpSection title="Как загрузить накладные">
        <HelpStep n={1}>
          <p>В первый раз нажмите <HelpKey>Установить расширение</HelpKey> и сделайте четыре шага. Это делают на компьютере, в Google Chrome. Распакованную папку потом не удаляйте: расширение работает из неё. «Режим разработчика», который вы включите в Chrome, тоже оставьте включённым.</p>
          <HelpCallout kind="see" label="Что вы увидите">Справа внизу на портале появится кнопка «LeadDrive · e-qaimə».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Войдите в e-Taxes как обычно, по ASAN İmza, и выберите период.</p>
          <HelpCallout kind="see" label="Что вы увидите">Расширение само прочитает накладные, и они появятся в LeadDrive. Пароль от портала оно не просит.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Потом нажимайте <HelpKey>Обновить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Наверху написано, когда и кем накладные прочитаны в последний раз.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Если над страницей написано <HelpKey>Вышла новая версия расширения</HelpKey>, нажмите <HelpKey>Как обновить</HelpKey> и сделайте четыре шага.</p>
          <HelpCallout kind="see" label="Что вы увидите">Старое расширение вы убираете, новое ставите из файла. После обновления страницы сообщение пропадёт. Само расширение не обновляется.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Чтобы накладные приходили сами">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Пусть обновляются сами</HelpKey>, потом <HelpKey>Войти на портал</HelpKey> и войдите один раз с ASAN İmza.</p>
          <HelpCallout kind="see" label="Что вы увидите">Пока Chrome и вкладка портала открыты, новые накладные читаются сами: по умолчанию каждые 15 минут, с 9 до 18, в рабочие дни.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Настроить</HelpKey>, чтобы выбрать часы, как часто читать и кому сообщать о новой накладной.</p>
          <HelpCallout kind="see" label="Что вы увидите">Рядом написано, как пройдёт ваш день. Накладные программа сама не подтверждает и в платежи не записывает.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Если написано <HelpKey>Портал закрыл вход</HelpKey>, нажмите <HelpKey>Войти снова</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Накладные за пропущенное время тоже прочитаются. Если не войти, программа напомнит уведомлением.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Ответьте на накладные">
        <HelpStep n={1}>
          <p>Наверху списка стоят те, что <HelpKey>Ждут вашего ответа</HelpKey>: самая старая первой. Нажмите <HelpKey>Открыть e-Taxes</HelpKey> и подтвердите или отклоните её на портале.</p>
          <HelpCallout kind="see" label="Что вы увидите">LeadDrive на портале ничего не подписывает и не меняет: ответ даёте только вы.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Вернитесь и нажмите <HelpKey>Обновить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Подтверждённая накладная переходит в <HelpKey>Нет в платежах</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Отправьте e-qaimə из счёта">
        <HelpStep n={1}>
          <p>Если эта возможность открыта вашей компании, на карточке счёта есть кнопка <HelpKey>Отправить e-qaimə</HelpKey>. Для нескольких счетов откройте на странице «E-qaimə» раздел <HelpKey>К отправке</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Товары, сумма и НДС переходят из счёта сами. Недостающий налоговый код спрашивают один раз и запоминают.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Загрузить на портал</HelpKey> и войдите в e-Taxes как своя компания.</p>
          <HelpCallout kind="see" label="Что вы увидите">Расширение записывает на портал черновик. Без подписи ничего не уходит. Если портал не примет, причина будет в LeadDrive.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>На портале, в окне LeadDrive, нажмите <HelpKey>Подписать</HelpKey>. Если код из четырёх цифр совпал с кодом в телефоне, введите там PIN2.</p>
          <HelpCallout kind="see" label="Что вы увидите">Номер e-qaimə встаёт в счёт. PIN в LeadDrive не попадает. Ответ клиента принесёт <HelpKey>Обновить</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Запишите накладную в платежи">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>В платежи</HelpKey> и выберите, до какого дня заплатить: <HelpKey>Сегодня</HelpKey>, через 15 или 30 дней, <HelpKey>Другой день</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">До нажатия написано, какая сумма и с каким сроком появится в разделе «Кредиторская задолженность».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Записать в платежи</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ошиблись — <HelpKey>Вернуть</HelpKey> в сообщении внизу. Платить по этой накладной не нужно — <HelpKey>Платить не нужно</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Если такой счёт уже записан руками, на строке стоит <HelpKey>Ответить</HelpKey>. Это он — нажмите <HelpKey>Да, это она</HelpKey>, другой — <HelpKey>Нет, другая покупка</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Накладная привязывается к записанному счёту, и долг не становится двойным.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Откройте накладную">
        <HelpStep n={1}>
          <p>Нажмите на имя компании в списке.</p>
          <HelpCallout kind="see" label="Что вы увидите">Товары, количество и цена, как на самой накладной, её PDF, платёж и путь от прихода до оплаты.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Посмотрите блок <HelpKey>Цена выросла</HelpKey> или <HelpKey>Цена снизилась</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">С какой цены и на сколько изменился товар с прошлой покупки у этого же поставщика.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Проверьте, с кем работаете">
        <HelpStep n={1}>
          <p>Откройте вкладку <HelpKey>Проверка</HelpKey> и нажмите кнопку проверки: за раз до 10 компаний.</p>
          <HelpCallout kind="see" label="Что вы увидите">LeadDrive спрашивает открытый реестр налоговой: работает ли компания, есть ли просроченный долг, нет ли её в списке рискованных.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>У компании с замечанием нажмите <HelpKey>Посмотреть</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Это повод посмотреть, а не обвинение. Непроверенную компанию экран чистой не называет.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Закупки и продажи">
        <HelpStep n={1}>
          <p>Откройте вкладку <HelpKey>Закупки и продажи</HelpKey> и выберите месяц или год.</p>
          <HelpCallout kind="see" label="Что вы увидите">Сколько куплено без НДС и насколько это больше или меньше тех же дней прошлого месяца.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Посмотрите <HelpKey>У чего изменилась цена?</HelpKey>, <HelpKey>У кого покупаете</HelpKey> и <HelpKey>Что покупаете</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Переплата посчитана с цены до выбранного периода.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Что значат группы">
        <dl className="rounded-md border p-3">
          <HelpDef term="Нет в платежах">Накладная подтверждена, но в разделе «Кредиторская задолженность» её ещё нет.</HelpDef>
          <HelpDef term="Записаны и оплачены">Платёж записан или оплачен, накладная принята в учёт или платить по ней не нужно.</HelpDef>
          <HelpDef term="Клиент отклонил">Исходящая накладная, от которой клиент отказался: на e-Taxes эта продажа не считается.</HelpDef>
          <HelpDef term="Отменены">Ни в одну сумму не входят.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Чтобы скачать накладные таблицей, нажмите <HelpKey>Excel</HelpKey>: каждый товар отдельной строкой.</li>
          <li>Если накладные нескольких ваших компаний, выберите нужную наверху.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">Накладные видят сотрудники, которым открыты «Финансы». Записывают в платежи и проверяют компании те, кто может записывать оплаты.</HelpCallout>
    </div>
  )
}
