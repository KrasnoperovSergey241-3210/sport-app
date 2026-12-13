# Самоконтроль спортсменов — backend (Django + PostgreSQL) и клиент (Vue)

Сервер Django находится в `backend/`, общий клиент Vue — в `frontend/`.

## Локальный запуск

Установите Docker с Compose и GNU Make. Из корня репозитория выполните:

```bash
make up
```

Откройте `http://127.0.0.1:5173`. Compose сам собирает Django и Vue, поднимает PostgreSQL и Redis, выполняет миграции обеих БД и импортирует виды спорта. Celery worker и beat запускаются вместе с API. Изменения в исходниках Django и Vue подхватываются при сохранении файлов. После добавления миграций или зависимостей вызовите `make up` снова.

Команды `make logs`, `make test` и `make down` показывают логи, запускают автоматические проверки и останавливают контейнеры с сохранением БД. Для запуска без Make используйте `docker compose -p sport-dev -f docker-compose.yml -f compose.dev.yml up --build -d --wait`. На Linux при недоступности сети внутри сборки доступен `make up SPORT_BUILD_NETWORK=host`.

## Запуск Django и Vue на хосте (Linux)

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

## Запуск Django и Vue на хосте (Windows)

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

## Клиент и проверки

Откройте `http://127.0.0.1:5173`. Веб-регистрация подтверждает электронную почту одноразовым кодом. В локальном режиме с `DEBUG=True` и `DEV_ECHO_OTP=True` код доступен на экране. Для демонстрационного стенда с выключенным DEBUG настройте SMTP и тестовый почтовый ящик. Адрес прокси можно задать через `SPORT_API_TARGET`, прямой адрес API через `VITE_API_BASE_URL`.

`npm test` запускает тесты расчётов, `npm run typecheck` проверяет типы. Чтобы проверить перезагрузку без сети, запустите `npm run build` и `npm run preview`, откройте приложение онлайн один раз и дождитесь установки service worker. Черновики и очередь завершённых самооценок сохраняются между открытиями в IndexedDB. После повторного входа записи отправляются автоматически. Для открытия новой вкладки без сети сначала установите PIN в настройках и один раз запустите сайт онлайн. Черновики хранятся 72 часа по умолчанию.

При низкой оценке переносимости RESTQ-Sport открывается во втором разделе самооценки. Заполненный опросник отправляется вместе с остальными ответами. Кнопка выгрузки XLSX находится в разделе «История».

Связанные с согласием документы задаются на сервере через `POLICY_VERSION`, `POLICY_URL`, `CONSENT_URL`, `PRIVACY_OPERATOR` и `PRIVACY_CONTACT`.

Для сквозной проверки включите `DEV_ECHO_OTP=True` только в изолированном Django с `DEBUG=True`. Затем запустите `npm run build` и `npm run preview` с локальным Django и тестовой БД. Установите Chromium командой `npx playwright-core install chromium` и выполните `npm run test:e2e`. Тест создаёт и удаляет отдельный аккаунт, проверяет черновик и синхронизацию, историю, скачивание XLSX и настройки.

### Контрольные сценарии раздела 9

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

### Развёртывание

Команда `make deploy` запускает выпуск с подготовленным файлом окружения. Настройка домена или IP, резервное копирование, восстановление и откат описаны в [инструкции развёртывания](deploy/README.md).

### Контекст самооценки при синхронизации

`GET /api/settings/` возвращает версию правил, версию формы и подпись контекста. `GET /api/profile/` возвращает подпись снимка профиля. При начале анкеты сайт сохраняет их вместе с черновиком. В запрос завершения входят `client_uuid`, `filled_at`, `timezone`, `settings_version`, `form_version`, `rules_context`, `profile_context`, последняя известная `draft_revision` и `answers`. Повтор идентичного запроса возвращает прежнюю запись. Код 409 сообщает о конфликте и позволяет открыть или скачать сохранённые ответы из очереди.
