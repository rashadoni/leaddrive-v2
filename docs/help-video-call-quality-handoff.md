# Видеоуроки «Söhbət analitikası»: что записать и как выложить

Владелец 2026-12-21: «после создашь видео гайд с примерами реальными». На вопрос «где снимать» ответил «Снять на вашем
сервере», на вопрос о языке — «Сначала az». Облачная сессия подготовила сценарии, пример компании и проверила их
репетицией без голоса. Записать с голосом и выложить может только машина, где есть ключ Gemini и ключи хранилища
роликов, то есть dev-бокс.

## Что уже готово

- **Пример компании** — `scripts/help-video/call-quality-film-seed.ts`. Это выдуманный мебельный магазин «Nümunə
  Mebel» в Баку: руководитель Aynur Həsənova, три оператора-человека и ИИ-оператор, 20 звонков этой недели и 7 звонков
  прошлой. Все звонки прошли через настоящий разбор (`runCallQuality`), заменена только модель — она отдаёт заранее
  написанные ответы. Руководитель подтвердил и отклонил несколько сигналов. Нигяр спорит с одним ответом, и руководитель
  принимает её довод. Рауф спорит с другим, и этот спор ждёт решения. Два звонка помечены образцами. Пишет только в
  базу на этой машине (`localhost`). Повторный запуск собирает компанию заново.
- **Сценарии** — `video/scenarios/overrides.mjs`, ключи:
  - `voip-insights` (`/voip/insights`, ~2,3 мин): приветствие и плитки, «Müştəri narazı ayrıldı», сигнал с цитатой,
    фильтры «Müştəri / Operator haqqında», «Yaxşı nümunələr», карточка «AI nə qədər düz tapır», период, «Bütün
    zənglər»;
  - `voip-insights-call` (~2,4 мин): из очереди открывается звонок Рауфа, дальше «Bu səhifə necə yaranıb?», «Niyə bu
    zəng?», «Bu zəngdə», «Bu nədir?», «Ölçülüb», «Deyilib» с переходом к реплике, «Düzdür / Səhvdir», «AI-nin
    qiyməti», чек-лист с несогласием оператора, разговор, «Növbəti zəng»;
  - `voip-insights-people` (`/voip/insights?view=people`, ~1,8 мин): несогласия, таблица операторов, карточка Нигяр,
    образцы, «Müqayisəni ədalətli edən nədir», вкладка «Keyfiyyət siyahısı» со своим вопросом компании и согласием ИИ с
    руководителем.
  Все якоря — `data-testid`, поэтому для ru и en сцены те же, меняется только текст.
- **Репетиция без голоса** — `TTS_ENGINE=rehearsal` в `scripts/produce-guides.mjs`. Вместо озвучки в каждой сцене
  тишина такой же длины, файлы ложатся в `video/.tmp-guides/rehearsal`, а не в `video/player`. Прогон 2026-12-21 на
  стенде с этим примером: три ролика, 0 замерших кусков по `freezedetect`, по кадрам каждый клик попал куда нужно.

## Порядок на dev-боксе

1. **Стенд на свежем `main`.** Нужны своя база (Postgres) и приложение, лучше рабочая сборка (`next build` +
   `next start`): у `next dev` в углу горит значок «Issues». Рекордер его теперь прячет, но рабочая сборка надёжнее.
   Окружение приложения — как у любого стенда: `DATABASE_URL`, `AUTH_SECRET`, `TENANT_PII_MASTER_KEY`.

2. **Пример компании**, с тем же окружением, что у приложения:

   ```bash
   FILM_SEED_PASSWORD='<пароль от 10 знаков>' npx tsx scripts/help-video/call-quality-film-seed.ts
   ```

   В конце печатается строка `{"organization":"numune-mebel", … "analysed" 26 …}`.

3. **Репетиция** (по желанию, без расхода лимита):

   ```bash
   TTS_ENGINE=rehearsal HELP_VIDEO_EMAIL=rehber@numune-mebel.example HELP_VIDEO_PASSWORD='<тот же пароль>' \
     HELP_VIDEO_ORG_SLUG=numune-mebel GUIDE_TIMEZONE=Asia/Baku GUIDE_BROWSER_LOCALE=az-AZ FORCE=1 \
     node scripts/produce-guides.mjs http://127.0.0.1:<порт> az voip-insights voip-insights-call voip-insights-people
   ```

4. **Запись с голосом** — та же команда без `TTS_ENGINE=rehearsal`. Голос az — Gemini (`GEMINI_API_KEY` в `.env`).
   Пример собран «сейчас»: звонки этой недели лежат в «Son 7 gün». Если между засевом и записью прошли сутки, засейте
   заново.

5. **Проверка каждого ролика глазами**, по `docs/VIDEO-GUIDES-PROMPT-GENERIC.md`, п. 4.3: `silencedetect` — 0 пауз,
   `freezedetect` — 0 замерших кусков, лист кадров. В `voip-insights-call` должна открыться карточка звонка (а не
   остаться очередь), в «Deyilib» — переход к реплике с подсветкой, внизу — «Növbəti zəng».

6. **Показать владельцу** три ролика и дождаться «давай». Публикация — только после него.

7. **Публикация** — `docs/BACKUP_RUNBOOK.md`, «Справочные видео»:
   - файлы в `video/player/`, строки в `video/player/masters.sha256` (`LC_ALL=C`);
   - поднять `HELP_VIDEO_ASSET_VERSION`;
   - `src/content/help/video-assets.ts`: у `voip-insights` — `more: ["voip-insights-call", "voip-insights-people"]`;
     новые записи `{ slug: "voip-insights-call", routes: ["/voip/insights/*"], more: ["voip-insights", "voip-insights-people"] }`
     и `{ slug: "voip-insights-people", routes: [] }`; подписи в обеих картах названий (`az`/`ru`: «Zəngin kartı» / «Карточка
     звонка», «Operatorlar və keyfiyyət siyahısı» / «Операторы и чек-лист»). Список держит
     `src/__tests__/help-video-assets.test.ts`;
   - `npm run help-video:sync`;
   - выгрузить мастера: `scripts/help-videos/assets-sync.sh --version <новая> --dir video/player --expect video/player/masters.sha256`;
   - PR, зелёные проверки, мерж.

8. **ru и en** — после «давай» на az. Голоса сцен пишутся в тех же сценариях (`voice: { az, ru, en }`), запись —
   `… ru,en …` (Azure). Названия кнопок в голосе — как на экране этого языка.

## Чего здесь нет намеренно

- Данных клиентов: ни Зейтуна, ни кого-либо ещё — только выдуманный магазин.
- Записи звонка (плеера): у выдуманных звонков нет звука, поэтому кнопка времени в разговоре в ролике не играет.
