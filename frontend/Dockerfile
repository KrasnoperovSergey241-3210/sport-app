FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

FROM dependencies AS build
COPY frontend ./frontend
RUN npm run build

# Keep the browser version aligned with playwright-core in package-lock.json.
FROM mcr.microsoft.com/playwright:v1.57.0-noble AS browser-tests
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci
COPY frontend ./frontend
COPY tests ./tests

FROM caddy:2-alpine AS serve
COPY --from=build /app/frontend/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
