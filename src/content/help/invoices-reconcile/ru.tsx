"use client"

/** Reconciliation with customers — the list, the letter, the difference, the customer's page (Russian; 2026-12-28). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesReconcileHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы не знаете, видят ли клиенты тот же долг, что и вы" goal="Сверить расчёты со всеми и найти разницу">
        Откройте <HelpKey>Счета клиентам</HelpKey> и выберите вид <HelpKey>Сверка</HelpKey>. Кольцо показывает, сколько клиентов согласны. Ниже первыми стоят те, у кого не сходится.
      </HelpScenario>

      <HelpSection title="Как отправить акт">
        <HelpStep n={1}>
          <p>Наверху выберите период: год или квартал. Счета и оплаты уже в программе, акт собирается сам.</p>
          <HelpCallout kind="see" label="Что вы увидите">В строке каждого клиента стоит его долг на последний день периода.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите <HelpKey>Отправить всем</HelpKey>. Снимите отметку с тех, кому не нужно, и отправьте.</p>
          <HelpCallout kind="see" label="Что вы увидите">Письмо уходит с почты вашей компании: в нём PDF и кнопка ответа. Для клиента без почты нажмите <HelpKey>Ссылка</HelpKey> и отправьте её сами, например в WhatsApp.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Молчащим нажмите <HelpKey>Напомнить</HelpKey>. Одному клиенту пишем не чаще раза в день.</p>
          <HelpCallout kind="see" label="Что вы увидите">В строке видно, открывал ли клиент акт.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Что видит клиент">
        <HelpStep n={1}>
          <p>Клиент открывает ссылку без регистрации. Там долг, счета, оплаты и две кнопки: <HelpKey>Всё верно</HelpKey> и <HelpKey>Не сходится</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">В карточке отправленного акта <HelpKey>Как видит клиент?</HelpKey> открывает эту страницу.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если не сходится, клиент выбирает причину: <HelpKey>Нет нашей оплаты</HelpKey>, <HelpKey>Это не наш счёт</HelpKey> или <HelpKey>У нас другой остаток</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Как только он ответит, вам придёт уведомление, а в списке он встанет первым.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как найти разницу">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Найти разницу</HelpKey>. В карточке рядом три цифры: <HelpKey>У вас</HelpKey>, <HelpKey>У клиента</HelpKey>, <HelpKey>Разница</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Под ними слова клиента и платёжка, которую он приложил.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если клиент пишет об оплате, программа ищет её в выписке банка. Видите <HelpKey>Нашлось в банке</HelpKey> — нажмите <HelpKey>Записать в счёт</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Деньги закроют самые старые счета, лишнее станет авансом клиента. Вернуть это можно в «Банке».</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Если в банке такой оплаты нет, нажмите <HelpKey>Записать самому</HelpKey> или <HelpKey>Ответить</HelpKey> клиенту.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ виден на странице клиента и уходит ему письмом.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Когда цифры изменились, нажмите <HelpKey>Отправить новый акт</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Старая ссылка тоже откроет новый акт.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Если нужна подпись на бумаге">
        <HelpStep n={1}>
          <p>В карточке нажмите <HelpKey>PDF</HelpKey>: в акте есть места для подписи и печати обеих сторон.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ по ссылке — не подпись. Если нужен акт с юридической силой, распечатайте PDF и подпишите.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">На каждую валюту свой акт. Черновики и отменённые счета в акт не входят, а деньги, которые клиент заплатил вперёд, входят.</HelpCallout>
      <HelpCallout kind="security">Если у компании включена «Бухгалтерия», долги ведутся там и акты пишутся там же. Список видят те, кому открыты счета, а записать оплату из банка может тот, кто пишет в «Финансы».</HelpCallout>
    </div>
  )
}
