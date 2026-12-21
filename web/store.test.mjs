import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("sync retries, toggles, rollback and deletion", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "notifications-"));
  process.env.HOME = temp;
  mkdirSync(join(temp, ".my-notifications"));
  const { update, rules, db, dir } = await import("./store.mjs");
  assert.equal(dir, join(temp, ".my-notifications"));
  t.after(() => {
    db.close();
    rmSync(temp, { recursive: true });
  });
  const rule = { id: "r", pkg: "example.app", enabled: true, words: ["sample"] };
  const batch = { changes: [rule], events: [{ id: "e", time: 100 }] };
  update(batch);
  update(batch);
  assert.equal(db.prepare("SELECT count(*) n FROM events").get().n, 1);
  assert.deepEqual(rules(), [rule]);
  update({ changes: [{ ...rule, enabled: false }] });
  assert.equal(rules()[0].enabled, false);
  assert.throws(() => update({ changes: [rule, { id: "bad" }] }));
  assert.equal(rules()[0].enabled, false);
  update({ changes: [{ id: "r", deleted: true }] });
  assert.deepEqual(rules(), []);
});
