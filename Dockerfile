# Notes & Reminders MCP server
#
# Default command: stdio mode, for MCP clients and directories (such as Glama) that start the server
# themselves. For HTTP mode (claude.ai connector), override the command; see "Run with Docker" in the README.

# ---- Build: compile TypeScript ----
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- Runtime: production dependencies and compiled code only ----
FROM node:22-slim
ENV NODE_ENV=production \
    NRMCP_HOME=/app \
    HOST=0.0.0.0 \
    PORT=8787
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY config.example.json ./
# data/ holds Microsoft sign-in tokens; owned by the unprivileged "node" user.
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8787
CMD ["node", "dist/server.js", "--stdio"]
