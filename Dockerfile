# syntax=docker/dockerfile:1

# Single-app Dockerfile for the Research Studio app (@wiserfiles/studio).
#   docker build -t wiserfiles-studio .

FROM node:22-bookworm-slim AS deps
WORKDIR /app
# corepack ships with Node 22 and reads `packageManager` from package.json.
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/studio/package.json apps/studio/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile

FROM node:22-bookworm-slim AS builder
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* vars are inlined into the client bundle at build time, so the
# Clerk publishable key MUST be present here (not just at runtime).
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
RUN pnpm --filter @wiserfiles/studio build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# Run as a non-root user. No passwordless sudo is granted: user-submitted code
# runs in this container, and sudo + a package manager is a documented
# privilege-escalation path. TeX collections are pre-installed here, and missing
# .sty packages install into the app user's own texmf tree via tlmgr (no root).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-pip python3-pytest \
      latexmk texlive-extra-utils texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-fonts-extra texlive-science texlive-publishers texlive-pictures texlive-bibtex-extra texlive-xetex texlive-luatex fonts-liberation biber pandoc python3-matplotlib python3-pandas g++ \
 && pip3 install --no-cache-dir --break-system-packages openpyxl==3.1.5 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --shell /bin/bash app

RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/studio/package.json apps/studio/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY packages/ui/package.json packages/ui/package.json
RUN pnpm install --frozen-lockfile --prod

# Workspace package sources (the app is transpile-bundled, but keep the sources
# so runtime resolution of @wiserfiles/* never hits a dangling workspace link).
COPY packages/shared ./packages/shared
COPY packages/ui ./packages/ui

COPY --from=builder /app/apps/studio/.next ./apps/studio/.next
COPY --from=builder /app/apps/studio/public ./apps/studio/public
COPY --from=builder /app/apps/studio/next.config.ts ./apps/studio/next.config.ts
# Server-side helper scripts.
COPY scripts/roster-export.py ./scripts/roster-export.py
COPY scripts/assess-export.py ./scripts/assess-export.py
COPY scripts/sandbox-runner.mjs ./scripts/sandbox-runner.mjs
COPY scripts/log-binary-versions.sh ./scripts/log-binary-versions.sh
COPY vendor/doctest/doctest.h /doctest/doctest.h

# Give the runtime user ownership of the app directory (Next.js writes .next/cache),
# then drop privileges.
RUN chown -R app:app /app

USER app

EXPOSE 3000
CMD ["sh", "-c", "sh /app/scripts/log-binary-versions.sh && pnpm --filter @wiserfiles/studio start"]
