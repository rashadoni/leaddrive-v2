"use client"

/** «Məhsul üzrə qazanc» (/reports/products): sales less the cost of goods, by product. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function ProductProfitHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы отвечаете за продажи компании" goal="Увидеть, какой товар зарабатывает, а какой продаётся в убыток">
        Откройте в меню <HelpKey>Прибыль по товарам</HelpKey>. Сверху назван товар, который приносит самый большой убыток; если таких нет, это тоже сказано.
      </HelpScenario>

      <HelpSection title="Как читать отчёт">
        <HelpStep n={1}>
          <p>Выберите период: этот месяц, прошлый месяц, этот квартал или этот год.</p>
          <HelpCallout kind="see" label="Что вы увидите">Продажи, себестоимость и прибыль считаются по проведённым документам этих дней, без НДС. Возвращённый товар вычитается.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите на строку товара.</p>
          <HelpCallout kind="see" label="Что вы увидите">Откроются продажи, себестоимость, средняя цена и прибыль на одной штуке. У убыточного написано, ниже какой цены продавать нельзя.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Нажмите <HelpKey>Убыточные</HelpKey> или <HelpKey>Больше продаж</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Порядок меняется: сначала убыточные или самые продаваемые.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Нажмите <HelpKey>Excel</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Те же цифры скачаются таблицей.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Что важно знать">
        <p>Аренды, зарплаты и других расходов здесь нет: считается прибыль самого товара. Товар без себестоимости стоит ниже отдельно, прибыль ему не придумывается.</p>
      </HelpSection>
    </div>
  )
}
