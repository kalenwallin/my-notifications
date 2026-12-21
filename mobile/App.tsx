import React, { useEffect, useState } from "react";
import {
  NativeModules,
  View,
  Text,
  Pressable,
  TextInput,
  FlatList,
  Switch,
  Modal,
  ScrollView,
  StatusBar,
  Alert,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
const api = NativeModules.Inbox,
  ink = "#17283b",
  teal = "#007665",
  muted = "#536879",
  paper = "#f4f7f6";
const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const field = {
  backgroundColor: "white",
  borderRadius: 14,
  padding: 14,
  fontSize: 16,
  color: ink,
  borderWidth: 1,
  borderColor: "#d7e1df",
};
function Button({ label, onPress, active = false }: any) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        paddingVertical: 11,
        paddingHorizontal: 13,
        borderRadius: 24,
        backgroundColor: active ? teal : "#e1ece9",
      }}
    >
      <Text style={{ fontWeight: "600", color: active ? "white" : teal }}>{label}</Text>
    </Pressable>
  );
}
function Screen() {
  const [data, set] = useState<any>({ events: [], rules: [] }),
    [rules, tab] = useState(false),
    [q, search] = useState(""),
    [filtered, filter] = useState(false),
    [offset, page] = useState(0),
    [draft, edit] = useState<any>(null);
  useEffect(() => {
    let live = true;
    const load = () =>
      api.load(q, filtered, offset).then((s: string) => live && set(JSON.parse(s)));
    load();
    const timer = setInterval(load, 3000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [q, filtered, offset]);
  function save(r: any) {
    api.save(JSON.stringify(r));
    edit(null);
    api.load(q, filtered, offset).then((s: string) => set(JSON.parse(s)));
  }
  function create(pkg = "") {
    edit({ pkg, id: "phone-" + Date.now(), name: "", words: [], mode: "any", enabled: true });
  }
  const list = rules
    ? data.rules.filter((r: any) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase()))
    : data.events;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: paper, paddingHorizontal: 16 }}>
      <StatusBar barStyle="dark-content" />
      <View style={[row, { marginTop: 14 }]}>
        <Text style={{ fontSize: 26, fontWeight: "800", letterSpacing: -1, color: ink, flex: 1 }}>
          MyNotifications
        </Text>
        <Button label="Sync" onPress={() => api.sync()} />
      </View>
      <Text style={{ color: muted, marginVertical: 10 }}>
        {data.connected ? "● Listening" : "○ Paused"} · {data.status}
      </Text>
      {data.connected === false && (
        <Button label="Enable notification access" onPress={() => api.access()} />
      )}
      <View style={[row, { marginVertical: 12 }]}>
        {["History", "Rules"].map((s, i) => (
          <Button
            key={s}
            active={rules === !!i}
            label={s + " " + (i ? data.rules.length : (data.total ?? 0))}
            onPress={() => {
              tab(!!i);
              page(0);
              search("");
            }}
          />
        ))}
      </View>
      <View style={[row, { marginBottom: 12 }]}>
        <TextInput
          style={[field, { flex: 1 }]}
          placeholder="Search"
          placeholderTextColor={muted}
          value={q}
          onChangeText={(s) => {
            search(s);
            page(0);
          }}
        />
        {rules ? (
          <Button active label="+ Rule" onPress={() => create()} />
        ) : (
          <Button
            label="Matched"
            active={filtered}
            onPress={() => {
              filter(!filtered);
              page(0);
            }}
          />
        )}
      </View>
      <FlatList
        key={String(rules) + offset + q + filtered}
        data={list}
        keyExtractor={(r) => r.id}
        ListEmptyComponent={<Text style={{ color: muted }}>No results</Text>}
        renderItem={({ item: r }) => (
          <Pressable
            onPress={() =>
              rules
                ? edit({ ...r, text: r.words.join("\n") })
                : Alert.alert(
                    r.title,
                    [r.body, r.pkg, r.channel, r.reason].filter(Boolean).join("\n\n"),
                    [{ text: "Close" }, { text: "Create rule", onPress: () => create(r.pkg) }],
                  )
            }
            style={{ backgroundColor: "white", borderRadius: 17, padding: 15, marginBottom: 9 }}
          >
            <View style={row}>
              <Text style={{ color: teal, fontWeight: "700", flex: 1 }}>
                {rules ? r.name || r.pkg || "Any app" : r.app || r.pkg}
              </Text>
              {rules ? (
                <Switch value={r.enabled} onValueChange={(enabled) => save({ ...r, enabled })} />
              ) : (
                <Text style={{ color: muted, fontSize: 11 }}>
                  {r.matched ? "Matched · " : ""}
                  {new Date(r.time).toLocaleString()}
                </Text>
              )}
            </View>
            <Text style={{ fontWeight: "600", color: ink, marginVertical: 4 }}>
              {rules ? r.pkg : r.title}
            </Text>
            <Text numberOfLines={3} style={{ color: muted, lineHeight: 20 }}>
              {rules ? "Dismiss · " + r.mode + "  " + r.words.join(" · ") : r.body}
            </Text>
          </Pressable>
        )}
      />
      {!rules && (offset > 0 || list.length === 60) && (
        <View style={[row, { justifyContent: "space-between", paddingVertical: 5 }]}>
          {offset > 0 && <Button label="Newer" onPress={() => page(offset - 60)} />}
          {list.length === 60 && <Button label="Older" onPress={() => page(offset + 60)} />}
        </View>
      )}
      <Modal visible={!!draft} onRequestClose={() => edit(null)}>
        {draft && (
          <SafeAreaView style={{ flex: 1, backgroundColor: paper }}>
            <ScrollView
              contentContainerStyle={{ gap: 16, padding: 20 }}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={{ fontSize: 26, fontWeight: "700", color: ink }}>
                Dismiss notification
              </Text>
              {["name", "pkg"].map((k) => (
                <TextInput
                  key={k}
                  autoCapitalize="none"
                  style={field}
                  placeholderTextColor={muted}
                  placeholder={k === "name" ? "Rule name" : "Package name (blank for all apps)"}
                  value={draft[k]}
                  onChangeText={(v) => edit({ ...draft, [k]: v })}
                />
              ))}
              {draft.mode === "advanced" ? (
                <Text style={{ color: ink }}>{JSON.stringify(draft.advanced, null, 2)}</Text>
              ) : (
                <>
                  <Text style={{ color: muted }}>Match text</Text>
                  <View style={[row, { flexWrap: "wrap" }]}>
                    {["any", "all", "none", "app"].map((mode) => (
                      <Button
                        key={mode}
                        label={mode === "app" ? "Entire app" : mode}
                        active={mode === draft.mode}
                        onPress={() => edit({ ...draft, mode })}
                      />
                    ))}
                  </View>
                  {draft.mode !== "app" && (
                    <TextInput
                      multiline
                      style={field}
                      placeholder="One phrase per line"
                      placeholderTextColor={muted}
                      value={draft.text || ""}
                      onChangeText={(text) => edit({ ...draft, text })}
                    />
                  )}
                </>
              )}
              <View style={row}>
                <Switch
                  value={!!draft.ongoing}
                  onValueChange={(ongoing) => edit({ ...draft, ongoing })}
                />
                <Text style={{ color: ink }}>Snooze ongoing for 24 hours</Text>
              </View>
              <View style={row}>
                <Button label="Cancel" onPress={() => edit(null)} />
                <Button
                  label="Save"
                  active
                  onPress={() => {
                    const { text = "", ...r } = draft;
                    r.pkg = r.pkg.trim();
                    r.words = text
                      .split("\n")
                      .map((x: string) => x.trim())
                      .filter(Boolean);
                    if (
                      r.mode === "app" || r.mode === "advanced"
                        ? !r.pkg
                        : !r.words.length || (!r.pkg && r.mode === "none")
                    )
                      return Alert.alert("Specify the app or required phrases");
                    save(r);
                  }}
                />
                <Button
                  label="Delete"
                  onPress={() =>
                    Alert.alert("Delete rule?", undefined, [
                      { text: "Cancel" },
                      { text: "Delete", onPress: () => save({ id: draft.id, deleted: true }) },
                    ])
                  }
                />
              </View>
            </ScrollView>
          </SafeAreaView>
        )}
      </Modal>
    </SafeAreaView>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Screen />
    </SafeAreaProvider>
  );
}
