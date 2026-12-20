# Карта лояльности в Apple Wallet и Google Wallet — подключение

Код — `src/lib/loyalty/wallet`, правила — CLAUDE.md, «Карта в кошельке телефона». Эмитент один на всю платформу —
LeadDrive; на карте название и цвет компании клиента. Пока ключей нет, кнопок кошелька на карте нет.

**Состояние на 2026-12-07.** Google Wallet работает на проде: эмитент «LeadDrive» (Issuer ID `3388000000023256508`,
Merchant, Азербайджан), сервисный аккаунт `leaddrive-wallet@gen-lang-client-0496964632.iam.gserviceaccount.com`, ключ в
`/etc/leaddrive/wallet/google-service-account.json`. Проверено на настоящей карте: сохранилась в Google Wallet, начисление
10 баллов дошло до карты у Google минутным тиком. **Публичный доступ выдан 2026-12-15** (запрос 2026-12-13, письмо
Google «approved to access Passes», в консоли — Publishing access: Access granted, 2/2): карту сохраняет любой
Android-телефон, без «[TEST ONLY]». Класс программы, созданный до одобрения, Google перевёл в `approved` сам (проверено
API 2026-12-15) — обновлять его не пришлось. **Apple Wallet отложен** (владелец: «пока делаем гугл, его
оставим, если клиент захочет») — платное членство Apple Developer; ключ и CSR лежат на dev-боксе в `~/.leaddrive-wallet/`.

Проверка без карты: `curl -s -o /dev/null -w '%{http_code}' https://app.leaddrivecrm.org/api/v1/public/loyalty-card/x.1.y/wallet/google`
— 503 значит «ключа нет», 404 — ключ прочитан (поддельная карта). Процессы видят новые строки `app.env` только после
следующего деплоя.

## 1. Google Wallet (бесплатно)

Делает владелец:

1. https://pay.google.com/business/console → создать профиль эмитента «LeadDrive». Записать **Issuer ID** (число).
2. Google Cloud (любой проект платформы) → «APIs & Services» → включить **Google Wallet API**.
3. «IAM & Admin → Service accounts» → создать аккаунт `leaddrive-wallet`, ролей в проекте не нужно → «Keys → Add key →
   JSON». Файл — серверу (не в чат и не в Git).
4. В консоли Wallet → «Users» → пригласить почту этого сервисного аккаунта с ролью **Developer**.
5. Пока Google не одобрил публикацию, карту сохраняют только тестовые аккаунты («Test accounts» в консоли). Одобрение —
   «Request publishing access» в консоли Wallet после первой карты (кнопка открывается, когда Google проверил профиль
   компании; ответ — письмом за 1–3 рабочих дня). У LeadDrive сделано: одобрено 2026-12-15.

Что видит Google, можно спросить без карты, только чтением: класс программы компании
`GET https://walletobjects.googleapis.com/walletobjects/v1/loyaltyClass?issuerId=<Issuer ID>` (поле `reviewStatus`)
и карты класса `…/loyaltyObject?classId=<класс>` (`hasUsers` — карта сохранена хоть в одном телефоне). Токен —
сервисным аккаунтом, область `https://www.googleapis.com/auth/wallet_object.issuer`.

## 2. Apple Wallet ($99 в год)

1. Владелец: вступить в Apple Developer Program (developer.apple.com/programs), записать **Team ID** (10 знаков,
   «Membership details»).
2. «Certificates, IDs & Profiles → Identifiers → +» → **Pass Type IDs** → описание «LeadDrive loyalty», идентификатор
   `pass.org.leaddrivecrm.loyalty`.
3. Открыть этот Pass Type ID → «Create Certificate» → загрузить файл запроса `leaddrive-pass.csr` (его готовит сессия:
   закрытый ключ остаётся на сервере, Keychain не нужен) → скачать `pass.cer`, отдать серверу.
4. Промежуточный сертификат Apple WWDR G4: https://www.apple.com/certificateauthority/ → «Worldwide Developer Relations
   - G4».

Сертификат Pass Type ID живёт год: Apple присылает письмо до конца срока, новый запрос — тем же порядком.

## 3. Сервер (прод, root)

```bash
install -d -m 0700 /etc/leaddrive/wallet
# google-service-account.json, pass.key (из запроса), pass.pem и wwdr.pem — сюда, режим 0600:
openssl x509 -inform DER -in pass.cer -out /etc/leaddrive/wallet/pass.pem
openssl x509 -inform DER -in AppleWWDRCAG4.cer -out /etc/leaddrive/wallet/wwdr.pem
chmod 0600 /etc/leaddrive/wallet/*
```

Строки в `/etc/leaddrive/app.env`:

```bash
GOOGLE_WALLET_ISSUER_ID=<Issuer ID>
GOOGLE_WALLET_SERVICE_ACCOUNT_FILE=/etc/leaddrive/wallet/google-service-account.json
APPLE_WALLET_PASS_TYPE_ID=pass.org.leaddrivecrm.loyalty
APPLE_WALLET_TEAM_ID=<Team ID>
APPLE_WALLET_CERT_FILE=/etc/leaddrive/wallet/pass.pem
APPLE_WALLET_KEY_FILE=/etc/leaddrive/wallet/pass.key
APPLE_WALLET_WWDR_FILE=/etc/leaddrive/wallet/wwdr.pem
```

Окружение процессы получают при следующем деплое (веб, задачи и слот линии). Файлы ключей перечитываются раз в минуту.

## 4. Проверка

- Карта клиента на iPhone: кнопка «Добавить в Apple Wallet» → Wallet показывает карту с балансом и QR. Подпись не
  принята — iPhone пишет в `…/loyalty-wallet-service/v1/log`, строка `[loyalty-wallet] apple says:` в журнале веба.
- На Android: «Добавить в Google Wallet» → страница Google с картой.
- Начислить баллы на кассе → в течение минуты баланс в обоих кошельках новый, на iPhone — уведомление «Ваш баланс».
