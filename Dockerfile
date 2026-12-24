FROM node:22-alpine
WORKDIR /app
COPY package.json README.md .env.example ./
COPY server ./server
COPY public ./public
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data BACKUP_DIR=/backups
VOLUME /data /backups
EXPOSE 8080
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
