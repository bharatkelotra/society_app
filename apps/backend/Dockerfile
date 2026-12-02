# Build context = repository root:  docker build -f apps/backend/Dockerfile -t society-api .
FROM node:22-alpine AS build
WORKDIR /repo
RUN npm i -g pnpm@12.25.1
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/backend/package.json apps/backend/
COPY apps/backend/prisma apps/backend/prisma
RUN pnpm install --frozen-lockfile --filter @society/backend... --filter @society/shared...
COPY packages/shared packages/shared
COPY apps/backend apps/backend
RUN pnpm --filter @society/shared build && pnpm --filter @society/backend build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /repo
RUN npm i -g pnpm@12.25.1
COPY --from=build /repo /repo
USER node
WORKDIR /repo/apps/backend
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/api/v1/health || exit 1
CMD ["node", "dist/main.js"]
