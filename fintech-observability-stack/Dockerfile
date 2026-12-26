# Multi-stage production Dockerfile (non-root, read-only friendly, health check)
FROM node:22-alpine AS base
WORKDIR /app

COPY package.json ./
COPY src ./src
COPY scripts ./scripts

# Run as unprivileged user
RUN addgroup -S shoplend && adduser -S shoplend -G shoplend \
  && mkdir -p /app/data \
  && chown -R shoplend:shoplend /app

USER shoplend

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    LOG_LEVEL=info \
    REQUIRE_AUTH=true \
    ENABLE_FAULT_INJECTION=false \
    DATA_DIR=/app/data

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
