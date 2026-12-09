# Production image: builds the web app, then runs the Node server, which serves
# the app, the REST API and the WebSocket gateway on $PORT. Node 24 runs the
# server's TypeScript directly, so there is no separate server build.
FROM node:24-slim

WORKDIR /app
RUN npm install -g pnpm@10.34.5

# Dependencies first so this layer is cached between deploys. The postinstall
# step copies the MediaPipe runtime and downloads the face model (checksum-verified).
COPY package.json pnpm-lock.yaml ./
COPY scripts ./scripts
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

ENV NODE_ENV=production
EXPOSE 8787
CMD ["node", "server/index.ts"]
