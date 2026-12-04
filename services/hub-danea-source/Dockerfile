FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY source.mjs source-server.mjs ./
USER node
CMD ["node","source-server.mjs"]
