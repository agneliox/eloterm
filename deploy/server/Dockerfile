# The Eloterm server in a container (RFC 0002, RFC 0009): Node.js 24 for node:sqlite, the server, its one dependency and
# the built web client. Build from the repository root after `npm run build`:
#   docker build -f deploy/server/Dockerfile -t orbit-server .
FROM node:24-slim
WORKDIR /app
COPY deploy/server/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server ./server
COPY dist ./dist
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production ELOTERM_SERVER_HOST=0.0.0.0 ELOTERM_SERVER_PORT=8787 ELOTERM_SERVER_DB=/data/orbit-server.sqlite
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8787/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server/index.cjs"]
