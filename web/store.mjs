import { DatabaseSync } from "node:sqlite";
import { homedir } from "node:os";
export const dir = homedir() + "/.my-notifications";
export const db = new DatabaseSync(dir + "/data.sqlite");
db.exec(
  "CREATE TABLE IF NOT EXISTS rules(id TEXT PRIMARY KEY,data TEXT);CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,time INTEGER,data TEXT); CREATE INDEX IF NOT EXISTS recent ON events(time DESC)",
);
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
export function update({ changes = [], events = [] }) {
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
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
