// Sağlayıcı protokol adaptörleri. Her adaptör aynı arayüzü uygular:
//   verify({ providerId, op, headers, rawBody, secrets }) → { ok, slot } | { ok:false, reason }
//   parse(op, body) → kanonik istek (native.js başlığındaki alanlar)
//   respond(status, body) → { status, body }    error(e) → { status, body }
// Sağlayıcıya özgü alan adları, imza biçimi ve hata kodları yalnız adaptörde çözülür; finans çekirdeği (core.js) değişmez.
// Gerçek sağlayıcı anlaşması ve resmî API belgesi olmadan buraya adaptör EKLENMEZ.
import * as native from './native.js';

const ADAPTERS = Object.freeze({ native });

export const ADAPTER_IDS = Object.freeze(Object.keys(ADAPTERS));

export function adapterFor(name) {
  return ADAPTERS[name ?? 'native'] ?? null;
}
