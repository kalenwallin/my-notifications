import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("sync retries, toggles, rollback and deletion", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "notifications-"));
  process.env.HOME = temp;
  mkdirSync(join(temp, ".my-notifications"));
  const { update, rules, db, dir, imagePath } = await import("./store.mjs");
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

  const data = Buffer.from("icon").toString("base64");
  update({ images: [{ id: "app-example.app", data }] });
  assert.equal(readFileSync(imagePath("app-example.app"), "utf8"), "icon");
  assert.throws(() =>
    update({ images: [{ id: "../escape", data }], events: [{ id: "x", time: 1 }] }),
  );
  assert.equal(existsSync(join(dir, "escape")), false);
  assert.equal(db.prepare("SELECT count(*) n FROM events WHERE id='x'").get().n, 0);

  const current = { id: "session", activeKey: "test", time: 200, title: "Charging" };
  update({ events: [current] });
  const before = db.prepare("select rowid from events where id='session'").get();
  update({ events: [{ ...current, title: "Charging 80%" }] });
  update({ events: [{ ...current, activeKey: undefined, ended: 300 }] });
  const after = db.prepare("select rowid,data from events where id='session'").get();
  assert.equal(after.rowid, before.rowid);
  assert.equal(JSON.parse(after.data).activeKey, undefined);
  assert.equal(JSON.parse(after.data).ended, 300);

  const charge = { pkg: "com.android.systemui", channel: "CHR" };
  update({
    events: [
      { ...charge, id: "tick1", time: 500 },
      { ...charge, id: "tick2", time: 1000 },
      { ...charge, id: "fb-original", time: 1500 },
      { ...charge, id: "separate", time: 200000 },
    ],
  });
  assert.deepEqual(
    db
      .prepare("select id from history where time>=500 order by time")
      .all()
      .map((r) => r.id),
    ["tick2", "fb-original", "separate"],
  );
  assert.equal(db.prepare("select count(*) n from events where time>=500").get().n, 4);
  update({
    events: [{ ...charge, id: "live", time: 201000, tracked: true, activeKey: "battery" }],
  });
  assert.deepEqual(
    db
      .prepare("select id from history where time>=200000")
      .all()
      .map((r) => r.id),
    ["live"],
  );
});
