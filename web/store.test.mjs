import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("sync retries, toggles, rollback and deletion", async (t) => {
  const temp = mkdtempSync(join(tmpdir(), "notifications-"));
  process.env.HOME = temp;
  mkdirSync(join(temp, ".my-notifications"));
  const {
    update,
    rules,
    db,
    dir,
    imagePath,
    alerts,
    dismiss,
    pendingDismissals,
    pendingSnoozes,
    pendingRules,
    confirmDismissals,
  } = await import("./store.mjs");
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

  const media = { pkg: "com.android.systemui", channel: "MediaOngoingActivity", time: 250000 };
  update({
    events: [
      { ...media, id: "media", activeKey: "player" },
      { ...media, id: "fb-media" },
      { ...media, id: "other-app", pkg: "example.app" },
      { ...media, id: "no-channel", channel: undefined },
    ],
  });
  assert.deepEqual(
    db
      .prepare("select id from history where time=250000 order by id")
      .all()
      .map((r) => r.id),
    ["no-channel", "other-app"],
  );

  const mail = {
    pkg: "com.google.android.gm",
    channel: "mail",
    title: "Sender",
    body: "Hello",
    tracked: true,
  };
  update({
    events: [
      { ...mail, id: "header", time: 260000, activeKey: "0" },
      { ...mail, id: "email", time: 260010, activeKey: "1", alert: true },
      { ...mail, id: "header-again", time: 268000, activeKey: "0" },
      // Separate emails with the same content both alert.
      { ...mail, id: "email-2", time: 260020, activeKey: "2", alert: true },
      { ...mail, id: "other-account", time: 260010, channel: "mail2" },
      { ...mail, id: "ended", time: 270000, ended: 271000, title: "Old", alert: true },
      { ...mail, id: "later", time: 275000, title: "Old" },
      { ...mail, id: "matched-1", time: 280000, title: "Spam", matched: "r" },
      { ...mail, id: "matched-2", time: 280005, title: "Spam", matched: "r" },
      { ...mail, id: "fb-mail-1", time: 285000, title: "Import" },
      { ...mail, id: "fb-mail-2", time: 285000, title: "Import" },
      { ...mail, id: "app-1", time: 290000, pkg: "example.app" },
      { ...mail, id: "app-2", time: 290000, pkg: "example.app" },
    ],
  });
  assert.deepEqual(
    db
      .prepare("select id from history where time between 260000 and 290000 order by time,id")
      .all()
      .map((r) => r.id),
    [
      "email",
      "other-account",
      "email-2",
      "ended",
      "later",
      "matched-2",
      "fb-mail-2",
      "app-1",
      "app-2",
    ],
  );

  update({
    events: ["email", "email-2"].map((id) => ({ ...mail, id, time: 260010, ended: 300000 })),
  });

  const ids = () => alerts().map((e) => e.id);
  const alert = { id: "a1", activeKey: "chat", time: 300000, alert: true };
  update({
    events: [
      alert,
      { ...alert, id: "filtered", activeKey: "spam", matched: "r" },
      { ...alert, id: "quiet", activeKey: "music", alert: undefined },
      { ...alert, id: "gone", activeKey: undefined, ended: 1 },
    ],
  });
  assert.deepEqual(ids(), ["a1"]);
  assert.equal(dismiss("gone"), false);
  assert.equal(dismiss("missing"), false);
  assert.equal(dismiss("a1"), true);
  assert.equal(dismiss("a1"), false);
  assert.deepEqual(ids(), []);
  assert.deepEqual(pendingDismissals(), ["a1"]);
  assert.deepEqual(pendingSnoozes(), []);
  assert.deepEqual(pendingRules(), {});
  assert.equal(dismiss("quiet", true, "new-rule"), true);
  assert.deepEqual(pendingRules(), { quiet: "new-rule" });
  assert.deepEqual(pendingSnoozes(), ["quiet"]);
  confirmDismissals(["quiet"]);
  assert.deepEqual(pendingSnoozes(), []);
  assert.deepEqual(pendingRules(), {});
  // A newer message under the same key still alerts. Confirming never revives the old one.
  update({ events: [{ ...alert, id: "a2" }] });
  confirmDismissals(["a1"]);
  assert.deepEqual(pendingDismissals(), []);
  assert.deepEqual(ids(), ["a2"]);
  update({
    events: [
      { ...alert, activeKey: undefined, ended: 2 },
      { ...alert, id: "quiet", activeKey: undefined, ended: 2 },
    ],
  });
  assert.equal(db.prepare("select count(*) n from dismissals").get().n, 0);
});
