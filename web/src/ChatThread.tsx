// The talk of a session: your message is a bubble on the right, the reply plain text, its work one line to open. The
// scroll stays at the newest line until you scroll up (Talk.tsx, useStay).
import { Fragment, memo, useEffect, type ReactNode } from "react";
import { CopyButton } from "./ApprovalCall";
import { ownWords, workedFor } from "./chatTurns";
import { Clamp } from "./Clamp";
import type { Run } from "./data";
import { useLive } from "./FileView";
import { hit } from "./keyMap";
import { otherPopupOpen, turnTo } from "./keyNav";
import { Md } from "./Markdown";
import { dt } from "./fmt";
import type { ThreadTurn, TurnStep } from "./personal";
import { useStay } from "./Talk";
import { ChangedFiles, ToolRow } from "./ToolRow";

// You and Reply are drawn again only when their own turn changes: the page updates often, a talk can be long
const You = memo(function You({ prompt, note, cwd }: { prompt: string; note?: string; cwd: string }) {
  const { own, added } = ownWords(prompt);
  return (
    <div className="msg-you">
      <div className="msg-bubble">
        <Clamp lines={8}><Md lines text={own} cwd={cwd} /></Clamp>
        {added && <details className="msg-work"><summary>Context the bridge added</summary><pre>{added}</pre></details>}
      </div>
      <div className="msg-bar">{note && <span className="msg-note">{note}</span>}<CopyButton text={own} what="your message" /></div>
    </div>
  );
});

// the calls in the order they came, and what was said between them
function Steps({ steps, session, cwd }: { steps: TurnStep[]; session: string; cwd: string }) {
  return <>{steps.map((x, i) => (x.tool ? <ToolRow key={x.id ?? i} x={x} session={session} cwd={cwd} last={steps.at(-1)?.id ?? steps.length} /> : <Md key={i} text={x.what} cwd={cwd} />))}</>;
}

// the reply being written: its calls in the order they come, open while they run; the finished turn folds them
function Live({ run, since, session, cwd }: { run: string; since?: string; session: string; cwd: string }) {
  const got = useLive(run);
  if (typeof got === "string") return <p className="muted small">{got}</p>;
  if (!got?.started) return <p className="msg-live">Starting</p>;
  const took = since && workedFor({ from: since, at: new Date().toISOString() });
  return (
    <>
      <p className="msg-live">Working{took && ` for ${took}`}{got.tools > 0 && ` · ${got.tools} tool ${got.tools === 1 ? "call" : "calls"}`}</p>
      {!!got.more && <p className="muted small">{got.more} earlier steps show when it is done.</p>}
      {got.steps ? <Steps steps={got.steps} session={session} cwd={cwd} />
        : <Md text={got.text} cwd={cwd} /> /* a bridge with older code */}
    </>
  );
}

const Reply = memo(function Reply({ turn, session, cwd }: { turn: ThreadTurn; session: string; cwd: string }) {
  const steps = turn.steps ?? [], took = workedFor(turn), calls = steps.filter((x) => x.tool).length, failed = steps.filter((x) => x.bad).length;
  return (
    <div className="msg-reply" tabIndex={-1} data-turn={turn.n}>
      {steps.length > 0 && (
        <details className="msg-work">
          <summary>{took ? `Worked for ${took}` : "Worked"} · {calls} tool {calls === 1 ? "call" : "calls"}{failed > 0 && ` · ${failed} failed`}</summary>
          <div className="msg-steps"><Steps steps={steps} session={session} cwd={cwd} /></div>
        </details>
      )}
      {turn.text ? <Md text={turn.text} cwd={cwd} /> : <p className="muted small">No reply in words.</p>}
      <ChangedFiles steps={steps} session={session} cwd={cwd} />
      <div className="msg-bar">{turn.text && <CopyButton text={turn.text} what="the reply" />}{turn.at && <span className="msg-note">{dt(turn.at)}</span>}</div>
    </div>
  );
});

// here: the runs going now or waiting, after the turns; earlier: shows more turns above, when there are some; children:
// what comes after the last message (what waits for you); foot: the message box, always in view
export function ChatThread({ turns, here, earlier, sent, cwd, label, session, children, foot }: {
  turns: ThreadTurn[]; here: Run[]; earlier?: () => void; sent: number; cwd: string; label: string; session: string; children: ReactNode; foot: ReactNode;
}) {
  const { box, inner, away, toEnd, hold, on } = useStay(sent);
  // K and J (keyMap.ts): the turn before and the next one, what waits for you last. The focus goes to the reply, so Tab
  // goes on to its work and Enter opens it. K on the first turn shown loads the ones before it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const by = hit(e, "turnUp") ? -1 : hit(e, "turnDown") ? 1 : 0, view = box.current?.getBoundingClientRect();
      if (!by || !view || otherPopupOpen(document)) return;
      e.preventDefault();
      const turns = [...box.current!.querySelectorAll<HTMLElement>(".msg-reply, .chat-ask")];
      const heads = turns.map((t) => (t.previousElementSibling?.matches(".msg-you") ? t.previousElementSibling : t)); // your message, above its reply
      const at = turns.findIndex((t) => { const r = t.getBoundingClientRect(); return t.contains(document.activeElement) && r.bottom > view.top && r.top < view.bottom; });
      const to = turnTo(heads.map((h) => h.getBoundingClientRect().top - view.top), at, !away, by);
      if (to < 0) { if (earlier) { hold(); earlier(); } return; }
      if (to === at) return; // J on the last one: you may be reading it
      turns[to].focus({ preventScroll: true });
      heads[to].scrollIntoView({ block: "start" });
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  return (
    <>
      {/* a Tab stop, so the arrow and Page keys scroll it */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <div className="chat-talk" ref={box} tabIndex={0} role="region" aria-label={label} data-session-chat={session} {...on}>
        <div className="thread-in" ref={inner}>
          {earlier && <button className="thread-more" onClick={() => { hold(); earlier(); }}>Show earlier messages</button>}
          {turns.map((t) => ( // the key is the turn's own number: what is open stays open when earlier turns load above
            <Fragment key={t.n}>
              {t.prompt && <You prompt={t.prompt} cwd={cwd} />}
              <Reply turn={t} session={session} cwd={cwd} />
            </Fragment>
          ))}
          {here.map((r) => (
            <Fragment key={r.id}>
              <You prompt={r.ownerText ?? r.prompt ?? ""} note={r.status === "running" ? "" : r.status === "waiting" ? "waits for its turn" : r.status} cwd={cwd} />
              {(r.status === "running" || r.status === "stopping") && <div className="msg-reply" tabIndex={-1} data-chat-run={r.id}><Live run={r.id} since={r.startedAt} session={session} cwd={cwd} /></div>}
            </Fragment>
          ))}
          {children}
        </div>
      </div>
      {/* under the scroll box, not in it: the bar of Allow and Deny sticks to that box's end and would lie over Send */}
      <div className="thread-foot">
        <button className="thread-end" aria-label="Go to the newest message" title="Go to the newest message" disabled={!away} onClick={toEnd}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14M5 12l7 7 7-7" /></svg>
        </button>
        {foot}
      </div>
    </>
  );
}
