import { test } from "node:test";
import assert from "node:assert/strict";
import { newRule, finishRule } from "./ruleDraft.ts";

test("notification content starts as distinct editable phrases", () => {
  const draft = newRule("r", { pkg: "sample", title: " Notice ", body: "Line 1\nLine 2" });
  assert.deepEqual(draft.words, ["Notice", "Line 1\nLine 2"]);
  assert.equal(draft.pkg, "sample");
  assert.equal(draft.mode, "any");
  draft.words.shift();
  const saved = finishRule({ ...draft, text: " More \n\nAnother" });
  assert.deepEqual(saved.words, ["Line 1\nLine 2", "More", "Another"]);
  assert.ok(!("text" in saved));
});
test("only drafts from an active notification remember it, and saved rules never do", () => {
  const event = { id: "e", pkg: "sample", title: "Title" };
  const draft = newRule("r", { ...event, activeKey: "key" });
  assert.equal(draft.source, "e");
  assert.ok(!("source" in finishRule(draft)));
  assert.ok(!("source" in newRule("r", event)));
});
test("rules from ongoing notifications snooze them by default", () => {
  const event = { id: "e", pkg: "sample", title: "Charging" };
  assert.equal(finishRule(newRule("r", { ...event, ongoing: true })).ongoing, true);
  assert.ok(!("ongoing" in newRule("r", event)));
});
test("empty fields and repeated content are omitted", () => {
  assert.deepEqual(newRule("a").words, []);
  assert.deepEqual(newRule("b", { pkg: "sample", title: "Title", body: "Title " }).words, [
    "Title",
  ]);
  assert.deepEqual(newRule("c", { pkg: "sample", title: null, body: "Only body" }).words, [
    "Only body",
  ]);
  assert.deepEqual(newRule("d", { pkg: "sample", title: "  " }).words, []);
});
