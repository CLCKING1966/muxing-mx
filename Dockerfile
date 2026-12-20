# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:22-alpine
FROM ${NODE_IMAGE}

# ffmpeg：HLS → MP4 转封装 / 直播流下载；tzdata：时区
RUN apk add --no-cache ffmpeg tzdata ca-certificates \
    && cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime \
    && echo "Asia/Shanghai" > /etc/timezone

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund

COPY server ./server
COPY public ./public
RUN mkdir -p /app/config /app/data /downloads

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    TZ=Asia/Shanghai \
    DOWNLOAD_DIR=/downloads

EXPOSE 8787
VOLUME ["/app/config", "/app/data", "/downloads"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8787/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/index.js"]
