# Запись звонков с телефона менеджера — установка на станции

Владелец 2026-12-21: «мне нужно чтоб все звонки попадали» → «Запись на станции».
Звонок, который CRM набирает менеджеру на его собственный телефон (зелёная трубка в
карточке), станция записывает двумя дорожками — клиент и менеджер отдельно — и после
звонка отправляет в CRM. Дальше он идёт тем же путём, что звонок из браузера:
расшифровка по репликам, разбор, «Söhbət analitikası».

Записывается только звонок организации, у которой включено «Operator zənglərinin
təhlili» (Parametrlər → VoIP). Без этого станция ничего не пишет: она спрашивает CRM
перед каждым таким звонком.

## Что ставится

| что | куда | зачем |
|---|---|---|
| `fanum-phone-tracks-agi.py` | `/usr/local/lib/fanum-voice/` | спрашивает CRM «записывать ли этот звонок» — не дольше 1,5 с |
| `fanum-phone-tracks.conf` | `/etc/asterisk/` | контекст `[fanum-phone-tracks]`: запись двух дорожек только с разрешением CRM |
| одна строка `Gosub(fanum-phone-tracks,s,1)` | `[fanum-outbound]` в `extensions_fanum.conf` | перед передачей звонка в шлюз набора |
| `#include "fanum-phone-tracks.conf"` | `extensions.conf` | подключает контекст |
| `fanum-call-recordings.py` (новый) | `/usr/local/lib/fanum-voice/` | та же программа, что шлёт записи линии; теперь ещё и дорожки |
| папка `/var/spool/asterisk/fanum-phone-tracks` | | дорожки до отправки, только `asterisk` |
| `phone-tracks.conf` | `/etc/systemd/system/fanum-call-recordings.service.d/` | разрешает отправщику удалять отправленное |

Установщик меняет живой план набора **в одном месте** и только если `[fanum-outbound]`
выглядит ровно так, как ожидается; иначе не трогает ничего. Пока на станции идёт хоть
один звонок, он отказывается. Всё, что заменяет, сначала копирует в
`/var/backups/fanum-phone-tracks/<время>/`; не прошла проверка после `dialplan reload` —
возвращает прежние файлы сам.

## Порядок (нужен Mac с VPN и пароль sudo на станции — один раз)

В тихий час, когда звонков нет.

1. С Мака, из корня репозитория, положить пакет на станцию:

   ```bash
   ssh fanum@<станция> 'mkdir -p ~/phone-tracks'
   ```

   ```bash
   scp scripts/pbx/fanum-phone-tracks-install scripts/pbx/fanum-phone-tracks-agi.py scripts/pbx/fanum-phone-tracks.conf scripts/pbx/fanum-call-recordings.py fanum@<станция>:phone-tracks/
   ```

2. Проверка без изменений:

   ```bash
   ssh -t fanum@<станция> 'sudo bash ~/phone-tracks/fanum-phone-tracks-install --check'
   ```

   Ждём `phone_tracks=ready`. «call(s) on the station now» — идут звонки, повторить
   позже. «does not read as expected» — живой план набора не такой, как в репозитории:
   ничего не ставить, прислать вывод `asterisk -rx "dialplan show fanum-outbound"`.

3. Установка:

   ```bash
   ssh -t fanum@<станция> 'sudo bash ~/phone-tracks/fanum-phone-tracks-install'
   ```

   Ждём `phone_tracks=installed`.

4. Пробный звонок: в CRM, у организации с включённым «Operator zənglərinin təhlili»,
   нажать зелёную трубку у своего контакта, ответить на своём телефоне, поговорить
   полминуты. Через 1–2 минуты после конца звонка он появится в «Söhbət analitikası»
   с текстом по репликам «Müştəri / Operator».

   Если не появился — журнал станции:

   ```bash
   ssh -t fanum@<станция> 'sudo journalctl -u asterisk -u fanum-call-recordings --since "-15 min" | grep -E "fanum_phone_tracks|call_tracks"'
   ```

   `grant_no` — у организации выключено; `grant_http_401` — токен станции; `grant_timeout`
   — CRM не ответила за 1,5 с (звонок прошёл без записи); `call_tracks refused` — CRM
   отказала, причина в коде.

## Убрать

```bash
ssh -t fanum@<станция> 'sudo bash ~/phone-tracks/fanum-phone-tracks-install --remove'
```

Строка и контекст уходят из плана набора; уже записанные дорожки отправщик досылает.

## Что важно знать

- Записывается звонок, который CRM набрала менеджеру на телефон. Звонок, набранный
  менеджером с телефона мимо CRM, не записывается: у CRM нет его строки.
- Если в настройках VoIP организации контекст набора не `fanum-outbound`, строка не
  срабатывает и записи нет (звонки идут как раньше).
- Запись начинается, когда клиент ответил и CRM дозванивается до менеджера; ожидание
  менеджера тоже попадает в запись (клиент на линии).
- Обновить уже установленное: `--remove`, потом установка заново.
