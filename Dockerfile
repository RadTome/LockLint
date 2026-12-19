# Build the CLI once, then ship a small non-root runtime image.
FROM node:25-alpine AS build
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/package.json
COPY packages/cli/package.json packages/cli/package.json
COPY packages/lsp/package.json packages/lsp/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --no-audit --no-fund

COPY packages/engine packages/engine
COPY packages/cli packages/cli
RUN npm run build:engine && npm run build:cli && npm prune --omit=dev

FROM node:25-alpine
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules node_modules
COPY --from=build --chown=node:node /app/packages/engine/package.json packages/engine/package.json
COPY --from=build --chown=node:node /app/packages/engine/dist packages/engine/dist
COPY --from=build --chown=node:node /app/packages/cli/package.json packages/cli/package.json
COPY --from=build --chown=node:node /app/packages/cli/dist packages/cli/dist

USER node
ENTRYPOINT ["node", "/app/packages/cli/dist/cli.js"]
CMD ["--help"]
