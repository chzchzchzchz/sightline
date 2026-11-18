# Project Antigravity — Production Dockerfile
# Multi-stage build: build assets with esbuild, then run a lean runtime image.

# ---------------------------------------------------------------
# Stage 1: Build
# ---------------------------------------------------------------
FROM node:20-alpine AS builder
WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile

# Copy everything and build (vite for client, esbuild for server)
COPY . .
RUN pnpm build

# ---------------------------------------------------------------
# Stage 2: Runtime
# ---------------------------------------------------------------
FROM node:20-alpine AS runner
WORKDIR /app

# Non-root user for security
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/shared ./shared

USER nextjs

EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000

# Health check: the load balancer hits /api/ready
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:3000/api/ready || exit 1

CMD ["node", "dist/index.js"]
