import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
export const dir = homedir() + "/.my-notifications";
const images = dir + "/images/";
mkdirSync(images, { recursive: true, mode: 0o700 });
// App icons use their package name. Notification images use a hash of their content.
export const imagePath = (id) =>
  /^(app-[A-Za-z0-9_.]+|[0-9a-f]{64})$/.test(id) ? images + id : undefined;
export const db = new DatabaseSync(dir + "/data.sqlite");
db.exec(
  "CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,time INTEGER,data TEXT); CREATE INDEX IF NOT EXISTS recent ON events(time DESC)",
);
db.exec(
  "CREATE INDEX IF NOT EXISTS active ON events(time) WHERE json_extract(data,'$.activeKey') IS NOT NULL",
);
// Notifications dismissed on the Mac. sent means the phone confirmed it handled the request.
db.exec("CREATE TABLE IF NOT EXISTS dismissals(id TEXT PRIMARY KEY,sent INTEGER DEFAULT 0)");
// snooze means a rule may snooze the notification if it is ongoing.
if (!db.prepare("SELECT 1 FROM pragma_table_info('dismissals') WHERE name='snooze'").get())
  db.exec("ALTER TABLE dismissals ADD COLUMN snooze INTEGER DEFAULT 0");
// rule is the new rule that caused the dismissal, so the phone can mark the notification as matched.
if (!db.prepare("SELECT 1 FROM pragma_table_info('dismissals') WHERE name='rule'").get())
  db.exec("ALTER TABLE dismissals ADD COLUMN rule TEXT");
db.exec(`CREATE TEMP VIEW history AS
 SELECT * FROM events WHERE id NOT IN (
   SELECT id FROM (
     SELECT id,time,json_extract(data,'$.tracked') AS tracked,
            lead(time) OVER (ORDER BY time,json_extract(data,'$.tracked'),id) AS nextTime
     FROM events WHERE id NOT LIKE 'fb-%'
       AND json_extract(data,'$.pkg')='com.android.systemui'
       AND json_extract(data,'$.channel')='CHR'
       AND json_extract(data,'$.matched') IS NULL
   ) WHERE tracked IS NULL AND nextTime-time <= 120000
 )
 -- System UI posts this for the media player. Android never shows it as a notification.
 AND NOT (json_extract(data,'$.pkg') IS 'com.android.systemui'
   AND json_extract(data,'$.channel') IS 'MediaOngoingActivity')
 AND id NOT IN (
   -- Gmail's group header copies its only email. Keep the email, which is the one that alerts.
   SELECT id FROM (
     SELECT id,time,alert,rank,
            max(rank) OVER (PARTITION BY title,body,channel ORDER BY time
              RANGE BETWEEN 1000 PRECEDING AND 1000 FOLLOWING) AS best,
            -- The header can copy an older email again once the others are gone.
            max(CASE WHEN alert THEN ended END) OVER (PARTITION BY title,body,channel ORDER BY time) AS shownUntil
     FROM (
       SELECT id,time,
              json_extract(data,'$.title') AS title,
              json_extract(data,'$.body') AS body,
              json_extract(data,'$.channel') AS channel,
              json_extract(data,'$.alert') IS NOT NULL AS alert,
              CASE WHEN json_extract(data,'$.activeKey') IS NULL
                THEN coalesce(json_extract(data,'$.ended'),time) ELSE 9e15 END AS ended,
              (json_extract(data,'$.alert') IS NOT NULL)||(json_extract(data,'$.activeKey') IS NOT NULL)
                ||(json_extract(data,'$.matched') IS NOT NULL)||id AS rank
       FROM events WHERE json_extract(data,'$.pkg')='com.google.android.gm'
     )
   ) WHERE NOT alert AND (rank<best OR time<=shownUntil)
 )`);
export const rules = () =>
  db
    .prepare("SELECT data FROM rules ORDER BY rowid DESC")
    .all()
    .map((x) => JSON.parse(x.data));
const save = db.prepare(
  "INSERT INTO rules VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
);
const remove = db.prepare("DELETE FROM rules WHERE id=?");
const add = db.prepare(
  "INSERT INTO events VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET time=excluded.time,data=excluded.data WHERE events.data<>excluded.data",
);
const activeIds = "SELECT id FROM events WHERE json_extract(data,'$.activeKey') IS NOT NULL";
const listAlerts = db.prepare(
  `SELECT data FROM events WHERE json_extract(data,'$.activeKey') IS NOT NULL
   AND json_extract(data,'$.alert') AND json_extract(data,'$.matched') IS NULL
   AND id NOT IN (SELECT id FROM dismissals) ORDER BY time`,
);
// Everything the Mac should currently show: unfiltered, still on the phone and not dismissed here.
export const alerts = () => listAlerts.all().map((x) => JSON.parse(x.data));
const addDismissal = db.prepare(
  `INSERT OR IGNORE INTO dismissals(id,snooze,rule) SELECT id,?,? FROM (${activeIds}) WHERE id=?`,
);
export const dismiss = (id, snooze = false, rule = null) =>
  addDismissal.run(+snooze, rule, id).changes > 0;
const listDismissals = db.prepare("SELECT id FROM dismissals WHERE sent=0");
export const pendingDismissals = () => listDismissals.all().map((x) => x.id);
const markSent = db.prepare("UPDATE dismissals SET sent=1 WHERE id=?");
const listSnoozes = db.prepare("SELECT id FROM dismissals WHERE sent=0 AND snooze=1");
export const pendingSnoozes = () => listSnoozes.all().map((x) => x.id);
const listRules = db.prepare("SELECT id,rule FROM dismissals WHERE sent=0 AND rule IS NOT NULL");
export const pendingRules = () => Object.fromEntries(listRules.all().map((x) => [x.id, x.rule]));
export const confirmDismissals = (ids) => ids.forEach((id) => markSent.run(id));
// Keep each dismissal until the phone reports the removal, so the alert cannot reappear meanwhile.
const pruneDismissals = db.prepare(`DELETE FROM dismissals WHERE id NOT IN (${activeIds})`);
export function update({ changes = [], events = [], images = [] }) {
  // Save files first so the dashboard never lists an event before its images.
  for (const { id, data } of images) {
    const path = imagePath(id);
    if (!path) throw Error("Invalid image ID");
    writeFileSync(path + ".tmp", Buffer.from(data, "base64"), { mode: 0o600 });
    renameSync(path + ".tmp", path);
  }
  db.exec("BEGIN");
  try {
    for (const r of changes) {
      if (!r.id) throw Error("Missing ID");
      if (r.deleted) remove.run(r.id);
      else {
        if (!r.pkg && !r.words?.some((w) => w.trim())) throw Error("Specify a package or text");
        save.run(r.id, JSON.stringify(r));
      }
    }
    for (const e of events) add.run(e.id, e.time, JSON.stringify(e));
    if (events.length) pruneDismissals.run();
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
