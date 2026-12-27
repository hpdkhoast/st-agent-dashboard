// The message box of a session's chat. Enter sends and Shift + Enter makes a new line, as chat apps do; the "send" key of
// the shortcut map sends too, and on a touch screen Enter stays a new line. The text is kept in this browser until it is
// sent (kept.ts).
import { useEffect, useRef, useState, type KeyboardEvent as ReactKey } from "react";
import { checkSession, sendMessage, stopRun, type Run, type RunWith, type Session } from "./data";
import { IconButton } from "./IconButton";
import { RunWithPicker } from "./Runs";
import { ago, tm } from "./fmt";
import { keepText, keptText, useKept } from "./kept";
import { forSession, QUOTE_EVENT, takeQuote } from "./quote";
import { hit } from "./keyMap";
import { otherPopupOpen } from "./keyNav";
import { onSendKey } from "./sendKey";

function StatusLine({ check }: { check?: Run }) {
  const c = check?.check;
  if (!check) return <span className="muted">Status: not checked yet.</span>;
  if (!c) return <span className="muted">Status: asking the PC.</span>;
  const when = `checked ${ago(check.endedAt)}`;
  if (c.open === null) return <span>Status: the PC could not read its process list ({when}).</span>;
  const turn = c.turn ? "a turn is running" : "no turn running";
  const open = c.open
    ? `open in ${c.openIn === "app" ? "the app" : "a terminal"} since ${tm(c.openSince!)}: messages wait`
    : "closed: messages go now";
  return <span>Status: {open}, {turn} ({when}).</span>;
}

const onWay = new Map<string, Promise<unknown>>(); // the last send of each session: it can outlive its box

export function ChatComposer({ s, live, check, onSent }: { s: Session; live?: Run; check?: Run; onSent: () => void }) {
  const draft = `session.${s.id}`;
  const [text, setText, forget] = useKept(draft);
  const [w, setW] = useState<RunWith>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const fail = (e: unknown) => setError(String((e as { code?: string }).code ?? e));
  const can = !!text.trim() && !busy;
  useEffect(() => {
    // "Ask about this" on words of this session or of its runs (SelectAsk.tsx): the quote lands here
    const fill = () => {
      const q = takeQuote(forSession(s.id));
      if (!q) return;
      setText((t) => (t.trim() ? t.trimEnd() + "\n\n" : "") + q.text + "\n\n");
      setTimeout(() => {
        const el = box.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }, 0);
    };
    fill();
    window.addEventListener(QUOTE_EVENT, fill);
    return () => window.removeEventListener(QUOTE_EVENT, fill);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setText reads the text of now by itself
  }, [s.id]);
  // you left while a message was on its way and came back: the box has its words, they go when it is sent
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per box
  useEffect(() => { void onWay.get(draft)?.then(() => { if (!keptText(draft)) setText(""); }, () => undefined); }, []);
  useEffect(() => { // "/" (keyMap.ts), from anywhere on the page
    const key = (e: KeyboardEvent) => { if (hit(e, "chatBox") && !otherPopupOpen(document)) { e.preventDefault(); box.current?.focus(); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  async function send() {
    if (!can) return;
    const said = text.trim();
    setText(""); setError(""); setBusy(true);
    keepText(draft, said); // the box is empty, but the words stay in this browser until they are sent
    try {
      const going = sendMessage(s.machine, s.id, s.cwd, said, w);
      onWay.set(draft, going);
      await going;
      if (keptText(draft) === said) forget(); // else it is what you typed since: a draft of its own
      onSent();
    } catch (e) {
      setText((t) => (t ? `${said}\n\n${t}` : said));
      fail(e);
    }
    setBusy(false);
  }
  const keys = (e: ReactKey<HTMLTextAreaElement>) => {
    onSendKey(() => void send())(e);
    // keyCode 229: Safari ends a composed letter (Vietnamese) before the Enter that took it, and says so only here
    if (e.defaultPrevented || e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing || e.keyCode === 229 || matchMedia("(pointer: coarse)").matches) return;
    e.preventDefault();
    void send();
  };

  return (
    <>
      <form className="chat-box" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <textarea ref={box} rows={1} value={text} aria-label="Message to this session" placeholder="Send a message to this session"
          onKeyDown={keys} onChange={(e) => { setText(e.target.value); setError(""); }} />
        <div className="chat-row">
          <RunWithPicker box={s.machine} value={w} onChange={setW} compact fresh />
          {live && <IconButton kind="stop" label={live.status === "stopping" ? "Stopping" : "Stop this run"} disabled={live.status === "stopping"} onClick={() => stopRun(live.machine, live.id).catch(fail)} />}
          <IconButton kind="send" type="submit" label="Send" title="Enter sends, Shift + Enter makes a new line" disabled={!can} />
        </div>
      </form>
      {error && <p className="bad small" role="alert">{error}</p>}
      <p className="chat-status">
        <StatusLine check={check} />{" "}
        <button className="link" onClick={() => checkSession(s.machine, s.id)} disabled={check?.status === "new"}>{check?.status === "new" ? "Checking" : "Check now"}</button>
      </p>
    </>
  );
}
