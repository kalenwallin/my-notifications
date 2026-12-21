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
