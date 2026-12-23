FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
# 原生套件都附有編譯好的檔案，不需要在映像裡編譯
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build
EXPOSE 3000
CMD ["node", "dist/server.mjs"]
