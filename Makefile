.DEFAULT_GOAL := help

DEV_PROJECT ?= sport-dev
TEST_PROJECT ?= sport-test
PROD_PROJECT ?= sport-prod
PROD_ENV ?= $(HOME)/.config/sport-app/production.env
PROD_HOST_NETWORK ?= 0
CLEAN_PLAYWRIGHT ?= 0
DEV_COMPOSE = docker compose -p "$(DEV_PROJECT)" -f docker-compose.yml -f compose.dev.yml
TEST_COMPOSE = docker compose -p "$(TEST_PROJECT)" -f docker-compose.yml -f compose.dev.yml -f compose.test.yml
PROD_FILES = -f compose.prod.yml $(if $(filter 1,$(PROD_HOST_NETWORK)),-f compose.host-proxy.yml)
PROD_COMPOSE = SPORT_RUNTIME_ENV="$(abspath $(PROD_ENV))" docker compose -p "$(PROD_PROJECT)" --env-file "$(PROD_ENV)" $(PROD_FILES)

.PHONY: help up down logs test-up seeddb test test-down test-logs clean-preview clean deploy prod-down prod-logs

help:
	@echo "make up         Запустить среду разработки"
	@echo "make down       Остановить среду разработки"
	@echo "make logs       Смотреть логи разработки"
	@echo "make test-up    Запустить отдельный тестовый сайт на http://127.0.0.1:4173"
	@echo "make seeddb     Заполнить тестовый стенд синтетическими данными"
	@echo "make test       Запустить тестовый стенд и прогнать все автотесты"
	@echo "make test-down  Остановить тестовый стенд"
	@echo "make test-logs  Смотреть логи тестового стенда"
	@echo "make clean-preview  Показать образы, доступные для очистки"
	@echo "make clean          Удалить неиспользуемые образы разработки и тестов"
	@echo "make deploy     Выпустить прод с PROD_ENV из ~/.config/sport-app/production.env"
	@echo "make prod-down  Остановить прод"
	@echo "make prod-logs  Смотреть логи прода"

up:
	$(DEV_COMPOSE) up --build -d --wait

down:
	$(DEV_COMPOSE) down

logs:
	$(DEV_COMPOSE) logs --follow --tail=100

test-up:
	$(TEST_COMPOSE) up --build -d --wait

seeddb: test-up
	$(TEST_COMPOSE) exec -T api python manage.py seeddb

test: test-up
	$(TEST_COMPOSE) exec -T api python -m pytest -p no:cacheprovider
	$(TEST_COMPOSE) run --rm --build --no-deps -T browser-tests

test-down:
	$(TEST_COMPOSE) down

test-logs:
	$(TEST_COMPOSE) logs --follow --tail=100

clean-preview:
	@bash docker/clean-images.sh preview "$(DEV_PROJECT)" "$(TEST_PROJECT)" "$(CLEAN_PLAYWRIGHT)"

clean:
	@bash docker/clean-images.sh apply "$(DEV_PROJECT)" "$(TEST_PROJECT)" "$(CLEAN_PLAYWRIGHT)"

deploy:
	$(PROD_COMPOSE) config --quiet
	$(PROD_COMPOSE) build api web
	$(PROD_COMPOSE) up -d --wait db redis
	$(PROD_COMPOSE) run --rm release
	$(PROD_COMPOSE) up -d --wait

prod-down:
	$(PROD_COMPOSE) down

prod-logs:
	$(PROD_COMPOSE) logs --follow --tail=100
