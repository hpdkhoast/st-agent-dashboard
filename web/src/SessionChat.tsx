// The Sessions tab as a chat: the talk (ChatThread.tsx), what waits for you and what runs now at its end,
// the message box under it (ChatComposer.tsx). What is about the session (folder, tokens, files, a plan from it) opens
// from Details.
import { useMemo, useState, type ReactNode } from "react";
import { BoxTag } from "./boxLook";
import { newestFirst, useMovedRuns, useSessionRuns, type Run, type InboxItem, type Session, type Tokens } from "./data";
import { num, usd } from "./Dashboard";
import { KindTag } from "./Inbox";
import { Md } from "./Markdown";
import { LIVE, PlanFromSession, RunList } from "./Runs";
import { BarItem } from "./StatusBar";
import { useTalk } from "./Talk";
import { ChatComposer } from "./ChatComposer";
import { ChatThread } from "./ChatThread";
import { ago, dt, nf } from "./fmt";
import { turnsBefore } from "./chatTurns";

const PAGE = 10; // turns shown at first, and that many more on a press

function TokenTable({ t }: { t: Tokens }) {
  const rows: [string, number][] = [
    ["Input", t.input],
    ["Output", t.output],
    ["Cache write 5m", t.cacheWrite5m],
    ["Cache write 1h", t.cacheWrite1h],
    ["Cache read", t.cacheRead],
  ];
  return (
    <table>
      <tbody>
        {rows.map(([k, v]) => <tr key={k}><td>{k}</td><td className="num">{nf(v)}</td></tr>)}
        <tr className="sum"><td>Total</td><td className="num">{nf(t.total)} · {usd(t.costUsd)} est.</td></tr>
      </tbody>
    </table>
  );
}

export const remoteUrl = (id: string) => `https://claude.ai/code/${id.replace(/^cse_/, "session_")}`;

