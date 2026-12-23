FROM node:24-alpine
WORKDIR /app
COPY . ./
RUN mkdir -p public && for f in index.html catalog.js logo.png manifest.json icon.svg sw.js sitemap.xml robots.txt; do if [ -f "$f" ]; then cp "$f" "public/$f"; fi; done && for d in cars brands privacy terms stock; do if [ -d "$d" ]; then cp -r "$d" "public/$d"; fi; done && test -f public/index.html && test -f public/logo.png
ENV PORT=3000 DATABASE_PATH=/data/data.db
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
