FROM node:24-alpine
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
ENV PORT=3000 DATABASE_PATH=/data/data.db
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