// asks: the inbox items of this session that wait for you, card: how one is drawn; onOpen: opens another session; onBack: a phone's way back to the list
export function SessionChat({ s, runs: shared, asks, card, onOpen, onBack }: { s: Session; runs: Run[]; asks: InboxItem[]; card: (i: InboxItem) => ReactNode; onOpen: (id: string) => void; onBack?: () => void }) {
  const [sent, setSent] = useState(0);
  const [most, setMost] = useState(PAGE);
  const own = useSessionRuns(s.id), left = useMovedRuns(s.id);
  const runs = [...new Map([...shared, ...own].map((r) => [r.id, r] as const)).values()];
  const mine = newestFirst(runs.filter((r) => r.action === "message" && r.sessionId === s.id), "createdAt");
  const here = newestFirst(runs.filter((r) => r.sessionId === s.id && LIVE.has(r.status) && ["start", "message", "plan"].includes(r.action)), "createdAt").reverse();
  const live = here.find((r) => r.status === "running" || r.status === "stopping");
  const moved = newestFirst(left.filter((r) => r.sessionId && r.sessionId !== s.id), "createdAt")[0];
  const talk = useTalk(s.id, `${s.lastAt} ${mine.map((r) => r.status).join()} ${here.map((r) => r.id + r.status).join()}`);
  const got = talk && typeof talk === "object" ? talk : undefined;
  // your last message when it did not go through, with its Continue, until the talk goes on past it
  const last = mine[0], past = !!last && Date.parse(got?.turns.at(-1)?.at ?? "") > Date.parse(last.createdAt ?? "");
  const stuck = last && !past && (last.status === "failed" || last.status === "lost" || (last.status === "paused" && !last.continuedBy)) ? last : undefined;
  // no log here (another PC, or deleted): what the synced record holds of it
  const turns = useMemo(() => got ? turnsBefore(got.turns, live)
    : typeof talk === "string" && (s.lastPrompt || s.lastReply) ? [{ n: 0, at: "", prompt: s.lastPrompt ?? "", text: s.lastReply ?? "" }] : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- of the live run only its start counts
    [got, talk, live?.id, live?.startedAt, s.lastPrompt, s.lastReply]);
  const files = (name: string, l: string[]) => l.length > 0 && <><dt>{name}</dt><dd><Md text={l.map((p) => `- \`${p}\``).join("\n")} cwd={s.cwd} /></dd></>;
  return (
    <article className="chat" data-quote-session={s.id}>
      <button className="skip" onClick={(e) => e.currentTarget.parentElement?.querySelector<HTMLElement>(".chat-box textarea")?.focus()}>Go to the message box</button>
      <header className="chat-head">
        {onBack && <button className="link" onClick={onBack}>‹ Sessions</button>}
        <h1>{s.title}</h1>
        <p className="muted small">{s.workType} · <BoxTag name={s.machine} /> · {s.cwd} · {num(s.tokens.total)} tok · {usd(s.tokens.costUsd)}</p>
        <BarItem name="session" title="Details" label="Details">{() => <>
          <dl className="chat-facts">
            <dt>Session</dt><dd><code>{s.id}</code></dd>
            <dt>Started</dt><dd>{dt(s.startedAt)}, last {ago(s.lastAt)}</dd>
            <dt>Counts</dt><dd>{s.prompts} prompts · {s.messages} replies · {s.subagents} subagents</dd>
            <dt>Models</dt><dd>{Object.keys(s.models).join(", ")}</dd>
            {got && files("Files written", got.wrote)}
            {got && files("Files read", got.read)}
          </dl>
          <TokenTable t={s.tokens} />
          <PlanFromSession s={s} runs={runs} />
          {mine.length > 0 && <RunList runs={mine} title="Messages to this session" paged />}
          {s.remoteId && (
            <p className="small">
              <a href={remoteUrl(s.remoteId)} target="_blank" rel="noreferrer">Open this session in Remote Control</a>: what you type there shows in the
              open window and counts as you, approvals included. Needs Remote Control on in that window.
            </p>
          )}
          <p className="muted small">
            A message you send here runs in the background and the reply shows in this chat. It waits while the session is in a turn. A session last
            used in the app or a terminal may still be open there, so a message to it waits: use Remote Control instead.
          </p>
        </>}</BarItem>
      </header>
      <ChatThread turns={turns.slice(-most)} here={here} earlier={turns.length > most ? () => setMost(most + PAGE) : undefined} sent={sent} cwd={s.cwd} label={`Chat of ${s.title}`} session={s.id}
        foot={<ChatComposer s={s} live={live} check={runs.find((r) => r.action === "check" && r.sessionId === s.id)} onSent={() => setSent((n) => n + 1)} />}>
        {!got && <p className="muted small">{typeof talk === "string" ? talk : "Reading the chat from the PC"}</p>}
        {stuck && <div><RunList runs={[stuck]} title="Your last message" /></div>}
        {moved && <p className="chat-moved small">Your message went on in a fresh session with a handoff. <button className="link" onClick={() => onOpen(moved.sessionId!)}>Open it</button></p>}
        {asks.map((i) => ( // a question or an approval stops the session, so it is open; a result to review is one line until you open it
          <details key={i.id} tabIndex={-1} className="chat-ask" open={i.kind === "question" || i.kind === "approval"}
            onToggle={(e) => e.currentTarget.open && e.currentTarget.scrollIntoView({ block: "nearest" })}>
            <summary><KindTag item={i} />{i.title}</summary>
            {card(i)}
          </details>
        ))}
      </ChatThread>
    </article>
  );
}

/** Sessions with none picked: the start of a new one, as a chat app opens. */
export function NewChat({ onStart }: { onStart: () => void }) {
  return (
    <div className="chat-new">
      <h1>What should Claude work on?</h1>
      <p className="muted">Pick a session from the list to go on with it, or start a new one.</p>
      <button className="primary" onClick={onStart}>New session</button>
    </div>
  );
}
