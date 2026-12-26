import { newRule, finishRule } from "./ruleDraft";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  NativeModules,
  Image,
  Appearance,
  useColorScheme,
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
const api = NativeModules.Inbox;
// Colors come from the Prism icon: navy field, mint, sky and indigo layers.
const palettes = {
  light: {
    ink: "#122945",
    mint: "#007562",
    sky: "#0b6690",
    indigo: "#3a50e0",
    muted: "#4d6480",
    paper: "#f3f7fc",
    surface: "#ffffff",
    line: "#d0dceb",
    soft: "#dfeaf6",
    primary: "#35dcbb",
    onPrimary: "#071222",
    track: "#009681",
  },
  dark: {
    ink: "#eaf4ff",
    mint: "#5eecc9",
    sky: "#5cc8f0",
    indigo: "#a0adff",
    muted: "#a3b8d0",
    paper: "#071222",
    surface: "#0f2038",
    line: "#28415f",
    soft: "#1a3454",
    primary: "#5eecc9",
    onPrimary: "#071222",
    track: "#00bfa3",
  },
};
const Theme = React.createContext(palettes.light);
type Mode = "system" | "light" | "dark";
const modes: Mode[] = ["system", "light", "dark"];
const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
function Button({ label, onPress, active = false }: any) {
  const { sky, soft, primary, onPrimary } = React.useContext(Theme);
  return (
    <Pressable
      onPress={onPress}
      style={{
        paddingVertical: 11,
        paddingHorizontal: 13,
        borderRadius: 24,
        backgroundColor: active ? primary : soft,
      }}
    >
      <Text style={{ fontWeight: "600", color: active ? onPrimary : sky }}>{label}</Text>
    </Pressable>
  );
}
function AppIcon({ app, pkg }: { app?: string; pkg?: string }) {
  const { soft, indigo } = React.useContext(Theme);
  const [missing, setMissing] = useState(false);
  if (pkg && !missing)
    return (
      <Image
        source={{ uri: api.images + "app-" + pkg }}
        onError={() => setMissing(true)}
        style={{ width: 28, height: 28 }}
        accessible={false}
      />
    );
  return (
    <View
      style={{
        width: 28,
        height: 28,
        borderRadius: 9,
        backgroundColor: soft,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: indigo, fontWeight: "700" }}>
        {(app || pkg || "?")[0].toUpperCase()}
      </Text>
    </View>
  );
}
function Picture({ id, onPress }: { id: string; onPress: () => void }) {
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="View notification image"
      onPress={onPress}
    >
      <Image
        source={{ uri: api.images + id }}
        onError={() => setMissing(true)}
        style={{ width: "100%", height: 160, borderRadius: 12, marginTop: 10 }}
      />
    </Pressable>
  );
}
function Screen() {
  const [mode, setMode] = useState<Mode>(api.theme ?? "system");
  const system = useColorScheme();
  const dark = (mode === "system" ? system : mode) === "dark";
  const palette = dark ? palettes.dark : palettes.light;
  const { ink, muted, mint, sky, indigo, paper, surface, line, track } = palette;
  function chooseTheme() {
    Alert.alert(
      "Appearance",
      undefined,
      modes.map((value) => ({
        text: (mode === value ? "✓ " : "") + value[0].toUpperCase() + value.slice(1),
        onPress: () => {
          api.saveTheme(value);
          Appearance.setColorScheme(value === "system" ? "unspecified" : value);
          setMode(value);
        },
      })),
      { cancelable: true },
    );
  }
  const field = {
    backgroundColor: surface,
    borderRadius: 14,
    padding: 14,
    fontSize: 16,
    color: ink,
    borderWidth: 1,
    borderColor: line,
  };

  const [data, set] = useState<any>({ events: [], rules: [] }),
    [rules, tab] = useState(false),
    [q, search] = useState(""),
    [filtered, filter] = useState(false),
    [activeOnly, setActiveOnly] = useState(false),
    [offset, page] = useState(0),
    [draft, edit] = useState<any>(null),
    [viewing, view] = useState<string | null>(null);
  const revision = useRef(0);
  const load = useCallback(async () => {
    const request = ++revision.current;
    const result = await api.load(q, filtered, activeOnly, offset);
    if (request === revision.current) set(JSON.parse(result));
  }, [q, filtered, activeOnly, offset]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 3000);
    return () => {
      revision.current++;
      clearInterval(timer);
    };
  }, [load]);
  function toggleRule(rule: any, enabled: boolean) {
    // A controlled Switch needs the new value in the same render as its press.
    // Discard any poll that started before this edit.
    revision.current++;
    set((current: typeof data) => ({
      ...current,
      rules: current.rules.map((item: any) => (item.id === rule.id ? { ...item, enabled } : item)),
    }));
    api.save(JSON.stringify({ ...rule, enabled }));
  }
  function save(r: any, source?: string) {
    api.save(JSON.stringify(r));
    if (source) api.dismiss(source, !!r.ongoing, r.id);
    edit(null);
    load();
  }
  function create(source?: Parameters<typeof newRule>[1]) {
    edit(newRule("phone-" + Date.now(), source));
  }
  async function open(r: any) {
    if (!(await api.open(r.id))) Alert.alert("Can't open " + (r.app || r.pkg));
    load();
  }
  function changePhrase(index: number, value?: string) {
    const words = [...draft.words];
    if (value === undefined) words.splice(index, 1);
    else words[index] = value;
    edit({ ...draft, words });
  }
  const list = rules
    ? data.rules.filter((r: any) => JSON.stringify(r).toLowerCase().includes(q.toLowerCase()))
    : data.events;
  return (
    <Theme.Provider value={palette}>
      <SafeAreaView style={{ flex: 1, backgroundColor: paper, paddingHorizontal: 16 }}>
        <StatusBar barStyle={dark ? "light-content" : "dark-content"} />
        <View style={[row, { marginTop: 14 }]}>
          <Image
            source={require("./assets/prism.png")}
            style={{ width: 34, height: 34, borderRadius: 9 }}
            accessible={false}
          />
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={{ fontSize: 26, fontWeight: "800", letterSpacing: -1, color: ink, flex: 1 }}
          >
            MyNotifications
          </Text>
          <Button label="Sync" onPress={() => api.sync()} />
        </View>
        <Text style={{ color: muted, marginVertical: 10 }}>
          <Text style={{ color: data.connected ? mint : muted }}>
            {data.connected ? "● Listening" : "○ Paused"}
          </Text>{" "}
          · {data.status}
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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"Appearance, " + mode}
            onPress={chooseTheme}
            style={{
              marginLeft: "auto",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: palette.soft,
              width: 44,
              height: 44,
              borderRadius: 22,
            }}
          >
            <Text style={{ color: sky, fontSize: 24 }}>
              {mode === "system" ? "◐" : dark ? "☾" : "☀"}
            </Text>
          </Pressable>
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
          {!rules && (
            <Button
              label="Active"
              active={activeOnly}
              onPress={() => {
                setActiveOnly(!activeOnly);
                page(0);
              }}
            />
          )}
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
          key={String(rules) + offset + q + filtered + activeOnly}
          data={list}
          keyExtractor={(r) => r.id}
          ListEmptyComponent={<Text style={{ color: muted }}>No results</Text>}
          renderItem={({ item: r }) => (
            <Pressable
              onPress={() =>
                rules
                  ? edit(r)
                  : Alert.alert(
                      r.title,
                      [r.body, r.pkg, r.channel, r.reason].filter(Boolean).join("\n\n"),
                      [
                        { text: "Create rule", onPress: () => create(r) },
                        { text: "Close" },
                        { text: "Open", onPress: () => open(r) },
                      ],
                    )
              }
              style={{ backgroundColor: surface, borderRadius: 17, padding: 15, marginBottom: 9 }}
            >
              <View style={row}>
                {!rules && <AppIcon key={r.pkg} app={r.app} pkg={r.pkg} />}
                <Text
                  numberOfLines={rules ? undefined : 1}
                  style={{ color: sky, fontWeight: "700", flex: 1 }}
                >
                  {rules ? r.name || r.pkg || "Any app" : r.app || r.pkg}
                </Text>
                {rules ? (
                  <Switch
                    trackColor={{ false: line, true: track }}
                    thumbColor="#ffffff"
                    value={r.enabled}
                    onValueChange={(enabled) => toggleRule(r, enabled)}
                  />
                ) : (
                  <Text style={{ color: muted, fontSize: 11 }}>
                    {r.activeKey && (
                      <Text style={{ color: mint, fontWeight: "700" }}>● Active · </Text>
                    )}
                    {r.matched && (
                      <Text style={{ color: indigo, fontWeight: "700" }}>Matched · </Text>
                    )}
                    {new Date(r.time).toLocaleString([], {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </Text>
                )}
              </View>
              <View style={[row, { alignItems: "flex-start" }]}>
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: "600", color: ink, marginVertical: 4 }}>
                    {rules ? r.pkg : r.title}
                  </Text>
                  <Text numberOfLines={3} style={{ color: muted, lineHeight: 20 }}>
                    {rules ? "Dismiss · " + r.mode + "  " + r.words.join(" · ") : r.body}
                  </Text>
                </View>
                {!rules && r.avatar && (
                  <Image
                    key={r.avatar}
                    source={{ uri: api.images + r.avatar }}
                    style={{ width: 48, height: 48, borderRadius: 12, marginTop: 6 }}
                    accessible={false}
                  />
                )}
              </View>
              {!rules && r.image && (
                <Picture key={r.image} id={r.image} onPress={() => view(r.image)} />
              )}
            </Pressable>
          )}
        />
        {!rules && (offset > 0 || list.length === 60) && (
          <View style={[row, { justifyContent: "space-between", paddingVertical: 5 }]}>
            {offset > 0 && <Button label="Newer" onPress={() => page(offset - 60)} />}
            {list.length === 60 && <Button label="Older" onPress={() => page(offset + 60)} />}
          </View>
        )}
        <Modal
          visible={!!viewing}
          transparent
          animationType="fade"
          onRequestClose={() => view(null)}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close image"
            onPress={() => view(null)}
            style={{ flex: 1, backgroundColor: "#071222f2", padding: 12 }}
          >
            {viewing && (
              <Image
                source={{ uri: api.images + viewing }}
                resizeMode="contain"
                style={{ flex: 1 }}
              />
            )}
          </Pressable>
        </Modal>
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
                    {draft.mode !== "app" &&
                      draft.words.map((word: string, i: number) => (
                        <View key={i} style={row}>
                          <TextInput
                            accessibilityLabel={"Phrase " + (i + 1)}
                            style={[field, { flex: 1, maxHeight: 140 }]}
                            multiline
                            value={word}
                            onChangeText={(v) => changePhrase(i, v)}
                          />
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={"Remove phrase " + (i + 1)}
                            onPress={() => changePhrase(i)}
                            style={{
                              width: 44,
                              height: 44,
                              backgroundColor: palette.soft,
                              borderRadius: 22,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Text style={{ fontSize: 24, color: sky }}>×</Text>
                          </Pressable>
                        </View>
                      ))}
                    {draft.mode !== "app" && (
                      <TextInput
                        multiline
                        style={field}
                        placeholder={
                          draft.words.length
                            ? "Add text… (one phrase per line)"
                            : "One phrase per line"
                        }
                        placeholderTextColor={muted}
                        value={draft.text || ""}
                        onChangeText={(text) => edit({ ...draft, text })}
                      />
                    )}
                  </>
                )}
                <View style={row}>
                  <Switch
                    trackColor={{ false: line, true: track }}
                    thumbColor="#ffffff"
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
                      const r = finishRule(draft);
                      if (
                        r.mode === "app" || r.mode === "advanced"
                          ? !r.pkg
                          : !r.words.length || (!r.pkg && r.mode === "none")
                      )
                        return Alert.alert("Specify the app or required phrases");
                      save(r, draft.source);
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
    </Theme.Provider>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Screen />
    </SafeAreaProvider>
  );
}
