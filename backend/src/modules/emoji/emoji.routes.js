import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { requireAuth } from '../../middleware/authentication/auth.js';
import { ipLimit } from '../../middleware/security/firewall.js';
import { activeWip } from '../system/wip.service.js';
import { NOTO_EMOJIS, customEmojis } from './emoji.service.js';

export const router = Router();
const DIR = fileURLToPath(new URL('../../../assets/emoji/', import.meta.url));

// Uygulamayla gelen hareketli emojilerin dosyaları. Yalnız listedeki adlar; dosyalar sunucuyla birlikte gelir, dışarıdan indirilmez.
// ?still=1: zayıf telefonlar için tek karelik hâli (hareketlinin ilk karesi bazı emojilerde yarımdır).
router.get('/noto/:code', ipLimit('emoji', 600, 60e3), (req, res) => {
  const code = String(req.params.code ?? '').toLowerCase().replace(/\.(webp|gif)$/, '');
  if (!NOTO_EMOJIS.has(code)) return res.status(404).json({ message: 'Emoji bulunamadı.' });
  res.set('Cache-Control', 'public, max-age=2592000, immutable');
  res.sendFile(`${req.query.still === '1' ? 'sabit/' : ''}${code}.webp`, { root: DIR });
});

// Panelden eklenen emojiler ve kişinin WIP seviyesi (kilitli emojiyi göstermek için).
router.get('/mic', requireAuth, async (req, res) => {
  const [custom, wip] = await Promise.all([customEmojis(), activeWip(req.user.id)]);
  res.json({ custom, wipLevel: wip?.level ?? 0 });
});
