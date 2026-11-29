# Yönetim paneli: veritabanı aktarma (pg_dump/psql) için PostgreSQL araçlarının bulunduğu imaj + Node.
FROM postgres:18-alpine
RUN apk add --no-cache nodejs
WORKDIR /app
COPY server.mjs backup_crypto.mjs ./
# Şifreli yedek (TRLB2) bu imajın Node sürümünde doğru çalışmıyorsa imaj derlenmez; eski panel çalışmaya devam eder.
RUN node /app/backup_crypto.mjs selftest
ENTRYPOINT []
EXPOSE 8090
CMD ["node", "/app/server.mjs"]
