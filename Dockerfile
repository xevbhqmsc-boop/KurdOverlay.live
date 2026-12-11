# Written by blitz.cloud for this project. It is yours now: blitz.cloud
# builds from it as it is, and you can change it like any other file.
FROM node:24-alpine AS deps
WORKDIR /app/tiktok-service
COPY tiktok-service/package.json tiktok-service/package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-alpine
ENV PORT=8080
EXPOSE 8080
WORKDIR /app

COPY --chown=node:node tiktok-service ./tiktok-service
COPY --from=deps --chown=node:node /app/tiktok-service/node_modules ./tiktok-service/node_modules
COPY --chown=node:node tikoverlay.live ./tikoverlay.live
COPY --chown=node:node supporters_data.json alert_catalog.json ./

RUN mkdir -p /app/data && chown -R node:node /app/data

USER node
WORKDIR /app/tiktok-service
CMD ["node", "server.js"]
