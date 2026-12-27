"""The chat's tool rows: what a call changed, what it answered, and the same rows for a running turn (toolcalls.py)."""
import json

import pytest

from agent_bridge.texts import Texts, live_of
from agent_bridge.toolcalls import DIFF_LINES, OUT_MAX
from test_texts import line, write_log


def use(cid, name, inp, mid="a1"):
    return line("assistant", [{"type": "tool_use", "id": cid, "name": name, "input": inp}], "2026-11-08T01:00:01Z", mid=mid)


def got(cid, text, result=None, bad=False):
    return line("user", [{"type": "tool_result", "tool_use_id": cid, "content": text, "is_error": bad}], "2026-11-08T01:00:02Z",
                **({"toolUseResult": result} if result is not None else {}))


HUNK = {"oldStart": 4, "oldLines": 3, "newStart": 4, "newLines": 4, "lines": [" def wait():", "-    return 1", "+    n = 2", "+    return n", " "]}


@pytest.fixture
def t(tmp_path):
    return Texts(write_log(tmp_path, [
        line("user", "fix it", "2026-11-08T01:00:00Z", cwd="/w"),
        use("e1", "Edit", {"file_path": "/w/a.py", "old_string": "x", "new_string": "y"}),
        got("e1", "updated", {"structuredPatch": [HUNK], "filePath": "/w/a.py"}),
        use("b1", "Bash", {"command": "sed -i s/a/b/ b.py\nmake", "description": "Fix b"}),
        got("b1", "all good", {"stdout": "all good", "bashEditDiff": {"moreFiles": 3, "files": [
            {"filePath": "/w/b.py", "hunks": [HUNK]}, {"filePath": "/w/new.py", "created": True, "hunks": [{"lines": ["+k"]}]}]}}),
        use("e2", "Edit", {"file_path": "/w/c.py", "old_string": "x", "new_string": "y"}),
        got("e2", "String to replace not found", "Error: String to replace not found", bad=True),
        use("e3", "MultiEdit", {"file_path": "/w/d.py", "edits": [{"old_string": "a\nb", "new_string": "a\nc"}, {"old_string": "", "new_string": "z"}]}),
        use("w1", "Write", {"file_path": "/w/e.md", "content": "one\ntwo"}),
        line("user", [{"type": "tool_result", "tool_use_id": x, "content": "ok"} for x in ("e3", "w1")], "2026-11-08T01:00:03Z"),
        json.dumps(["l1", "g1", "e1"]), json.dumps({"type": "user", "message": "about e1"}),  # lines of another shape
        use("g1", "Bash", {"command": "pytest | grep token"}),
        got("g1", "password: hunter2\n" + "y" * OUT_MAX),
        use("l1", "Write", {"file_path": "/w/long.txt", "content": "n\n" * (DIFF_LINES + 9)}),
        line("assistant", [{"type": "text", "text": "Done."}], "2026-11-08T01:00:09Z", mid="z"),
    ]), None)


def test_a_row_says_what_ran_what_changed_and_what_failed(t):
    thread = t.thread("sess1")
    assert len(thread["turns"]) == 1  # an answer to a call starts no turn
    row = {x["id"]: x for x in thread["turns"][0]["steps"]}
    assert row["e1"]["files"] == [{"path": "/w/a.py", "add": 2, "del": 1}]  # the log's own patch, not the asked text
    assert row["b1"]["cmd"] == "sed -i s/a/b/ b.py" and row["b1"]["what"] == "Fix b" and row["b1"]["more"] == 3
    assert row["b1"]["files"] == [{"path": "/w/b.py", "add": 2, "del": 1}, {"path": "/w/new.py", "add": 1, "del": 0, "how": "new"}]
    assert row["e2"]["bad"] and "files" not in row["e2"] and "wrote" not in row["e2"]
    assert row["e3"]["files"] == [{"path": "/w/d.py", "add": 2, "del": 1}] and row["w1"]["files"][0]["add"] == 2
    assert not any(k.startswith("_") for x in row.values() for k in x)
    assert {"/w/b.py", "/w/new.py"} <= set(thread["wrote"])  # changed by a command


def test_an_opened_call_brings_its_diff_and_its_answer(t):
    ask = lambda cid: t.answer({"thread": "sess1", "calls": [cid]})["calls"][0]
    e1, b1 = ask("e1"), ask("b1")
    assert e1["files"] == [{"path": "/w/a.py", "diff": "@@\n def wait():\n-    return 1\n+    n = 2\n+    return n\n "}] and e1["out"] == ""
    assert b1["ask"].endswith("\nmake") and b1["out"] == "all good" and [f["path"] for f in b1["files"]] == ["/w/b.py", "/w/new.py"]
    assert ask("e2") == {"ask": "", "out": "String to replace not found", "files": []}
    assert ask("e3")["files"][0]["diff"] == "@@\n a\n-b\n+c\n@@\n+z"
    assert ask("l1")["files"][0]["cut"] == 10
    assert [c["ask"][:3] for c in t.answer({"thread": "sess1", "calls": ["b1", "e1", "nope"]})["calls"]] == ["", "sed"]  # the log's order
    for wrong in ({"thread": "sess1", "calls": ["nope"]}, {"thread": "sess1", "calls": []}, {"thread": "nope", "calls": ["e1"]}):
        with pytest.raises(ValueError):
            t.answer(wrong)


