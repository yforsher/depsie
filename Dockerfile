FROM node:22-slim

WORKDIR /app
COPY . .

# The watch job's package (and its agent framework) is built into its own image (watch/Dockerfile),
# never this one.
RUN corepack enable
RUN pnpm install --frozen-lockfile --filter client --filter 'server...'
RUN pnpm --filter client --filter 'server...' build
RUN CI=true pnpm install --prod --frozen-lockfile --filter client --filter 'server...'

# Only after the build, which needs the dev dependencies. Turns on Better Auth's rate limit on the
# sign-in routes and its refusal to start without BETTER_AUTH_SECRET, and keeps error details out of
# Express's error pages.
ENV NODE_ENV=production

CMD ["node", "server/dist/index.js"]
