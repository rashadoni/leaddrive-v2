"use client"

/** One customer invoice (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceDetailHelpRu() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Вы открыли один счёт" goal="Понять, что со счётом, и сделать следующий шаг">
        Нажмите имя клиента в списке. В тёмной панели стоят состояние счёта, одна главная кнопка и остаток.
      </HelpScenario>

      <HelpSection title="Путь счёта">
        <HelpStep n={1}>
          <p>Посмотрите на четыре шага под панелью: черновик, отправлен, клиент открыл, оплачен.</p>
          <HelpCallout kind="see" label="Что вы увидите">«Клиент открыл» появляется само, когда клиент впервые открыл ссылку. Ваш собственный просмотр не считается.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Отправить клиенту">
        <HelpStep n={1}>
          <p>В черновике нажмите <HelpKey>Отправить</HelpKey> и выберите письмо или WhatsApp.</p>
          <HelpCallout kind="see" label="Что вы увидите">С письмом уходят ссылка и PDF. Если отдали счёт сами, нажмите <HelpKey>Отметить отправленным</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Клиент ответил на странице счёта">
        <HelpStep n={1}>
          <p>По ссылке клиент видит сумму, реквизиты для перевода и три кнопки: <HelpKey>Мы оплатили</HelpKey>, <HelpKey>Оплатим позже</HelpKey> и <HelpKey>Есть вопрос</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Его ответ стоит вверху карточки и в списке счетов, а вам приходит уведомление. Пока вы не ответили или не настал названный день, CRM ему не напоминает.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если клиент пишет, что оплатил, нажмите <HelpKey>Загрузить выписку банка</HelpKey> или <HelpKey>Деньги пришли</HelpKey>. Денег не видно, нажмите <HelpKey>Денег нет</HelpKey> и отправьте готовый текст.</p>
          <HelpCallout kind="see" label="Что вы увидите">Слова клиента не оплата: счёт закрывается, только когда деньги записаны. Платёжка клиента открывается нажатием на файл.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>На вопрос ответьте прямо в тёмной панели и нажмите <HelpKey>Ответить</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Ответ появится на странице клиента и уйдёт ему на почту.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Чтобы CRM напоминала сама">
        <HelpStep n={1}>
          <p>Включите <HelpKey>CRM напоминает сама</HelpKey>. Дни меняются кнопкой <HelpKey>Изменить дни</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">На каждый день из списка уходит одно напоминание, с 9 до 18 часов: в WhatsApp, если он включён, иначе письмом. После оплаты напоминания прекращаются. Пока не включите, клиенту пишете только вы.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если клиент ответил в WhatsApp, нажмите <HelpKey>Через 3 дня</HelpKey>, <HelpKey>Через неделю</HelpKey> или <HelpKey>Больше не писать</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Слова клиента стоят вверху страницы. Пока вы не выберете, CRM по этому счёту не пишет.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Исправить ошибку">
        <HelpStep n={1}>
          <p>Если ошибка в строке или сумме, нажмите <HelpKey>Изменить</HelpKey>. Если ошиблись с оплатой, администратор нажимает <HelpKey>Отменить</HelpKey> в блоке «Оплаты».</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Если счёт больше не нужен, нажмите <HelpKey>Ещё</HelpKey> → <HelpKey>Отменить счёт</HelpKey>.</p>
          <HelpCallout kind="see" label="Что вы увидите">Счёт уйдёт из долга, останется в списке, и его можно вернуть. Счёт с оплатой отменить нельзя.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">PDF с печатью открывает кнопка <HelpKey>PDF</HelpKey>; без печати, копия и акт приёма-передачи лежат под <HelpKey>Ещё</HelpKey>.</HelpCallout>
    </div>
  )
}
