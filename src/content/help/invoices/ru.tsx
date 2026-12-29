"use client"

/** Customer invoices — the list, who owes, what repeats every month (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы выставляете счета клиентам" goal="Видеть, кто сколько должен, и получать деньги вовремя">
        Откройте <HelpKey>Счета клиентам</HelpKey>. Сверху стоит долг клиентов, под ним список счетов.
      </HelpScenario>

      <HelpSection title="Как читать долг">
        <HelpStep n={1}>
          <p>В тёмной панели видно общий долг и сколько из него просрочено. Другая валюта пишется отдельно и с манатами не складывается.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Нажмите на столбик: срок не настал, до 30, 31–60 или больше 60 дней.</p>
          <HelpCallout kind="see" label="Что вы увидите">В списке останутся только те счета, что посчитаны в этом столбике. Нажмите ещё раз, и вернутся все.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Как напомнить о просрочке">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Напомнить просрочившим</HelpKey>, проверьте список и нажмите <HelpKey>Отправить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">По каждому счёту уходит одно напоминание. Кому WhatsApp, а кому письмо, написано в строке. Клиент, который уже ответил, стоит без галочки. Кому сегодня уже напомнили, второй раз не предлагаются.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Чтобы написать одному, нажмите <HelpKey>Напомнить</HelpKey> в его строке. Текст письма можно изменить, а вместо письма выбрать WhatsApp.</p>
          <HelpCallout kind="see" label="Что вы увидите">Если напоминания в WhatsApp включены, сообщение уйдёт само с номера компании. Если нет, WhatsApp откроется с готовым текстом, и отправляете вы.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Когда пришли деньги">
        <HelpStep n={1}>
          <p>Нажмите <HelpKey>Оплатили</HelpKey> в строке счёта. Сумма уже равна остатку, день сегодняшний; если заплатили иначе, измените и нажмите <HelpKey>Записать оплату</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Оплаченный полностью счёт уйдёт в «Оплачены», оплаченный частично останется с остатком. Администратор может вернуть ошибку кнопкой <HelpKey>Отменить</HelpKey> прямо в сообщении.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Другие виды списка">
        <HelpStep n={1}>
          <p><HelpKey>Дебиторская задолженность</HelpKey>: кто должен и сколько дней самому старому долгу. Кнопка <HelpKey>Его счета</HelpKey> раскрывает счета клиента.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Каждый месяц</HelpKey>: счета, которые создаются сами: сколько и в какие дни. <HelpKey>Открыть</HelpKey> показывает все месяцы клиента, там же меняют цену, пропускают месяц и останавливают.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Сверка</HelpKey>: видит ли клиент тот же долг, что и вы. Всем уходит акт, клиент отвечает по ссылке, а если не сходится, программа показывает разницу.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Цифры</HelpKey> показывают графики, <HelpKey>Excel</HelpKey> выгружает выбранные счета файлом.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Счета видят те, кому открыты «Финансы». Писать, напоминать и записывать оплату могут администратор, менеджер и финансист.</HelpCallout>
    </div>
  )
}
