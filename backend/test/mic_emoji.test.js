// Uygulamadaki emoji listesi, sunucunun kabul ettiği numaralar ve sunucudaki dosyalar birbirini tutmalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { MIC_EMOJI_COUNT, NOTO_EMOJIS } from '../src/modules/emoji/emoji.service.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('sunucudaki her emojinin dosyası var ve küçük', () => {
  const dir = new URL('../assets/emoji/', import.meta.url);
  const files = [...NOTO_EMOJIS].map((c) => `${c}.webp`).sort();
  assert.deepEqual(fs.readdirSync(dir).sort(), [...files, 'sabit'].sort());
  assert.deepEqual(fs.readdirSync(new URL('sabit/', dir)).sort(), files, 'zayıf telefon için tek karelik hâli');
  for (const f of files) {
    assert.ok(fs.statSync(new URL(f, dir)).size < 200 * 1024, f);
    assert.ok(fs.statSync(new URL(`sabit/${f}`, dir)).size < 20 * 1024, f);
  }
});

test('uygulamadaki liste sunucuyla aynı uzunlukta ve her emojisi sunucuda var', () => {
  const src = read('../../mobile/lib/widgets/mic_emoji.dart');
  const list = src.slice(src.indexOf('kMicEmojis = ['), src.indexOf('\n];'));
  assert.equal(list.match(/MicEmojiDef\./g).length, MIC_EMOJI_COUNT);
  const codes = [...list.matchAll(/\.noto\('([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(codes)].sort(), [...NOTO_EMOJIS].sort());
});

test('emoji dosyaları sunucu imajına konur', () => {
  assert.match(read('../Dockerfile'), /^COPY assets \.\/assets$/m);
});
