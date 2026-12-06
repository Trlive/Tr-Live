-- Haftalık etkinlik Coin ödülü: owner yetkisinin VERİTABANI koruması (uygulama sürümünden bağımsız).
--
-- Neden: weekly_event_config.rewards içindeki Coin ödülü, hafta kapanınca kazanana otomatik yazılan YENİ Coin'dir
-- (wallet_transactions 'event_reward'), yani Coin üretimidir. 2.163.7 denetiminde uygulama katmanında owner'a bağlandı
-- (admin_security.routes.js PUT /weekly-events/:kind). Diğer ekonomi ayarları (checkinCoins…) gibi bu kural da
-- veritabanında durur: eski bir sürüme dönülse ya da uygulama katmanı atlansa bile Coin ödülü yalnızca mali işlem
-- işaretiyle (trlive.finance_actor = finance_owners'taki owner) ve trlive_minter rolü varsa yalnız o rolden değişir.
--
-- Dokunulmayanlar: mevcut ödül değerleri ve mali kayıtlar (bu dosya veri değiştirmez); Coin dışı ödüller (WIP, eşya),
-- kurallar, hediye, açık/kapalı; hafta kapanışının ödül dağıtımı (settleWeek yalnız OKUR, wallet 'event_reward' yazar —
-- o tür finance_guard kapsamında değildir, otomatik servis işlemi olarak çalışmaya devam eder).
--
-- Geri alma: tools/sql/geri_al_135_event_prize_guard.sql (tetikleyici ve iki fonksiyonu kaldırır; veri değişmez).

CREATE OR REPLACE FUNCTION event_coin_rewards(r jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(string_agg(s.k || ':' || s.amt, ',' ORDER BY s.k, s.amt), '')
    FROM (SELECT e.key AS k, x->>'amount' AS amt
            FROM jsonb_each(CASE WHEN jsonb_typeof(r) = 'object' THEN r ELSE '{}'::jsonb END) e,
                 jsonb_array_elements(CASE WHEN jsonb_typeof(e.value) = 'array' THEN e.value ELSE '[]'::jsonb END) x
           WHERE x->>'type' = 'coins') s
$$;

CREATE OR REPLACE FUNCTION event_prize_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  before_c text := CASE WHEN TG_OP = 'INSERT' THEN '' ELSE event_coin_rewards(OLD.rewards) END;
  after_c  text := CASE WHEN TG_OP = 'DELETE' THEN '' ELSE event_coin_rewards(NEW.rewards) END;
BEGIN
  IF before_c IS DISTINCT FROM after_c THEN
    IF NOT finance_actor_ok() THEN
      RAISE EXCEPTION 'event_prize_guard: etkinlik Coin ödülü yalnızca işletme sahibinin 2FA''lı oturumuyla değiştirilebilir'
        USING ERRCODE = '42501';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trlive_minter')
       AND NOT pg_has_role(current_user, 'trlive_minter', 'USAGE') THEN
      RAISE EXCEPTION 'event_prize_guard: etkinlik Coin ödülü yalnızca ayrı finans bağlantısından yazılabilir'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

DROP TRIGGER IF EXISTS trg_event_prize_guard ON weekly_event_config;
CREATE TRIGGER trg_event_prize_guard BEFORE INSERT OR UPDATE OR DELETE ON weekly_event_config
  FOR EACH ROW EXECUTE FUNCTION event_prize_guard();
