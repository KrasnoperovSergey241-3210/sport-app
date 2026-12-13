# Самоконтроль спортсменов

Django и PostgreSQL работают с веб-клиентом на Vue и TypeScript.

## Запуск из корня проекта

Для локального запуска нужны Docker с Compose 2.24.4 или новее и GNU Make. Python, Node.js, PostgreSQL и браузер для автотестов запускаются в контейнерах.

| Что нужно | Команда | Адрес |
|---|---|---|
| Разработка с обновлением исходников | `make up` | `http://127.0.0.1:5173` |
| Отдельный стенд для ручной проверки | `make test-up` | `http://127.0.0.1:4173` |
| Поднять тестовый стенд и запустить все автотесты | `make test` | `http://127.0.0.1:4173` |
| Выпуск с подготовленным окружением | `make deploy` | Адрес из настройки `SITE_ADDRESS` |

В режиме разработки поднимаются Django, Vite, PostgreSQL, Redis и Celery. При запуске Compose выполняет миграции двух БД и загружает справочник видов спорта. После изменения миграций или зависимостей снова выполните `make up`. Для логов и остановки используйте `make logs` и `make down`.

### Тестовый стенд

`make test-up` собирает клиент с service worker, запускает Caddy и Django и готовит отдельные базы и Redis в проекте `sport-test`. Сайт доступен на loopback. У тестовых баз нет портов на хосте. Стенд можно запускать одновременно с разработкой.

Откройте `http://127.0.0.1:4173`, зарегистрируйте вымышленного пользователя и возьмите одноразовый код с формы. Для `make test` аккаунт создаётся автоматически. Команда проверяет Django, типы TypeScript, расчёты и пользовательские сценарии через Chromium. После неё сайт остаётся доступен для ручной проверки. Логи показывает `make test-logs`, а `make test-down` останавливает стенд с сохранением его тестовых данных. Для другого порта передайте `SPORT_TEST_PORT=4174`.

На Linux, если Docker не может скачать зависимости из сети сборки, передайте `SPORT_BUILD_NETWORK=host` выбранной цели. Например, `make test SPORT_BUILD_NETWORK=host`.

Если Make недоступен, запустите ручной тестовый стенд напрямую.

```bash
docker compose -p sport-test -f docker-compose.yml -f compose.dev.yml -f compose.test.yml up --build -d --wait
```

Для продового окружения и HTTPS на домене или IP используйте [инструкцию развёртывания](deploy/README.md).

## Очистка образов Docker

Выполняйте команды из корня проекта.

| Команда | Действие |
|---|---|
| `make clean-preview` | Показать, какие образы будут удалены |
| `make clean` | Удалить неиспользуемые образы разработки, тестов и проверочных сборок |
| `make clean-preview CLEAN_PLAYWRIGHT=1` | Посмотреть тот же список с базовым образом Playwright |
| `make clean CLEAN_PLAYWRIGHT=1` | Выполнить очистку вместе с базовым образом Playwright |

Проверка учитывает запущенные и остановленные контейнеры. Образы продовых выпусков по-прежнему доступны для отката, а базы хранятся в своих томах. При следующем `make up` или `make test` нужные образы соберутся заново. Если удалён базовый образ Playwright, Docker может скачать его при запуске браузерных тестов.

<details>
<summary>Ручной запуск Django и Vue на хосте</summary>

### Linux

Подготовьте Django из корня репозитория.

```bash
if [ ! -f backend/.env ]; then
  cp backend/.env.example backend/.env
  sed -i "s/^SECRET_KEY=.*/SECRET_KEY=$(openssl rand -hex 32)/" backend/.env
fi
docker compose --env-file backend/.env up -d --wait
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
backend/.venv/bin/python backend/manage.py migrate --database=default
backend/.venv/bin/python backend/manage.py migrate --database=pii
backend/.venv/bin/python backend/manage.py import_sports
backend/.venv/bin/python backend/manage.py runserver 127.0.0.1:8000
```

Запустите клиент из корня репозитория во втором терминале.

```bash
npm install
npm run dev
```

### Windows

Клиент использует Django API для регистрации, входа и сохранения данных. Для первого запуска в PowerShell из корня репозитория скопируйте `backend/.env.example` в `backend/.env` и задайте собственный `SECRET_KEY`. Затем выполните:

