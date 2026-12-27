import { describe, expect, it } from "vitest";
import { chatScale, fit, gridColumns, DEFAULT_LAYOUT } from "../web/src/layout";
import { changedFiles, fromFolder } from "../web/src/toolSteps";

describe("the tool calls of a turn", () => {
  const f = (path: string, add: number, del: number, how?: "new" | "deleted") => ({ path, add, del, how });
  it("lists a changed file once, with all its calls and their counts together", () => {
    const got = changedFiles([
      { tool: "Read", what: "/w/a.py", id: "1" },
      { tool: "Write", what: "/w/a.py", id: "2", wrote: true, files: [f("/w/a.py", 9, 0, "new")] },
      { tool: "Bash", what: "Format", id: "3", files: [f("/w/a.py", 1, 2), f("/w/b.py", 0, 4, "deleted")], more: 3 },
      { tool: "Edit", what: "/w/c.py", id: "4", bad: true },
    ]);
    expect(got).toEqual({ add: 10, del: 6, more: 3, files: [
      { path: "/w/a.py", add: 10, del: 2, how: "new", calls: ["2", "3"] }, { path: "/w/b.py", add: 0, del: 4, how: "deleted", calls: ["3"] }] });
  });
  it("still names the files of a bridge with older code", () => {
    expect(changedFiles([{ tool: "Edit", what: "/w/a.py", wrote: true }]).files).toEqual([{ path: "/w/a.py", add: 0, del: 0, how: undefined, calls: [] }]);
  });
  it("leaves the session's folder out of a path and a command", () => {
    expect(fromFolder("/w/api/a.py", "/w")).toBe("api/a.py");
    expect(fromFolder("cat /w/a.py /w/b.py", "/w")).toBe("cat a.py b.py");
    expect(fromFolder("C:\\w\\a.py", "C:\\w")).toBe("a.py");
    expect(fromFolder("/etc/hosts", "/")).toBe("/etc/hosts");
    expect(fromFolder("/w/a.py", "")).toBe("/w/a.py");
  });
});

describe("the chat's own text size", () => {
  it("is 18 px at the default root, never under 18, and grows with a larger page", () => {
    expect([32, 24, 18, 16, 40].map((px) => px * chatScale(px))).toEqual([18, 18, 18, 16, 22.5]);
  });
  it("narrows the list beside the chat by the same factor", () => {
    expect(gridColumns(fit({ ...DEFAULT_LAYOUT, rightHidden: true }, 1440, 18), chatScale(32))).toBe("11.25rem 6px 1fr 0 0");
  });
});
