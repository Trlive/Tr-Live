-- Bayilere etkinlik / promosyon ödülü (yalnızca işletme sahibi): haftalık sınır sorgusu için kısmi dizin.
CREATE INDEX IF NOT EXISTS idx_dealer_tx_promo_created ON dealer_transactions(created_at DESC) WHERE type = 'promo';
