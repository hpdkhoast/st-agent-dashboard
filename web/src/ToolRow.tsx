// A session's tool calls the way coding-agent apps draw them (T3 Code, Paseo, Orca): one line a call with its file or
// command, + and - counts, and "failed"; the diff and the output open under it, read from the PC on that press
// (bridge toolcalls.py), never stored.
import { useEffect, useState } from "react";
import { bridgePostAny } from "./bridge";
import { openFile } from "./FileView";
import type { FileChange, TurnStep } from "./personal";
import { changedFiles, fromFolder } from "./toolSteps";

const ICONS: [RegExp, string][] = [
  [/^(Bash|PowerShell|run_command)$/, "M5 7l5 5-5 5M12 18h7"],
  [/^(Edit|Write|MultiEdit|NotebookEdit|write_file)$/, "M4 20h4L19 9l-4-4L4 16zM13 7l4 4"],
  [/^(Read|read_file)$/, "M6 3h8l4 4v14H6zM14 3v4h4"],
  [/^(Grep|Glob|WebSearch|ToolSearch|list_folder)$/, "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4"],
];
const OTHER = "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z";

function Counts({ add, del }: Pick<FileChange, "add" | "del">) {
  return <span className="tool-counts"><span className="add">+{add}</span> <span className="del">-{del}</span></span>;
}

type Call = { ask: string; out: string; cut?: boolean; hidden?: boolean; files: { path: string; diff: string; cut?: number; hidden?: boolean }[] };

const KEY_FILE = "Not shown: it names a file that can hold a key.";

function Diff({ f }: { f: Call["files"][number] }) {
  if (f.hidden) return <p className="muted">{KEY_FILE}</p>;
  if (!f.diff) return <p className="muted">No lines changed.</p>;
  return (
    <>
      <pre className="tool-diff">{f.diff.split("\n").map((l, i) => (
        <div key={i} className={l[0] === "+" ? "add" : l[0] === "-" ? "del" : l === "@@" ? "gap" : undefined}>{l === "@@" ? (i ? "⋯" : "") : l || " "}</div>
      ))}</pre>
      {!!f.cut && <p className="muted">{f.cut} more lines are not shown.</p>}
    </>
  );
}

// Calls opened from the log. only: this file's diffs alone, for the list of changed files
function Calls({ session, ids, only, last }: { session: string; ids: string[]; only?: string; last?: string | number }) {
  const [got, setGot] = useState<Call[] | string | null>(null);
  const key = ids.join();
  useEffect(() => {
    let on = true;
    bridgePostAny<{ calls?: Call[] }>("/text", { thread: session, calls: ids })
      .then((r) => on && setGot(r.answer.calls ?? "The bridge that has this log runs older code: update it to see this."), (e) => on && setGot(String(e.message ?? e)));
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key says when ids changed
  }, [session, key, last]);
  if (!got) return <p className="muted">Reading it from the PC</p>;
  if (typeof got === "string") return <p className="bad">{got}</p>;
  return <>{got.map((c, i) => (only ? <OneFile key={i} got={c} path={only} /> : <OneCall key={i} got={c} />))}</>;
}

const OneFile = ({ got, path }: { got: Call; path: string }) =>
  (got.hidden ? <p className="muted">{KEY_FILE}</p> : <>{got.files.filter((f) => f.path === path).map((f) => <Diff key={f.path} f={f} />)}</>);

function OneCall({ got }: { got: Call }) {
  if (got.hidden) return <p className="muted">{KEY_FILE}</p>;
  return (
    <>
      {got.ask && <pre>{got.ask}</pre>}
      {got.files.map((f) => <div key={f.path}>{got.files.length > 1 && <p className="muted">{f.path}</p>}<Diff f={f} /></div>)}
      {got.cut && <p className="muted">The end of a long output:</p>}
      {got.out && <pre>{got.out}</pre>}
      {!got.ask && !got.out && !got.files.length && <p className="muted">Nothing came back.</p>}
    </>
  );
}

// last: the newest step of the turn; an open row is read again when it changes, a call that was running has its output then
export function ToolRow({ x, session, cwd, last }: { x: TurnStep; session: string; cwd: string; last?: string | number }) {
  const [open, setOpen] = useState(false);
  const files = x.files ?? [];
  const line = (
    <>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS.find(([k]) => k.test(x.tool))?.[1] ?? OTHER} /></svg>
      <b>{x.tool.replace(/^mcp__.*__/, "")}</b>
      <code>{fromFolder(x.cmd ?? x.what, cwd)}</code>
      {x.bad && <span className="bad">failed</span>}
      {files.length > 0 && <Counts add={files.reduce((n, f) => n + f.add, 0)} del={files.reduce((n, f) => n + f.del, 0)} />}
    </>
  );
  // no id: a bridge with older code, or a call whose words are still coming
  if (!x.id) return <div className="tool-row"><p>{line}</p></div>;
  return (
    <details className="tool-row" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary title={x.what}>{line}</summary>
      {open && <div className="tool-body"><Calls session={session} ids={[x.id]} last={last} /></div>}
    </details>
  );
}

function FileRow({ f, session, cwd }: { f: ReturnType<typeof changedFiles>["files"][number]; session: string; cwd: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="tool-row" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><code>{fromFolder(f.path, cwd)}</code>{f.how && <span className="muted">{f.how}</span>}{f.calls.length > 0 && <Counts {...f} />}</summary>
      {open && (
        <div className="tool-body">
          {f.how !== "deleted" && <button className="link" onClick={() => openFile(f.path, cwd)}>Open the file</button>}
          {f.calls.length > 0 && <Calls session={session} ids={f.calls} only={f.path} />}
        </div>
      )}
    </details>
  );
}

export function ChangedFiles({ steps, session, cwd }: { steps: TurnStep[]; session: string; cwd: string }) {
  const { files, more, add, del } = changedFiles(steps);
  if (!files.length) return null;
  const n = files.length + more;
  return (
    <details className="msg-files" open={files.length <= 6}>
      <summary>{n} changed {n === 1 ? "file" : "files"} <Counts add={add} del={del} /></summary>
      {files.map((f) => <FileRow key={f.path} f={f} session={session} cwd={cwd} />)}
      {more > 0 && <p className="muted">{more} more, not listed in the session's log.</p>}
    </details>
  );
}
