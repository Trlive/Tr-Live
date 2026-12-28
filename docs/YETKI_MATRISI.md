# TR LIVE — Yönetim Yetki Matrisi (Owner / Admin / Yardımcı Admin)

Bu belge, yönetim tarafındaki rolleri ve her rolün **arka uçta zorunlu kılınan**
(yalnızca menüde gizlenen değil) erişimlerini özetler. Tek bir yönetim altyapısı
vardır; roller menü ve işlemlerle ayrışır. **Menüyü gizlemek API erişimi vermez:**
yetki her istekte arka uçta denetlenir.

Kaynak dosyalar:
- `backend/src/middleware/authentication/auth.js` — `requireRole`, `requireStaff`, `requireSuperAdmin`
- `backend/src/middleware/authentication/privilege.js` — `requireOwner` (MFA + mali aktör + denetim)
- `backend/src/shared/rules/staff.rules.js` — `SUPPORT_ROUTES` allowlist, `supportMayCall`
- `backend/src/modules/admin/admin.routes.js` — ana `/api/admin` yönlendiricisi (default-deny)
- `backend/src/app.js` — ayrı mount edilen admin yönlendiricileri
- `web/panel/src/core/layout/panel-shell.tsx` — role göre menü gizleme (`adminOnly` + `isFull`)

---

## Roller

| Rol | `system_role` | Nasıl tanınır | MFA | Kapsam |
|-----|---------------|---------------|-----|--------|
| **Owner (Sahip)** | `admin` + `is_owner` | `OWNER_USER_IDS` ortam değişkeni **ve** `users.is_owner` | **Zorunlu** (ayrıcalıklı MFA) + mali aktör | Tüm admin + mali hareketler (çekim onayı, bakiye düzeltme, ödeme teyidi) |
| **Admin (Yönetici)** | `admin` | `system_role = 'admin'` | Admin uçlarında zorunlu | Tüm yönetim panelleri; mali **işlem** uçları owner'a ayrılı |
| **Yardımcı Admin** | `support` | `system_role = 'support'` | Erişebildiği uçlarda zorunlu | Yalnızca `SUPPORT_ROUTES` allowlist'i (destek + sınırlı kullanıcı moderasyonu) |
| **Kullanıcı** | `user` / boş | — | — | Yönetim yok |

> Owner, ayrı bir `system_role` değildir; tam yetkili bir admindir ve ek olarak
> mali hareketler için `requireOwner` (MFA + `runAsFinanceActor`) ve veritabanı
> tarafında `finance_guard` tetikleyicisiyle korunur.

---

## Arka uç zorlaması (katmanlar)

1. **`requireStaff`** — `admin` veya `support` olmalı (oturum + gerekli MFA).
2. **Ana `/api/admin` yönlendiricisi** (`admin.routes.js`): `requireStaff`'tan sonra
   **default-deny**. İstek `admin` değilse `supportMayCall(method, path)` allowlist'ine
   bakılır; eşleşmezse **403**. Mali yollar reddedilince denetim kaydına yazılır.
3. **`requireSuperAdmin`** — yalnızca `admin` (yardımcı admin reddedilir). Ayrı mount
   edilen hassas yönlendiricilerin tamamı bununla korunur.
4. **`requireOwner`** — `is_owner` + ayrıcalıklı MFA + mali aktör. Para hareketi
   doğuran işlemlere (çekim onayı, bakiye düzeltme, ödeme teyidi) özeldir.
5. **Veritabanı**: mali tablolarda `finance_guard` tetikleyicisi, oturum mali aktör
   bağlamı olmadan yazmayı engeller (uygulama katmanı atlansa bile savunma).

---

## Ayrı mount edilen admin yönlendiricileri (app.js)

