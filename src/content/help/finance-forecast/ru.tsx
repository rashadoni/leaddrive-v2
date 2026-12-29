"use client"

/** «Pul proqnozu» (/finance/forecast): the thirteen weeks, what can be done, «what if» and Monday's letter. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceForecastHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за деньги компании" goal="Заранее увидеть, на какой неделе денег не хватит">
        Откройте в меню <HelpKey>Прогноз денежного потока</HelpKey>. Вверху написано, какая неделя самая трудная и сколько не хватит.
      </HelpScenario>

      <HelpSection title="Как смотреть на 13 недель">
        <HelpStep n={1}>
          <p>Загрузите последнюю выписку банка в разделе <HelpKey>Банк</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Прогноз начинается с её остатка. Без выписки CRM суммы не называет.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите на любой столбец.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ниже откроется эта неделя: от кого придут деньги, кому уйдут и по какому документу. Строка со знаком «≈» — среднее за последние 3 месяца, документа ещё нет.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Выберите <HelpKey>Запас</HelpKey> кнопками − и +.</p>
          <HelpCallout kind="see" label="Что вы увидите">Недели, когда денег остаётся меньше, станут жёлтыми.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Что делать с трудной неделей">
        <HelpStep n={1}>
          <p>В блоке <HelpKey>Что можно сделать?</HelpKey> нажмите <HelpKey>Посчитать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Столбцы изменятся: видно, что будет, если собрать долг или договориться с поставщиком. Это ничего не платит и не записывает.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Откройте счёт или платёж по ссылке рядом.</p>
          <HelpCallout kind="see" label="Что вы увидите">Само дело делается там: вы напоминаете клиенту или меняете день оплаты.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Что будет, если…">
        <HelpStep n={1}>
          <p>Откройте вид <HelpKey>Что будет, если…</HelpKey>, выберите филиал, кредит или сотрудника и впишите суммы.</p>
          <HelpCallout kind="see" label="Что вы увидите">Появятся три сценария: доход как вы ожидаете, чуть больше и заметно меньше. Видно, за сколько месяцев окупится и на какой неделе не хватит денег.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Письмо по понедельникам">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Письмо по понедельникам</HelpKey>, выберите, кому оно уйдёт, и включите его.</p>
          <HelpCallout kind="see" label="Что вы увидите">Каждый понедельник в 8 утра уходит письмо на одну страницу. <HelpKey>Отправить мне сейчас</HelpKey> шлёт его сразу и только вам.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>Просроченный долг в прогноз не входит: пока деньги не пришли, рассчитывать на них нельзя. Разные валюты не складываются.</p>
    </div>
  )
}
