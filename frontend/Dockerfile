FROM node:24-alpine AS dependencies
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci

FROM dependencies AS build
COPY frontend ./frontend
RUN npm run build

FROM caddy:2-alpine
COPY --from=build /app/frontend/dist /srv
COPY deploy/Caddyfile /etc/caddy/Caddyfile
