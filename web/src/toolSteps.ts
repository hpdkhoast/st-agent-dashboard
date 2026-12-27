// The facts of a turn's tool calls, pure so the test reads them without the page (ToolRow.tsx draws them).
import type { FileChange, TurnStep } from "./personal";

/** A path or command with the session's folder left out: "api/retry.py", not "/home/me/work/api/retry.py". */
export const fromFolder = (s: string, cwd: string) =>
  (cwd.length > 1 ? ["/", "\\"].reduce((t, sep) => t.split(cwd + sep).join(""), s) : s);

/** The files a turn changed, once each, with the calls that changed them. more: files the log counts but does not name. */
export function changedFiles(steps: TurnStep[]) {
  const files = new Map<string, FileChange & { calls: string[] }>();
  let more = 0;
  for (const x of steps) {
    more += x.more ?? 0;
    // a bridge with older code says only that the call wrote the file
    for (const f of x.files ?? (x.wrote ? [{ path: x.what, add: 0, del: 0 }] : [])) {
      const was = files.get(f.path);
      files.set(f.path, { path: f.path, add: (was?.add ?? 0) + f.add, del: (was?.del ?? 0) + f.del,
        how: f.how === "deleted" ? f.how : was ? (was.how === "deleted" ? undefined : was.how) : f.how,
        calls: [...(was?.calls ?? []), ...(x.id && x.files ? [x.id] : [])] });
    }
  }
  const all = [...files.values()];
  return { files: all, more, add: all.reduce((n, f) => n + f.add, 0), del: all.reduce((n, f) => n + f.del, 0) };
}
