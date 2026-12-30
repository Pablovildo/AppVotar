FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY . .
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force && mkdir /datos && chown node:node /datos
USER node
WORKDIR /app/apps/servidor
CMD ["node", "--import", "tsx", "src/ensayo.ts"]
