import fs from 'node:fs';

/** Sunucudaki /opt/trlive/state (compose ile bağlı): boş alanı ana diskin boş alanıdır. */
export const STATE_DIR = '/srv/state';

/** Diskteki boş alan (bayt). Klasör yoksa (geliştirme) sınır yoktur. */
export function freeBytes(dir = STATE_DIR) {
  try {
    const s = fs.statfsSync(dir);
    return s.bavail * s.bsize;
  } catch {
    return Infinity;
  }
}
