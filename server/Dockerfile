FROM node:22-bookworm-slim
# Prisma's query engine needs OpenSSL
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    CHECKPOINT_DISABLE=1 \
    PRISMA_HIDE_UPDATE_MESSAGE=1

COPY package.json package-lock.json ./
COPY prisma ./prisma
# postinstall runs `prisma generate` (reads the schema only; the dummy URL just satisfies env resolution)
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npm ci --omit=dev

COPY src ./src
COPY docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh && chown -R node:node /app
USER node
EXPOSE 4000
CMD ["./docker-entrypoint.sh"]
