.DEFAULT_GOAL := help

DEV_PROJECT ?= sport-dev
PROD_PROJECT ?= sport-prod
PROD_ENV ?= $(HOME)/.config/sport-app/production.env
PROD_HOST_NETWORK ?= 0
DEV_COMPOSE = docker compose -p "$(DEV_PROJECT)" -f docker-compose.yml -f compose.dev.yml
PROD_FILES = -f compose.prod.yml $(if $(filter 1,$(PROD_HOST_NETWORK)),-f compose.host-proxy.yml)
PROD_COMPOSE = SPORT_RUNTIME_ENV="$(abspath $(PROD_ENV))" docker compose -p "$(PROD_PROJECT)" --env-file "$(PROD_ENV)" $(PROD_FILES)

.PHONY: help up down logs test deploy prod-down prod-logs

help:
	@echo "make up         Запустить среду разработки"
	@echo "make down       Остановить среду разработки"
	@echo "make logs       Смотреть логи разработки"
	@echo "make test       Проверить Django, TypeScript и расчёты (после make up)"
	@echo "make deploy     Выпустить прод с PROD_ENV из ~/.config/sport-app/production.env"
	@echo "make prod-down  Остановить прод"
	@echo "make prod-logs  Смотреть логи прода"

up:
	$(DEV_COMPOSE) up --build -d --wait

down:
	$(DEV_COMPOSE) down

logs:
	$(DEV_COMPOSE) logs --follow --tail=100

test:
	$(DEV_COMPOSE) exec -T api python -m pytest -p no:cacheprovider
	$(DEV_COMPOSE) exec -T web npm run typecheck
	$(DEV_COMPOSE) exec -T web npm test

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
