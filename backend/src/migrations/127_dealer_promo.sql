-- Bayilere etkinlik / promosyon ödülü (yalnızca işletme sahibi): "bu hafta verilen" bilgi sorgusu için kısmi dizin (sınır yok).
CREATE INDEX IF NOT EXISTS idx_dealer_tx_promo_created ON dealer_transactions(created_at DESC) WHERE type = 'promo';
