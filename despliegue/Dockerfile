FROM node:24-slim AS web
WORKDIR /app
COPY . .
ARG IDENTIDAD
RUN npm ci --no-audit --no-fund && VITE_IDENTIDAD=$IDENTIDAD npm run build:ensayo -w apps/web

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY . .
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && mkdir /datos && chown node:node /datos
COPY --from=web /app/apps/web/dist-ensayo apps/web/dist-ensayo
USER node
WORKDIR /app/apps/servidor
CMD ["node", "--import", "tsx", "src/ensayo.ts"]
