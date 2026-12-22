type NotificationSource = {
  id?: string;
  activeKey?: string;
  ongoing?: boolean;
  pkg: string;
  title?: string | null;
  body?: string | null;
};

export function newRule(id: string, source?: NotificationSource) {
  const words = [source?.title, source?.body].map((value) => value?.trim() ?? "").filter(Boolean);
  return {
    id,
    pkg: source?.pkg ?? "",
    name: "",
    enabled: true,
    mode: "any",
    words: [...new Set(words)],
    // Android refuses to dismiss ongoing notifications, so the rule must snooze them to work.
    ...(source?.ongoing && { ongoing: true }),
    // Saving the rule dismisses this notification. Only drafts carry it, never saved rules.
    ...(source?.activeKey && { source: source.id }),
  };
}

// Existing phrases can contain line breaks. Only split newly typed extra phrases.
export function finishRule({
  text = "",
  source: _source,
  ...rule
}: {
  text?: string;
  source?: string;
  pkg: string;
  words: string[];
  mode: string;
  [key: string]: unknown;
}) {
  return {
    ...rule,
    pkg: rule.pkg.trim(),
    words:
      rule.mode === "advanced"
        ? rule.words
        : [...rule.words, ...text.split("\n")].map((value) => value.trim()).filter(Boolean),
  };
}
