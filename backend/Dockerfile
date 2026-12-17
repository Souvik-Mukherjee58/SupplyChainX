FROM node:22.14.0-alpine

WORKDIR /app

# Build context is the repo root; shared/ lands at /shared so `file:../shared` resolves from /app.
COPY shared /shared
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY backend/src ./src
COPY backend/scripts ./scripts

RUN mkdir -p /app/uploads && chown -R node:node /app

USER node

EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
