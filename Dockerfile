FROM node:22-slim

# Install FFmpeg for 24/7 V380 H.264/H.265 -> MJPEG & MP4 cloud recording
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install backend dependencies
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Install & build React + Magic UI frontend
COPY web/package.json ./web/
RUN npm --prefix web install --no-audit --no-fund
COPY web ./web
RUN npm --prefix web run build

# Copy backend source
COPY server ./server

# Create persistent writable directories for Hugging Face Spaces / cloud containers
RUN mkdir -p /app/data /app/storage/videos /app/storage/pictures \
  && chmod -R 777 /app/data /app/storage

ENV NODE_ENV=production
ENV PORT=7860
ENV CAMDRIVE_VIDEOS_DIR=/app/storage/videos
ENV CAMDRIVE_PICTURES_DIR=/app/storage/pictures
ENV CLOUD_AUTO_PRUNE=true

EXPOSE 7860

CMD ["node", "server/index.js"]
