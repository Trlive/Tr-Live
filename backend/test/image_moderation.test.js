// Müstehcenlik denetimi: karar eşikleri + gerçek model ile masum görsel (ffmpeg varsa).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { verdictFor, worstFrame, decodeFrames, classifyFrames } from '../src/modules/media/image_moderation.service.js';

const f = (o) => ({ drawing: 0, hentai: 0, neutral: 0, porn: 0, sexy: 0, ...o });

test('karar eşikleri: açık müstehcen reddedilir, şüpheli incelemeye düşer, normal geçer', () => {
  assert.equal(verdictFor([f({ neutral: 0.99 })]), 'ok');
  assert.equal(verdictFor([f({ drawing: 0.95 })]), 'ok');
  assert.equal(verdictFor([f({ porn: 0.9 })]), 'reject');
  assert.equal(verdictFor([f({ hentai: 0.85 })]), 'reject');
  assert.equal(verdictFor([f({ porn: 0.5, hentai: 0.4 })]), 'reject', 'iki sınıfın toplamı yüksekse reddedilir');
  assert.equal(verdictFor([f({ porn: 0.4 })]), 'review');
  assert.equal(verdictFor([f({ hentai: 0.5 })]), 'review');
  assert.equal(verdictFor([f({ sexy: 0.9 })]), 'review', 'iç çamaşırı / mayo: insan karar verir');
  assert.equal(verdictFor([f({ sexy: 0.6 })]), 'ok');
  // Hareketli görsel: tek kötü kare yeter.
  assert.equal(verdictFor([f({ neutral: 1 }), f({ neutral: 1 }), f({ porn: 0.95 })]), 'reject');
  assert.deepEqual(worstFrame([f({ neutral: 1 }), f({ porn: 0.4 })]).porn, 0.4);
});

let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }

test('gerçek model: masum görseller (sabit + hareketli) geçer, görsel başına makul süre', { skip: !hasFfmpeg && 'ffmpeg yok', timeout: 60000 }, async () => {
  const jpg = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=480x360', '-frames:v', '1', '-f', 'mjpeg', 'pipe:1']);
  const gif = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-t', '3', '-f', 'gif', 'pipe:1']);
  const png = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366cc:size=200x200', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1']);
  for (const [name, buf, minFrames] of [['jpg', jpg, 1], ['gif', gif, 2], ['png', png, 1]]) {
    const { frames, n } = await decodeFrames(buf);
    assert.ok(n >= minFrames && n <= 4, `${name}: kare sayısı ${n}`);
    const t0 = Date.now();
    const scores = await classifyFrames(frames, n);
    assert.equal(scores.length, n);
    for (const s of scores) {
      const sum = Object.values(s).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(sum - 1) < 0.02, `${name}: olasılıklar toplamı ${sum}`);
    }
    assert.equal(verdictFor(scores), 'ok', `${name}: ${JSON.stringify(scores)}`);
    assert.ok(Date.now() - t0 < 10000, `${name}: ${Date.now() - t0} ms`);
  }
  await assert.rejects(decodeFrames(Buffer.from('bu bir görsel değil')), 'çözülemeyen veri hata verir');
});
