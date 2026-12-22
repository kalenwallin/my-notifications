import prism from "../prism.svg?inline";
import { newRule, finishRule } from "../../../mobile/ruleDraft";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, useRef } from "react";
import {
  Check,
  ChevronDown,
  Monitor,
  Moon,
  Sun,
  Plus,
  Search,
  History,
  ListFilter,
  Smartphone,
  X,
} from "lucide-react";
export const Route = createFileRoute("/")({ component: Dashboard });
function AppIcon({ app, pkg }: { app?: string; pkg?: string }) {
  const [missing, setMissing] = useState(false);
  return (
    <div className={missing || !pkg ? "badge" : "badge icon"} aria-hidden="true">
      {missing || !pkg ? (
        (app || pkg || "?")[0].toUpperCase()
      ) : (
        <img src={"/images/app-" + pkg} alt="" onError={() => setMissing(true)} />
      )}
    </div>
  );
}
function Picture({ id, className }: { id?: string; className: string }) {
  const [missing, setMissing] = useState(false);
  if (!id || missing) return null;
  return (
    <img
      className={className}
      src={"/images/" + id}
      alt={className === "picture" ? "Notification image" : ""}
      onError={() => setMissing(true)}
    />
  );
}
const themes = [
  { value: "system", label: "System", Icon: Monitor },
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
];
function ThemePicker() {
  const [theme, setTheme] = useState("system"),
    [open, setOpen] = useState(false),
    [active, setActive] = useState(0);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme || "system");
  }, []);
  const selected = Math.max(
    0,
    themes.findIndex((t) => t.value === theme),
  );
  const { Icon, label } = themes[selected];
  function show() {
    setActive(selected);
    setOpen(true);
  }
  function choose(index: number) {
    const { value } = themes[index];
    setTheme(value);
    setOpen(false);
    document.documentElement.dataset.theme = value;
    try {
      localStorage.setItem("appearance", value);
    } catch {
      /* Storage may be disabled. */
    }
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const last = themes.length - 1;
    const typed = themes.findIndex((t) => t.label[0].toLowerCase() === e.key.toLowerCase());
    if (!open) {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      show();
    } else if (e.key === "ArrowDown") setActive(Math.min(active + 1, last));
    else if (e.key === "ArrowUp") setActive(Math.max(active - 1, 0));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (e.key === "Enter" || e.key === " ") choose(active);
    else if (e.key === "Escape") setOpen(false);
    else if (typed >= 0) setActive(typed);
    else return;
    e.preventDefault();
  }
  return (
    // Focus stays on the trigger, so a press inside must not blur it.
    <div className="appearance" onMouseDown={(e) => e.preventDefault()}>
      <button
        ref={trigger}
        type="button"
        role="combobox"
        aria-label="Appearance"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls="appearance-list"
        aria-activedescendant={open ? "appearance-" + themes[active].value : undefined}
        onClick={() => {
          trigger.current?.focus();
          if (open) setOpen(false);
          else show();
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      >
        <Icon size={18} aria-hidden="true" />
        {label}
        <ChevronDown className="chevron" size={16} aria-hidden="true" />
      </button>
      <ul id="appearance-list" role="listbox" aria-label="Appearance" hidden={!open}>
        {themes.map(({ value, label, Icon }, i) => (
          <li
            key={value}
            id={"appearance-" + value}
            role="option"
            aria-selected={i === selected}
            className={i === active ? "highlighted" : ""}
            onMouseMove={() => setActive(i)}
            onClick={() => choose(i)}
          >
            <Icon size={18} aria-hidden="true" />
            {label}
            {i === selected && <Check className="check" size={16} aria-hidden="true" />}
          </li>
        ))}
      </ul>
    </div>
  );
}
function Dashboard() {
  const [data, set] = useState<any>({ rules: [], events: [] }),
    [rules, tab] = useState(false),
    [q, search] = useState(""),
    [offset, page] = useState(0),
    [filtered, filter] = useState(false),
    [activeOnly, setActiveOnly] = useState(false),
    [draft, edit] = useState<any>(),
    [error, fail] = useState(false);
  const seq = useRef(0);
  async function load(changes: any[] = [], dismiss?: { id: string; snooze: boolean }) {
    const id = ++seq.current;
    try {
      const res = await fetch("/api", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q, offset, filtered, activeOnly, changes, dismiss }),
      });
      if (!res.ok) throw Error();
      const result = await res.json();
      if (seq.current === id) {
        set(result);
        fail(false);
      }
      if (changes.length) edit(null);
    } catch {
      fail(true);
    }
  }
  useEffect(() => {
    load();
    const timer = setInterval(() => load(), 5000);
    return () => clearInterval(timer);
  }, [q, offset, filtered, activeOnly]);
  function create(source?: Parameters<typeof newRule>[1]) {
    edit(newRule(crypto.randomUUID(), source));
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
    <main>
      <header>
        <b>
          <img src={prism} width={34} height={34} alt="" style={{ borderRadius: 9 }} />{" "}
          MyNotifications
        </b>
        <small>
          <Smartphone size={16} />
          {data.lastSync
            ? "Phone synced " + new Date(data.lastSync).toLocaleTimeString()
            : "Waiting for phone"}
        </small>
      </header>
      <nav>
        {["History", "Rules"].map((label, i) => (
          <button
            key={label}
            className={rules === !!i ? "on" : ""}
            onClick={() => {
              tab(!!i);
              page(0);
              search("");
            }}
          >
            {i ? <ListFilter /> : <History />}
            {label}
          </button>
        ))}
        <ThemePicker />
      </nav>
      <section>
        <div>
          <h1>{rules ? "Filter rules" : "Notification history"}</h1>
          <span>
            {rules
              ? data.rules.filter((r: any) => r.enabled).length + " active of " + data.rules.length
              : data.total?.toLocaleString() + " notifications"}
          </span>
        </div>
        <button className="on" onClick={() => create()}>
          <Plus /> New rule
        </button>
      </section>
      <section>
        <label>
          <Search />
          <input
            value={q}
            placeholder={rules ? "Search rules and packages" : "Search apps, titles and messages"}
            onChange={(e) => {
              search(e.target.value);
              page(0);
            }}
          />
        </label>
        {!rules && (
          <button
            className={activeOnly ? "on" : ""}
            onClick={() => {
              setActiveOnly(!activeOnly);
              page(0);
            }}
          >
            Active
          </button>
        )}
        {!rules && (
          <button
            className={filtered ? "on" : ""}
            onClick={() => {
              filter(!filtered);
              page(0);
            }}
          >
            Matched
          </button>
        )}
      </section>
      {error && <p role="alert">Couldn’t reach the local database. Please retry.</p>}
      <article>
        {list.map((r: any) =>
          rules ? (
            <div className="item" key={r.id}>
              <button className="plain" onClick={() => edit(r)}>
                <strong>{r.name || r.pkg || "Any app"}</strong>
                <span>
                  {r.pkg} · Dismiss · {r.mode}
                </span>
                {r.words.join(" · ")}
              </button>
              <button onClick={() => load([{ ...r, enabled: !r.enabled }])}>
                {r.enabled ? "Enabled" : "Paused"}
              </button>
            </div>
          ) : (
            <div className="item" key={r.id}>
              <AppIcon key={r.pkg} app={r.app} pkg={r.pkg} />
              <details>
                <summary>
                  <strong>{r.app || r.pkg}</strong>{" "}
                  {r.activeKey && <strong className="active"> · Active</strong>}{" "}
                  {r.matched && <strong className="matched"> · Matched</strong>}
                  <span>{new Date(r.time).toLocaleString()}</span>
                  <b>{r.title}</b>
                  <p>{r.body}</p>
                  <Picture key={r.image} id={r.image} className="picture" />
                </summary>
                <span>
                  {r.pkg} · {r.channel} {r.reason}
                </span>
                <button onClick={() => create(r)}>Create rule from notification</button>
              </details>
              <Picture key={r.avatar} id={r.avatar} className="avatar" />
            </div>
          ),
        )}
        {!list.length && <p className="item">No results</p>}
      </article>
      {!rules && (
        <section>
          <button disabled={!offset} onClick={() => page(offset - 100)}>
            Newer
          </button>
          <button disabled={list.length < 100} onClick={() => page(offset + 100)}>
            Older
          </button>
        </section>
      )}
      {draft && (
        <dialog
          ref={(d) => {
            if (d && !d.open) d.showModal();
          }}
          onCancel={() => edit(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const r = finishRule(draft);
              if (
                ["app", "advanced"].includes(r.mode)
                  ? !r.pkg
                  : !r.words.length || (!r.pkg && r.mode === "none")
              )
                return alert("Specify the app or required phrases");
              load([r], draft.source && { id: draft.source, snooze: !!r.ongoing });
            }}
          >
            <section>
              <h2>Dismiss notification</h2>
              <button type="button" onClick={() => edit(null)}>
                <X />
              </button>
            </section>
            Rule name
            <input value={draft.name} onChange={(e) => edit({ ...draft, name: e.target.value })} />
            Android package
            <input
              placeholder="Any app"
              value={draft.pkg}
              onChange={(e) => edit({ ...draft, pkg: e.target.value })}
            />
            {draft.mode === "advanced" ? (
              <pre>{JSON.stringify(draft.advanced, null, 2)}</pre>
            ) : (
              <>
                Match
                <select
                  value={draft.mode}
                  onChange={(e) => edit({ ...draft, mode: e.target.value })}
                >
                  <option value="any">Any phrase</option>
                  <option value="all">All phrases</option>
                  <option value="none">None of these phrases</option>
                  <option value="app">Entire app</option>
                </select>
                {draft.mode !== "app" &&
                  draft.words.map((word: string, i: number) => (
                    <div className="phrase" key={i}>
                      <textarea
                        aria-label={"Phrase " + (i + 1)}
                        rows={Math.min(5, Math.ceil(word.length / 34) || 1)}
                        value={word}
                        onChange={(e) => changePhrase(i, e.target.value)}
                      />
                      <button
                        type="button"
                        aria-label={"Remove phrase " + (i + 1)}
                        onClick={() => changePhrase(i)}
                      >
                        <X size={18} />
                      </button>
                    </div>
                  ))}
                {draft.mode !== "app" && (
                  <textarea
                    rows={draft.words.length ? 2 : 5}
                    placeholder={
                      draft.words.length ? "Add text… (one phrase per line)" : "One phrase per line"
                    }
                    value={draft.text ?? ""}
                    onChange={(e) => edit({ ...draft, text: e.target.value })}
                  />
                )}
              </>
            )}
            <label>
              <input
                type="checkbox"
                checked={!!draft.ongoing}
                onChange={(e) => edit({ ...draft, ongoing: e.target.checked })}
              />{" "}
              Snooze ongoing for 24 hours
            </label>
            <section>
              <button
                type="button"
                onClick={() => confirm("Delete rule?") && load([{ id: draft.id, deleted: true }])}
              >
                Delete
              </button>
              <button className="on">Save rule</button>
            </section>
            {error && "Save failed"}
          </form>
        </dialog>
      )}
    </main>
  );
}
