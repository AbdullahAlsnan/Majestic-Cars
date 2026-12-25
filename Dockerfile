FROM node:24-alpine
WORKDIR /app
COPY . ./
RUN mkdir -p public && for f in index.html catalog.js maj-assistant.js logo.png manifest.json icon.svg sw.js sitemap.xml robots.txt llms.txt offline.html icon-192.png icon-512.png icon-maskable-512.png apple-touch-icon.png; do if [ -f "$f" ]; then cp "$f" "public/$f"; fi; done && for f in splash-*.png; do if [ -f "$f" ]; then cp "$f" "public/$f"; fi; done && for d in cars brands ar privacy terms stock used; do if [ -d "$d" ]; then cp -r "$d" "public/$d"; fi; done && test -f public/index.html && test -f public/logo.png && test -f public/offline.html && test -f public/icon-512.png
ENV PORT=3000 DATABASE_PATH=/data/data.db
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.js"]
