FROM node:24-alpine
# ffprobe checks camera streams; du reports recording storage.
RUN apk add --no-cache ffmpeg coreutils
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
USER node
ENTRYPOINT ["node", "src/index.mjs"]
