#!/usr/bin/env node
// Migration 137'deki yuva taslaklarını mobil widget testinin okuduğu fikstüre yazar / karşılaştırır.
// Tek kaynak migration'dır; fikstür elle düzenlenmez. test/sdui_v2_drafts.test.js ikisinin aynı olduğunu denetler.
//   node tools/sdui_slot_fixtures.mjs --write
import { readFileSync, writeFileSync } from 'node:fs';

const MIG = new URL('../src/migrations/137_sdui_slot_drafts.sql', import.meta.url);
export const FIXTURE = new URL('../../mobile/test/fixtures/sdui_slot_drafts.json', import.meta.url);

export function slotDrafts() {
  const out = {};
  const re = /SET draft = '((?:[^']|'')*)'::jsonb\s+WHERE screen_id = '([a-z_]+)'/g;
  for (const m of readFileSync(MIG, 'utf8').matchAll(re)) out[m[2]] = JSON.parse(m[1].replace(/''/g, "'"));
  return out;
}

export const render = () => `${JSON.stringify(slotDrafts(), null, 2)}\n`;

if (process.argv.includes('--write')) {
  writeFileSync(FIXTURE, render());
  console.log('yazıldı:', FIXTURE.pathname);
}
