FROM node:22-alpine
WORKDIR /app
COPY packages ./packages
COPY portal/shared/qbank-dedup.js ./portal/shared/qbank-dedup.js
COPY services/cloud-core ./services/cloud-core
WORKDIR /app/services/cloud-core
RUN npm install --omit=dev --no-audit --no-fund
ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787
CMD ["node", "src/server.js"]
