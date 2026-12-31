FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY project ./project
COPY room ./room
COPY server ./server
COPY --from=web /app/web/dist ./web/dist
# My deploy platform keeps this folder when a new version replaces the old one.
RUN mkdir -p /storage && chown node /storage
ENV STORAGE_DIR=/storage PORT=3000
EXPOSE 3000
USER node
CMD ["node", "server/main.ts"]
