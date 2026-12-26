// Panel ön izlemesi hediyeyi telefondakiyle aynı yere koymalı. Örnekler uygulamanın testiyle ortaktır
// (mobile/test/fx_place_test.dart): kuralın bir tarafta değişip öbür tarafta unutulmasını bu dosya yakalar.
import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { areaOf, fxOf, placeFx } from "../src/modules/admin/asset_management/fx-place.ts";

const cases = JSON.parse(fs.readFileSync(new URL("../../../mobile/test/fixtures/fx_place_cases.json", import.meta.url), "utf8"));

test("hediyenin yeri uygulamadakiyle aynı", () => {
  assert.ok(cases.length > 50);
  for (const { name, screen, vapc, stage, rect } of cases) {
    const p = placeFx(...screen, fxOf(vapc), stage) ?? areaOf(...screen, stage);
    for (const [i, v] of [p.x, p.y, p.w, p.h].entries()) assert.ok(Math.abs(v - rect[i]) < 0.01, `${name}: ${JSON.stringify(p)} ≠ ${rect}`);
  }
});