```powershell
docker compose --env-file backend/.env up -d --wait
python -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
backend/.venv/Scripts/python.exe backend/manage.py migrate --database=default
backend/.venv/Scripts/python.exe backend/manage.py migrate --database=pii
backend/.venv/Scripts/python.exe backend/manage.py import_sports
backend/.venv/Scripts/python.exe backend/manage.py runserver 127.0.0.1:8000
```

В другой вкладке терминала выполните `npm.cmd install` и `npm.cmd run dev`.

</details>

## Вход и работа без сети

Веб-регистрация подтверждает электронную почту одноразовым кодом. В локальных режимах код доступен на экране. Для стенда с выключенным DEBUG настройте SMTP и тестовый почтовый ящик.

Вход действует во вкладках и окнах одного браузерного профиля по одному адресу. Браузер использует сессию Django и CSRF-защиту. При разработке сохраняйте авторизацию через прокси `SPORT_API_TARGET`. Прямой вызов API другого источника через `VITE_API_BASE_URL` использует токены.

Для проверки офлайн-режима откройте тестовый стенд онлайн один раз, дождитесь установки service worker и отключите сеть. Черновики и очередь завершённых самооценок сохраняются в IndexedDB и отправляются после подключения, пока действует сеанс. Для открытия новой вкладки без сети сначала установите PIN в настройках. Черновики хранятся 72 часа по умолчанию.

При низкой оценке переносимости RESTQ-Sport открывается во втором разделе самооценки. Заполненный опросник отправляется вместе с остальными ответами. Кнопка выгрузки XLSX находится в разделе «История».

Связанные с согласием документы задаются на сервере через `POLICY_VERSION`, `POLICY_URL`, `CONSENT_URL`, `PRIVACY_OPERATOR` и `PRIVACY_CONTACT`.

## Контрольные сценарии раздела 9

| № | Ожидаемый результат | Проверка |
|---:|---|---|
| 1 | Результат без флагов, Кердо −15,6, срок 30 дней | Python, TS |
| 2 | Потеря мотивации даёт флаг и срок 7 дней | Python, TS |
| 3 | Оценка 3 открывает RESTQ, оценка 4 скрывает | Python, TS, Chromium |
| 4 | Долгая мышечная боль даёт флаг | Python, TS |
| 5 | Положительный Кердо классифицируется по ТЗ | Python, TS |
| 6 | Отрицательный Кердо классифицируется по ТЗ | Python, TS |
| 7 | Границы −15 и +15 относятся к равновесию | Python, TS |
| 8 | Давление выше порога добавляет причину | Python, TS |
| 9 | Боль в груди даёт срочное сообщение | Python, TS |
| 10 | Обморок даёт срочное сообщение, головокружение учитывается как флаг | Python, TS |
| 11 | Перенесённое ранее заболевание не переносит флаг на следующую запись | Python, TS |
| 12 | Шкала сна учитывает обратные ответы 36 и 46 | Python, TS, Chromium |
| 13 | Четыре блока, стресс, восстановление и баланс | Python, TS |
| 14 | Регистрация младше 18 лет отклонена | Python, TS |
| 15 | Пропуск ВРС оставляет поля пустыми и сохраняет итог | Python, Chromium |
| 16 | Новая самооценка переносит срок от местной даты | Python с фиксированным временем |
| 17 | Четыре листа XLSX, состав строк, числовые ячейки и переключатель ФИО | Chromium и чтение XLSX, отдельно открыть в Microsoft Excel |
| 18 | Нейтральный текст уведомления и расписание повторов | Python и TS с подменой провайдера, отдельно проверить доставку |
| 19 | Удаление блокирует старый сеанс и удаляет данные | Python с двумя БД, Chromium |

Сценарии в Chromium выполняются локально. Физические iPhone и Android, доставка через рабочий Web Push и Microsoft Excel входят в ручную приёмку конкретного стенда.

### Контекст самооценки при синхронизации

`GET /api/settings/` возвращает версию правил, версию формы и подпись контекста. `GET /api/profile/` возвращает подпись снимка профиля. При начале анкеты сайт сохраняет их вместе с черновиком. В запрос завершения входят `client_uuid`, `filled_at`, `timezone`, `settings_version`, `form_version`, `rules_context`, `profile_context`, последняя известная `draft_revision` и `answers`. Повтор идентичного запроса возвращает прежнюю запись. Код 409 сообщает о конфликте и позволяет открыть или скачать сохранённые ответы из очереди.
