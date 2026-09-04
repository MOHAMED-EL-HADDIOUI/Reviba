# Reviba: AI-Powered Code Review Assistant
FROM node:20-slim AS base

# Install Python, pip, git, and build tools
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    python3-venv \
    git \
    ca-certificates \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Install Semgrep
RUN pip3 install --no-cache-dir --break-system-packages semgrep

# Enable Corepack for pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# Copy workspace configuration and manifests
COPY pnpm-lock.yaml* pnpm-workspace.yaml package.json tsconfig.base.json reviba.config.json ./
COPY packages/core/package.json packages/core/
COPY packages/analyzers/package.json packages/analyzers/
COPY packages/llm/package.json packages/llm/
COPY packages/report/package.json packages/report/
COPY packages/github/package.json packages/github/
COPY packages/cli/package.json packages/cli/

# Install dependencies
RUN pnpm install --frozen-lockfile=false

# Copy source trees + brand logo (referenced by HTML/Markdown reports as logo/logo.png)
COPY packages/ packages/
COPY logo/ ./logo/

# Build all packages
RUN pnpm run build

# Link CLI executable
RUN npm link ./packages/cli

ENTRYPOINT ["reviba"]
CMD ["--help"]
