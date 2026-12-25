FROM node:22-alpine
WORKDIR /app
COPY services/cloud-core/src/crypto.js ./services/cloud-core/src/crypto.js
COPY services/campus-relay ./services/campus-relay
WORKDIR /app/services/campus-relay
ENV PORT=8790
EXPOSE 8790
CMD ["node", "src/relay-server.js"]