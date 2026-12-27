# Production Dockerfile for EventNexus SaaS (Powered by Ascent Circle)
FROM node:24-alpine AS runtime

WORKDIR /app

# Install production backend dependencies first for layer caching
COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev

# Copy backend and frontend source
COPY server ./server
COPY frontend ./frontend
COPY database ./database

ENV NODE_ENV=production
ENV PORT=2000
ENV HOST=0.0.0.0

# Run as unprivileged non-root user
RUN chown -R node:node /app
USER node

EXPOSE 2000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 2000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/app.js"]
