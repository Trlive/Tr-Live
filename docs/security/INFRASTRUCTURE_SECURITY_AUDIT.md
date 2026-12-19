# TR Live — Altyapı Güvenlik Denetimi (yalnız depo yapılandırması)

Tarih: 2026-12-19. **Üretim sunucusuna bağlanılmadı.** Aşağıdakiler depodaki kurulum betikleri ve yapılandırma
dosyalarının incelemesidir; sunucuda gerçekten bu durumda olup olmadıkları **TEST EDİLEMEDİ**. Gerçek sunucuda yapılacak
her değişiklik ayrı bir uygulama planıdır (bkz. sonda).

## Depodan doğrulananlar (STATİK)
| Konu | Kanıt | Değerlendirme |
|---|---|---|
| Uygulama portları yalnız yerel | `deploy/oracle/compose.yml`: `127.0.0.1:3000`, `127.0.0.1:8090`, `127.0.0.1:8091` | İyi: API, panel ve yardımcı servis dışarı açık değil; yalnız Caddy (80/443) |
| PostgreSQL dışarı açık değil | `compose.yml` veritabanı servisinde `ports` yok; sağlık kontrolü 127.0.0.1 | İyi |
| Güvenlik duvarı | `deploy/oracle/firewall.sh`: yalnız 80, 443, 7881/tcp, 7882/udp, 5349/tcp, 3478/udp (LiveKit/TURN) ve docker ağından 7880 | İyi |
| Bulut meta veri adresine kapsayıcı erişimi | `firewall.sh`: `DOCKER-USER` zincirinde 169.254.169.254 REJECT | İyi (SSRF etkisini sınırlar) |
| TLS | Caddy otomatik sertifika (`deploy/oracle/install.sh` Caddyfile üretimi) | Sunucuda TEST EDİLEMEDİ |
| HTTP güvenlik başlıkları | `backend/src/app.js` `helmet` | DOĞRULANDI (kod) |
| Yedek şifreleme | `deploy/oracle/backup.sh`: AES-GCM + RSA-OAEP açık anahtar; finans anahtarları yedeğe şifreli eklenir | İyi; geri yükleme provası önceki görevde belgelendi |
| Veritabanı rol ayrımı (en az ayrıcalık) | `deploy/oracle/db_roles.sql`: `trlive_owner` / `trlive_app` / finans rolü; uygulama defter silemez | İyi; canlıda uygulanıp uygulanmadığı TEST EDİLEMEDİ |
| Güncelleme öncesi yedek, sağlık kontrolü, geri dönüş | `deploy/oracle/update.sh` | Önceki görevlerde doğrulandı (kod) |
| Gizli anahtarlar | `env/secrets.env` sunucuda üretilir, depoda yok; gitleaks bugünkü ağaçta gerçek sır bulmadı | İyi (geçmişte SEC-01 var) |

## Doğrulanamayanlar (KAPSAM DIŞI — erişim yok)
SSH yapılandırması (parola girişi, root girişi, anahtar türü), açık portların dışarıdan taraması, sistem kullanıcıları,
gereksiz servisler, TLS sürüm/şifre takımları, günlük saklama süresi, disk şifrelemesi, Oracle güvenlik listeleri
(VCN security list), izleme / uyarı.

## Owner'ın sunucuda yapacağı salt okunur kontroller (öneri)
1. `sudo sshd -T | grep -Ei 'passwordauthentication|permitrootlogin|pubkeyauthentication'` → `no`, `no` (ya da `prohibit-password`), `yes` beklenir.
2. `sudo ss -tulpn` → 3000/8090/8091/5432 yalnız `127.0.0.1`'de dinlemeli.
3. Başka bir makineden `nmap -Pn -p- <sunucu>` → yalnız 22, 80, 443 ve LiveKit portları.
4. `curl -sI https://<alan adı>/api/health` → `strict-transport-security` başlığı.
5. `docker compose ps` → bütün servisler `healthy`.
6. Oracle Console → VCN güvenlik listesi, `firewall.sh` ile aynı portlar.

Bu kontroller veri değiştirmez. Sonuçlar bu belgeye eklenmeden altyapı "doğrulandı" sayılmamalıdır.
