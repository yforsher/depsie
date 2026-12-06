# The watch job's image (agents plan, Part 5): the watch package and the server code it imports,
# built from the repository root (docker build -f watch/Dockerfile .).
FROM node:22-slim

WORKDIR /app
COPY . .

RUN corepack enable
RUN pnpm install --frozen-lockfile --filter 'watch...'
RUN pnpm --filter 'watch...' build
RUN CI=true pnpm install --prod --frozen-lockfile --filter 'watch...'

ENV NODE_ENV=production

CMD ["node", "watch/dist/run.js"]
