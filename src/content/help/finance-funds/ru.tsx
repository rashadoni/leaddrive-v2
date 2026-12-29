"use client"

/** «Ayrılmış pul» (/finance/funds): what is free, an envelope and how it fills, what the bank sent (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceFundsHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за деньги компании" goal="Знать, сколько денег на самом деле свободно, и не потратить налоги и зарплату">
        Откройте в меню <HelpKey>Целевые фонды</HelpKey>. Вверху написано, сколько свободно: то, что есть на счетах и в кассе, минус отложенное. Деньги остаются на вашем счёте, CRM ничего в банке не переводит.
      </HelpScenario>

      <HelpSection title="Создайте конверт">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Новый конверт</HelpKey> и выберите, на что откладываете: <HelpKey>Налоги</HelpKey>, <HelpKey>Зарплата</HelpKey>, <HelpKey>Резерв</HelpKey> или другое.</p>
          <HelpCallout kind="see" label="Что вы увидите">Для налогов и зарплаты CRM сама подставит примерную сумму: по накладным и по прошлым месяцам. Её можно изменить.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Впишите сумму и день, к которому она нужна. Нужна каждый месяц — поставьте галочку под днём.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если день не указать, CRM скажет, когда соберётся.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>На вопрос <HelpKey>Как пополнять?</HelpKey> выберите <HelpKey>Процент с каждой оплаты</HelpKey>, <HelpKey>Сумма каждый месяц</HelpKey> или <HelpKey>Буду сам</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Справа сразу видно: соберётся ли сумма к сроку или сколько не хватит.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Нажмите <HelpKey>Создать конверт</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Конверт появится в списке. Дальше доля с каждой новой оплаты клиента откладывается сама.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Отложите и возьмите">
        <HelpStep n={1}>
          <p>Нажмите на конверте <HelpKey>Отложить</HelpKey> или <HelpKey>Взять</HelpKey> и впишите сумму.</p>
          <HelpCallout kind="see" label="Что вы увидите">Пока вы пишете, видно, сколько останется свободно. Больше, чем есть, отложить нельзя.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Ошиблись — нажмите <HelpKey>Вернуть</HelpKey> в сообщении внизу.</p>
          <HelpCallout kind="see" label="Что вы увидите">Всё станет как было. Через десять минут это может сделать только администратор.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Когда банк перевёл налог или зарплату">
        <HelpStep n={1}>
          <p>CRM спросит, взять ли эту сумму из конверта. Нажмите <HelpKey>Да, взять</HelpKey> или <HelpKey>Нет, пусть лежат</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Вопрос стоит здесь и в разделе «Банк». Без ответа CRM ничего не берёт.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Когда вы записываете оплату в разделе «Кредиторская задолженность», конверт уже выбран. Не нужно — нажмите <HelpKey>Не брать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Вернёте оплату — деньги вернутся и в конверт.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Покупка оплачена — на конверте написано <HelpKey>Оплачено</HelpKey>. Закройте его или нажмите <HelpKey>Изменить</HelpKey> и впишите новую цель.</p>
          <HelpCallout kind="see" label="Что вы увидите">Конверт на каждый месяц после оплаты сам начинает копить на следующий.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Откройте конверт">
        <HelpStep n={1}>
          <p>Нажмите на название конверта.</p>
          <HelpCallout kind="see" label="Что вы увидите">Как он наполнялся по месяцам, сколько будет к сроку и откуда каждая сумма.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>В блоке <HelpKey>Пополняется сам</HelpKey> выключите или включите правило.</p>
          <HelpCallout kind="see" label="Что вы увидите">После включения считаются только новые оплаты.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Конверт больше не нужен — нажмите <HelpKey>Закрыть конверт</HelpKey>. Это делает администратор.</p>
          <HelpCallout kind="see" label="Что вы увидите">Деньги из него снова свободны, история остаётся.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>Если за неделю до срока денег не хватает, CRM предупредит администратора. Свободные деньги считаются по выписке банка: без неё эта цифра не показывается. Разные валюты не складываются.</p>
    </div>
  )
}
