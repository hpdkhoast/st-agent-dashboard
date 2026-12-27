"""The tool calls of a session's log, as the page's chat draws them.

The whole talk (texts.thread) and a running turn (texts.live_of) carry one short row a call: the tool, its file or command,
the files it changed with their + and - counts, and whether it failed. The diff and the answer of a call are read from the
log when you open its row (POST /text {"thread": session id, "calls": [call ids]}), never stored.

A diff is Claude Code's own where the log has it: structuredPatch of a file tool, bashEditDiff of a command that changed
files. A log line with the answers of several calls has neither, so there it is made from what the call asked for.

A call that names a key file (.env, a .pem), or whose answer quotes one, stays on the PC, and values such as DB_PASSWORD=x are
replaced. A key that a command prints in another way is not recognised."""

from __future__ import annotations

import difflib
import json
import os
import re
from pathlib import Path

from .redact import mask, redact

NL = chr(10)
WRITE_TOOLS = ("Write", "Edit", "MultiEdit", "NotebookEdit")
STEP_KEYS = ("description", "file_path", "notebook_path", "command", "pattern", "query", "url", "skill", "prompt", "note", "title", "question")
FILE_KEYS = ("file_path", "notebook_path")
SAID_MAX = 2000  # what was said between two calls
OUT_MAX = 20000  # the end of a call's answer: where a test run says what failed
DIFF_LINES = 500  # one file's diff

# token.txt and secrets.json hold keys; tokenizer.py and secrets.ts are code you want to read
_DATA = (".txt", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".xml", ".csv", ".log", ".bak")
_WORDS = re.compile(r"[\s'\"`=:;|&<>(),{}\[\]]+")
_QUOTED = re.compile(r"^(?:(?:\+\+\+ (?:b/)?|--- (?:a/)?|==> )(\S+)|((?:[A-Za-z]:)?[^:\n]+?)(?::|-\d+-))", re.M)  # a file name of diff, head or grep
# DB_PASSWORD=x, "password": "x", Authorization: Bearer x: the forms redact.py leaves
_VALUE = re.compile(r"""(?i)((?:password|passwd|secret|api[_-]?key|token|authorization)(?:[_-][a-z]\w*)?\\?["']?[ \t]*[:=](?!=)[ \t]*)"""
                    r"""(?:bearer |basic )?(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)""")


