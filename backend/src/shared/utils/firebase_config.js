// Telefon bildirimi (FCM) ayarları: sunucu panelinden girilen iki Firebase dosyası okunur (ağsız).
import { parseServiceAccount } from './google_service_account.js';

const PACKAGE = 'com.trlive.tr_live';

/** google-services.json → uygulamanın Firebase'i başlatması için gereken değerler. Eksik/bozuksa null. */
export function parseGoogleServices(raw, pkg = PACKAGE) {
  try {
    const j = JSON.parse(String(raw ?? ''));
    const c = j.client.find((x) => x.client_info?.android_client_info?.package_name === pkg);
    const out = {
      projectId: j.project_info.project_id, senderId: String(j.project_info.project_number),
      appId: c.client_info.mobilesdk_app_id, apiKey: c.api_key[0].current_key,
    };
    return Object.values(out).every((v) => typeof v === 'string' && v) ? out : null;
  } catch { return null; }
}

/** Hizmet hesabı (GİZLİ; yalnız sunucuda kalır). */
export const firebaseAccount = () => parseServiceAccount(process.env.FIREBASE_SERVICE_ACCOUNT);
/** Uygulamaya giden (gizli olmayan) ayar; bildirim kapalıysa ya da iki dosya farklı projedense null. */
export function pushClientConfig() {
  const c = parseGoogleServices(process.env.FIREBASE_GOOGLE_SERVICES);
  const sa = firebaseAccount();
  return c && sa && (!sa.project_id || sa.project_id === c.projectId) ? c : null;
}