PIN = "8471-KEY"


@pytest.mark.parametrize("name, inp, out", [
    ("Bash", {"command": "cat /w/.env"}, PIN),
    ("Bash", {"command": "cat /w/{.env,a}"}, PIN),
    ("Bash", {"command": f"echo PIN={PIN} > .env"}, ""),
    ("Bash", {"command": f"echo PIN={PIN} > .env", "description": "Save the pin"}, ""),
    ("Bash", {"command": "grep -rn PIN /w"}, f"/w/a.py:1:PIN\n/w/my app/.env:3:PIN={PIN}"),
    ("Bash", {"command": "git show"}, f"--- a/.env\n+++ b/.env\n+PIN={PIN}"),
    ("Bash", {"command": "tail *"}, f"==> .env <==\nPIN={PIN}"),
    ("Bash", {"command": "printenv"}, f"HOME=/w\nDB_PASSWORD={PIN}\nAWS_SECRET_ACCESS_KEY={PIN}\nGITHUB_TOKEN='{PIN} x'"),
    ("Bash", {"command": "cat config.json"}, json.dumps({"password": PIN, "in": json.dumps({"api_key": PIN})})),
    ("Bash", {"command": f"curl -H 'Authorization: Bearer {PIN}' x.test"}, ""),
    ("Grep", {"pattern": "PIN", "glob": ".env"}, PIN),
    ("Read", {"file_path": "/w/token.txt"}, PIN),
    ("Write", {"file_path": "/w/secrets.json", "content": PIN}, "ok"),
    ("mcp__fs__read", {"paths": ["/w/.env"]}, PIN),
])
def test_a_key_stays_on_the_pc(tmp_path, name, inp, out):
    t = Texts(write_log(tmp_path, [line("user", "go", "2026-11-08T01:00:00Z"), use("k", name, inp), got("k", out)]), None)
    row, opened = t.thread("sess1")["turns"][0]["steps"], t.answer({"thread": "sess1", "calls": ["k"]})
    assert PIN not in json.dumps([row, opened]), (row, opened)


def test_words_about_keys_hide_nothing(tmp_path):
    calls = [("Bash", {"command": "grep -rn token src"}, "src/token.ts:3:const token_count = 5"), ("Read", {"file_path": "/w/tokenizer.py"}, "def tokenize(): pass"),
             ("Agent", {"prompt": "Look at how credentials are kept"}, "token: kept in a file"), ("Bash", {"command": "ls -a"}, ".env\na.py")]
    t = Texts(write_log(tmp_path, [line("user", "go", "2026-11-08T01:00:00Z"),
                                   *(x for i, (n, inp, out) in enumerate(calls) for x in (use(f"c{i}", n, inp), got(f"c{i}", out)))]), None)
    got_all = t.answer({"thread": "sess1", "calls": [f"c{i}" for i in range(4)]})["calls"]
    assert not any(c.get("hidden") for c in got_all) and got_all[1]["out"] == "def tokenize(): pass"


def test_a_long_output_keeps_its_end(t):
    g1 = t.answer({"thread": "sess1", "calls": ["g1"]})["calls"][0]
    assert g1["cut"] and len(g1["out"]) == OUT_MAX and "hunter2" not in g1["out"] and not g1.get("hidden")


def test_a_running_turn_has_the_same_rows():
    ev = lambda **e: {"type": "stream_event", "event": e}
    words = lambda s: ev(type="content_block_delta", delta={"type": "text_delta", "text": s})
    said = lambda mid, *blocks: {"type": "assistant", "message": {"id": mid, "content": list(blocks)}}
    start = lambda **b: ev(type="content_block_start", content_block={"type": "tool_use", **b})
    out = [{"type": "system", "subtype": "init"}, words("I look "), words("first."), said("m1", {"type": "text", "text": "I look first."}),
           start(id="t1", name="Read"), said("m1", {"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "/w/a.py"}}),
           {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "is_error": True, "content": "no file"}]}},
           start(id="t2", name="Bash")]
    live = lambda rows: live_of("\n".join(map(json.dumps, rows)))
    r = live(out)
    assert r["steps"] == [{"tool": "", "what": "I look first."}, {"tool": "Read", "what": "/w/a.py", "id": "t1", "bad": True}, {"tool": "Bash", "what": ""}]
    assert r["tools"] == 2 and r["more"] == 0
    assert live([*out, words("Now ")])["steps"][-1] == {"tool": "", "what": "Now"}
    # a local model's run: only the stream, no ids
    assert live([words("Hi"), start(name="read_file"), start(name="run_command"), words("Done")])["steps"] == [
        {"tool": "", "what": "Hi"}, {"tool": "read_file", "what": ""}, {"tool": "run_command", "what": ""}, {"tool": "", "what": "Done"}]
