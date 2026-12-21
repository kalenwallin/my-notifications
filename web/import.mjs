import { readFileSync } from "node:fs";
import { parse } from "csv-parse/sync";
import { update } from "./store.mjs";
const [json, csv] = process.argv.slice(2);
const changes = JSON.parse(readFileSync(json)).rules.map((r) => {
  const c = r.textCondition,
    mode = { 0: "app", 1: "any", 2: "none", 6: "all", 4: "advanced" }[c.type];
  if (
    !mode ||
    r.appCondition.appUIDs.length !== 1 ||
    r.appCondition.type ||
    r.actions.length !== 1 ||
    r.actions[0].type ||
    r.actions[0].delay_time ||
    r.screenCondition.type ||
    r.timeCondition.start ||
    r.timeCondition.end ||
    r.weekCondition.days.length !== 7 ||
    r.chargeCondition.type ||
    (c.advanced && c.advanced.match !== "ALL")
  )
    throw Error("Unsupported FilterBox rule " + r.id);
  return {
    id: "fb-" + r.id,
    name: r.description || "",
    pkg: r.appCondition.appUIDs[0].packageName,
    enabled: !r.disable,
    mode,
    words: c.strs,
    advanced: c.advanced?.node,
    ongoing: r.actions[0].include_ongoing,
    ignoreCase: c.ignoreCase,
  };
});
const events = parse(readFileSync(csv), { bom: true, from_line: 2, skip_empty_lines: true }).map(
  ([app, title, body, , timestamp, , dismissed, reason, pkg, channel], i) => ({
    id: "fb-" + timestamp + "-" + i,
    time: Number(timestamp),
    app,
    title,
    body,
    pkg,
    channel,
    dismissed,
    reason,
    source: "FilterBox",
  }),
);
update({ changes, events });
console.log(changes.length, "rules", events.length, "events");
