FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production BIND_HOST=0.0.0.0 PUBLIC_DEMO=1 RAILWAY_PRIVATE_STAGING=1 DATABASE_PATH=/data/datavoice.sqlite
COPY package.json ./
COPY src ./src
COPY web ./web
CMD ["node", "src/main.ts"]
