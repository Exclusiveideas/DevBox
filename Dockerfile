FROM node:24-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The server needs nothing from npm.
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY --from=web /app/web/dist ./web/dist
ENV PORT=3000
EXPOSE 3000
USER node
CMD ["node", "server/main.ts"]