def message(d) -> dict:
    """A log line's message; {} for a line of another shape."""
    m = d.get("message") if isinstance(d, dict) else None
    return m if isinstance(m, dict) else {}


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return NL.join(str(b.get("text") or "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


def _blocks(content) -> list[dict]:
    return [b for b in content if isinstance(b, dict)] if isinstance(content, list) else []


def _input(b: dict) -> dict:
    return b["input"] if isinstance(b.get("input"), dict) else {}


def _key_name(path: str) -> bool:
    from .files import key_like, secret

    # a bare word is no file: "grep token", "the credentials"
    return bool(re.search(r"[./\\]", path)) and (secret(path) or (os.path.splitext(path)[1].lower() in _DATA and key_like(path)))


def _strings(v) -> list[str]:
    inner = v.values() if isinstance(v, dict) else v if isinstance(v, list) else ()
    return [v] if isinstance(v, str) else [s for x in inner for s in _strings(x)]


def _names_key(name: str, inp: dict) -> bool:
    """The call names a key file. Of a file tool only its path counts: a text that mentions .env is not one."""
    if name in WRITE_TOOLS:
        return any(_key_name(str(inp.get(k) or "")) for k in FILE_KEYS)
    return any(_key_name(w) for s in _strings(inp) for w in _WORDS.split(s))


def _quotes_key(out: str) -> bool:
    return any(_key_name(m[1] or m[2]) for m in _QUOTED.finditer(out))


def _clean(text: str) -> str:
    return _VALUE.sub(r"\1[redacted]", mask(text))


def add_steps(steps: dict, mid: str, content, said_max: int = SAID_MAX) -> None:
    """The work of a turn, in order: each tool call in one line, and what was said between them. A streamed line that comes
    again (the same call id, or the same message's text) takes the older one's place."""
    for b in _blocks(content):
        if b.get("type") == "tool_use":
            inp, name = _input(b), str(b.get("name") or "")
            cmd = str(inp.get("command") or "").strip()
            what = next((str(inp[k]).strip() for k in STEP_KEYS if str(inp.get(k) or "").strip()), "")
            if cmd and _names_key(name, inp):  # echo PIN=1 > .env
                what, cmd = "a command on a key file" if what == cmd else what, ""
            line = lambda s: redact(_clean(s.split(NL)[0]), 300)
            steps[b.get("id") or f"call{len(steps)}"] = {
                "tool": name, "what": line(what), **({"id": b["id"]} if b.get("id") else {}), **({"cmd": line(cmd)} if cmd else {}),
                **({"wrote": True} if name in WRITE_TOOLS and what else {}), "_in": inp}
        elif b.get("type") == "text" and str(b.get("text") or "").strip():
            steps.pop("text " + mid, None)
            steps["text " + mid] = {"tool": "", "what": redact(b["text"].strip(), said_max)}


def add_answers(steps: dict, content, result) -> None:
    """What came back for the calls. result: Claude Code's own record of it (toolUseResult), None for several at once."""
    for b in _blocks(content):
        step = steps.get(b.get("tool_use_id")) if b.get("type") == "tool_result" else None
        if step and "_in" in step:
            if b.get("is_error"):
                step["bad"] = True
                step.pop("wrote", None)
                del step["_in"]
            else:
                _add_files(step, result)


def rows(steps: dict) -> list[dict]:
    """The steps as the page gets them; a call with no answer yet counts what it asked for."""
    for s in steps.values():
        if "_in" in s:
            _add_files(s, None)
    return list(steps.values())


def _add_files(step: dict, result) -> None:
    """The files a step changed. Its input goes: the texts of a long log are not held in memory."""
    files = [{"path": p, "add": _count(d, "+"), "del": _count(d, "-"), **({"how": how} if how else {})}
             for p, d, how in changed(step["tool"], step.pop("_in"), result)]
    more = _shell(result).get("moreFiles")  # Claude Code lists only the first files a command changed
    step.update({**({"files": files} if files else {}), **({"more": more} if isinstance(more, int) and more > 0 else {})})


def _count(diff: list[str], sign: str) -> int:
    return sum(x.startswith(sign) for x in diff)


def _shell(result) -> dict:
    d = result.get("bashEditDiff") if isinstance(result, dict) else None
    return d if isinstance(d, dict) else {}


def _hunks(hunks) -> list[str]:
    """A diff's lines ("+", "-" or a space first), a line "@@" before each part of the file."""
    return [x for h in _blocks(hunks) for x in ("@@", *map(str, h.get("lines") or []))]


def _asked(name: str, inp: dict) -> list[str]:
    if name in ("Write", "NotebookEdit"):
        return ["@@", *("+" + x for x in str(inp.get("content") or inp.get("new_source") or "").splitlines())]
    out: list[str] = []
    for e in _blocks(inp["edits"]) if isinstance(inp.get("edits"), list) else [inp]:
        was, now = (str(e.get(k) or "").splitlines() for k in ("old_string", "new_string"))
        # its line numbers count from the changed text, not from the file, so they are left out
        out += ["@@" if x.startswith("@@") else x for x in list(difflib.unified_diff(was, now, lineterm=""))[2:]]
    return out


def changed(name: str, inp: dict, result) -> list[tuple[str, list[str], str]]:
    """The files one call changed: the path, the diff, and "new" or "deleted"."""
    if _shell(result):
        return [(str(f["filePath"]), _hunks(f.get("hunks")), "new" if f.get("created") else "deleted" if f.get("deleted") else "")
                for f in _blocks(_shell(result).get("files")) if f.get("filePath")]
    path = next((str(inp[k]) for k in FILE_KEYS if inp.get(k)), "")
    if name not in WRITE_TOOLS or not path:
        return []
    r = result if isinstance(result, dict) else {}
    diff = _hunks(r.get("structuredPatch"))
    if not diff and r.get("type") == "update":
        return []  # written again with the same text
    return [(path, diff or _asked(name, inp), "new" if r.get("type") == "create" else "")]


def calls_of(path: Path, ids: list[str]) -> list[dict]:
    """The calls with these ids, opened, in the log's order: what was asked, what came back, the diff of each changed file."""
    asked: dict[str, tuple[str, dict]] = {}
    answers: dict[str, tuple[dict, object]] = {}
    any_id = re.compile(b"|".join(re.escape(i.encode()) for i in ids))
    with open(path, "rb") as f:
        for raw in f:
            if not any_id.search(raw):
                continue
            try:
                d = json.loads(raw)
            except (ValueError, UnicodeDecodeError):
                continue
            for b in _blocks(message(d).get("content")):
                if b.get("type") == "tool_use" and b.get("id") in ids:
                    asked[b["id"]] = str(b.get("name") or ""), _input(b)
                elif b.get("type") == "tool_result" and b.get("tool_use_id") in ids:
                    answers[b["tool_use_id"]] = b, d.get("toolUseResult")
    return [_opened(*call, *answers.get(i, ({}, None))) for i, call in asked.items()]


def _opened(name: str, inp: dict, answer: dict, result) -> dict:
    bad, file_tool = bool(answer.get("is_error")), name in WRITE_TOOLS
    out = "" if file_tool and not bad else text_of(answer.get("content"))  # a file tool's answer only repeats the file
    if _names_key(name, inp) or _quotes_key(out):
        return {"ask": "", "out": "", "files": [], "hidden": True}
    ask = str(inp.get("command") or "") or ("" if file_tool or name == "Read" else json.dumps(inp, indent=2, ensure_ascii=False))
    files = []
    for p, diff, _ in [] if bad else changed(name, inp, result):
        hide = _key_name(p)
        files.append({"path": p, "diff": "" if hide else _clean(NL.join(diff[:DIFF_LINES])), **({"hidden": True} if hide else {}),
                      **({"cut": len(diff) - DIFF_LINES} if len(diff) > DIFF_LINES else {})})
    out = _clean(out)
    return {"ask": _clean(ask), "out": out[-OUT_MAX:], **({"cut": True} if len(out) > OUT_MAX else {}), "files": files}