| Uç | Guard | Admin | Yardımcı Admin | Owner |
|----|-------|:-----:|:--------------:|:-----:|
| `/api/admin/usd` (Fasulye cüzdanı: görme, çekim reddi) | `requireSuperAdmin` | ✅ | ❌ | ✅ |
| `/api/admin/usd/withdrawals/:id/pay` (çekimi ödendi yapmak) | `requireOwner` | ❌ | ❌ | ✅ |
| `/api/admin/usd/adjust` (bakiye düzeltme) | `requireOwner` | ❌ | ❌ | ✅ |
| `/api/admin/publisher` (yayıncı güvenliği) | okuma, başvuru / itiraz kararı ve geçici kısıtlama `requireSuperAdmin`; telefon ve kişi bağı, süresiz kısıtlama, kısıtlamayı kaldırma, ayarlar `requireOwner` | kısmen | ❌ | ✅ |
| `/api/admin/contracts` (sözleşme şablonları) | `requireSuperAdmin` | ✅ | ❌ | ✅ |
| `/api/admin/payments` (ödeme siparişleri) | `requireSuperAdmin` | ✅ | ❌ | ✅ |
| `/api/admin/payments/orders/:no/confirm` (havale teyidi) | `requireOwner` | ❌ | ❌ | ✅ |
| `/api/admin/dealer-shop` (bayi paketleri ve ödeme yöntemleri) | okuma `requireSuperAdmin`, yazma `requireOwner` | yalnız görür | ❌ | ✅ |
| `/api/admin/payments/tiers`, `/campaigns` (kademe, kampanya) | `requireOwner` | yalnız görür | ❌ | ✅ |
| `/api/admin/lucky-pools/:giftId/seed` (havuza Coin eklemek) | `requireOwner` | ❌ | ❌ | ✅ |
| `/api/admin/app-config` içinde e-posta sunucusu ve telefon doğrulama (Firebase) projesi | bu alanlar `requireOwner` | yalnız görür | ❌ | ✅ |
| `/api/admin/activities` (etkinlik işlemleri) | `requireSuperAdmin`; Coin imza anahtarı ve anahtarlı etkinliği açmak `requireOwner` | ✅ (anahtar hariç) | ❌ | ✅ |
| `/api/admin/plugins` (oyun paketleri) | `requireSuperAdmin` | ✅ | ❌ | ✅ |
| `/api/admin/mic-skins` | `requireSuperAdmin` | ✅ | ❌ | ✅ |
| `/api/admin/room-themes` | `requireSuperAdmin` | ✅ | ❌ | ✅ |
| `/api/admin/screenshots` | `requireStaff` | ✅ | ✅ (moderasyon) | ✅ |

> **Screenshots** bilinçli olarak `requireStaff`'tır: yardımcı admin moderasyon için
> ekran görüntülerini görebilir. Diğer tüm ayrı yönlendiriciler `requireSuperAdmin`
> olduğundan, yardımcı admin bunlara **arayüzden bağımsız** olarak giremez.

---

## Yardımcı Admin allowlist'i (`SUPPORT_ROUTES`)

Yardımcı admin ana `/api/admin` altında yalnızca şunları çağırabilir:

- `GET /users`, `GET /users/list`, `GET /users/:id/detail` — kullanıcı listesi/detayı
- `GET /overview/pending` — bekleyen iş sayıları
- `GET /grantables`, `POST /users/:id/grant`, `POST /users/:id/level` — sınırlı rozet/seviye
- `POST /users/:id/ban`, `POST /users/:id/unban` — ban/ban kaldırma
- `POST /users/:id/display-name`, `POST /users/:id/avatar` — ad/avatar moderasyonu
- `POST /users/:id/chat-restriction` — sohbet kısıtlama
- `POST|DELETE /users/:id/wip` — WIP ver/al
- `GET /support/threads`, `GET /support/:id`, `POST /support/:id/reply` — destek talepleri
- `GET /me/permissions` — kendi yetkilerini sorgulama

Bu listede **olmayan** her şey (mali kayıtlar, ödemeler, maaş dönemleri, sözleşmeler,
ayarlar, bayiler, staff yönetimi vb.) yardımcı admine **403** döner.

`mayActOnUser` / `roomStaffShield`: yardımcı admin başka bir yetkiliyi (admin/support)
veya korunan hesapları ban/işlem yapamaz.

---

## Panel menü ayrışması (görsel)

`panel-shell.tsx`:
- `isFull = systemRole === 'admin'` (owner dahil).
- `adminOnly: true` bağlantılar yardımcı admine **gösterilmez**.
- Yardımcı admin menüde yalnızca **Destek** ve **Kullanıcılar** görür.
- Owner, `/api/admin/me/permissions` → `owner:true` ile ek mali işlem düğmelerini görür.

Bu yalnızca görsel sadeleştirmedir; gerçek koruma yukarıdaki arka uç katmanlarındadır.

---

## Korunan değişmezler

- **Menü gizleme ≠ API erişimi**: her uç arka uçta rol denetler (default-deny).
- **MFA**: admin/owner uçları MFA ister; owner mali işlemleri ayrıca ayrıcalıklı MFA.
- **Mali ayrım**: para hareketi yalnızca owner (`requireOwner`) + `finance_guard` DB
  tetikleyicisi. Admin, mali **görüntüleme** yapabilir ama owner'a ayrılı mali
  **işlemleri** yapamaz.
- **Geçmiş yetkiler**: mevcut rol/allowlist yapısı korunmuştur; hiçbir rolün önceden
  sahip olduğu yetki gerekçesiz kaldırılmamıştır.
