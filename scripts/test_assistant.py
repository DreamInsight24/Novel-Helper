"""临时验收脚本：用假模型跑通「助手直接改设定 + 整轮回滚」。"""
import json
import os
import sys
import tempfile

HOME = tempfile.mkdtemp(prefix="nh-assistant-")
os.environ["NOVELHELPER_HOME"] = HOME
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "app"))

from novelhelper import assistant, store  # noqa: E402

store.ensure_dirs()
novel = store.create_novel("助手测试")
store.open_novel(novel["id"])

SCRIPT = [
    {"thought": "先看看现在有什么", "actions": [{"tool": "list", "target": "characters"}]},
    {"thought": "把林序写进人物档案", "actions": [{"tool": "create", "target": "characters",
        "record": {"name": "林序", "content": "## 身份\n雨夜潜伏者", "tags": ["主角"]}}]},
    {"thought": "补一段关系", "actions": [{"tool": "update", "target": "characters", "ref": "林序",
        "patch": {"append": "## 关系\n- 与沈砚是同门"}}]},
    {"thought": "答", "reply": "已新增人物「林序」，并补了与沈砚的关系。"},
]
seen = []


def fake_chat(config, settings, messages):
    seen.append(len(messages))
    return {"text": json.dumps(SCRIPT[len(seen) - 1], ensure_ascii=False), "model": "fake",
            "usage": {"total_tokens": 1}}


steps = []
result = assistant.run(store.current_config(), store.load_all(), [], "新增林序，并补上他和沈砚的关系",
                       fake_chat, on_step=steps.append)

assert result["reply"].startswith("已新增人物"), result
assert result["changes"] == 2, result
assert result["undoable"] and result["turn_id"], result
assert [s["tool"] for s in steps] == ["list", "create", "update"], steps

items = store.load("characters")["items"]
assert len(items) == 1, items
assert items[0]["name"] == "林序"
assert "同门" in items[0]["content"], items[0]

# 删除 + 回滚
SCRIPT2 = [
    {"thought": "删掉", "actions": [{"tool": "delete", "target": "characters", "ref": "林序"}]},
    {"thought": "答", "reply": "已删除。"},
]
seen2 = []


def fake_chat2(config, settings, messages):
    seen2.append(1)
    return {"text": json.dumps(SCRIPT2[len(seen2) - 1], ensure_ascii=False), "model": "fake"}


r2 = assistant.run(store.current_config(), store.load_all(), [], "删掉林序", fake_chat2)
assert r2["changes"] == 1
assert store.load("characters")["items"] == []
undone = assistant.undo(r2["turn_id"])
assert undone and undone["restored"] == 1, undone
assert store.load("characters")["items"][0]["name"] == "林序", "删除应能整条恢复"

# 第一轮（创建 + 修改）回滚：应当把新建的条目整个撤掉
undone1 = assistant.undo(result["turn_id"])
assert undone1 and undone1["removed"] == 1, undone1
assert store.load("characters")["items"] == [], store.load("characters")["items"]

# 重复撤销返回 None
assert assistant.undo(result["turn_id"]) is None

# 未知栏目 / 不存在的条目：不炸，返回可读错误
SCRIPT3 = [{"thought": "瞎试", "actions": [
    {"tool": "create", "target": "config", "record": {"name": "x"}},
    {"tool": "read", "target": "characters", "ref": "不存在的人"},
]}, {"thought": "答", "reply": "ok"}]
seen3 = []


def fake_chat3(config, settings, messages):
    seen3.append(1)
    return {"text": json.dumps(SCRIPT3[len(seen3) - 1], ensure_ascii=False), "model": "fake"}


r3 = assistant.run(store.current_config(), store.load_all(), [], "试试", fake_chat3)
assert [s["ok"] for s in r3["steps"]] == [False, False], r3["steps"]
assert r3["changes"] == 0 and not r3["undoable"]

# ── 思维图谱：可查看、可操作，并能与设定改动一起整轮撤销 ──
from novelhelper import thoughtmap  # noqa: E402

store.save("characters", {"items": [
    {"id": "ch_lin", "name": "林序", "content": "## 身份\n学徒", "category": "主角", "elements": []},
]})


def run_actions(script):
    seen_actions = []

    def chat(config, settings, messages):
        seen_actions.append(1)
        return {"text": json.dumps(script[len(seen_actions) - 1], ensure_ascii=False), "model": "fake"}

    return assistant.run(store.current_config(), store.load_all(), [], "处理思维图谱", chat), seen_actions


TOOL_SCRIPT = [
    {"thought": "建一张图谱", "actions": [{"tool": "thought_add_graph", "name": "主线"}]},
    {"thought": "放场景", "actions": [{"tool": "thought_add_block", "graph": "主线",
        "type": "scene", "title": "雨夜药堂", "text": "开场"}]},
    {"thought": "把人物插进场景", "actions": [{"tool": "thought_add_block", "graph": "主线",
        "type": "record", "target": "characters", "ref": "林序", "text": "伪装学徒", "parent": "雨夜药堂"}]},
    {"thought": "再接一个事件", "actions": [{"tool": "thought_add_block", "graph": "主线",
        "type": "event", "title": "夺药", "text": "抢下药方", "after": "雨夜药堂"}]},
    {"thought": "写一条约束", "actions": [{"tool": "thought_add_block", "graph": "主线",
        "type": "constraint", "title": "药方伏笔"}]},
    {"thought": "答", "reply": "已建好「主线」"},
]

r_thought, calls = run_actions(TOOL_SCRIPT)
assert len(calls) == 6, calls
assert r_thought["reply"] == "已建好「主线」", r_thought
assert r_thought["undoable"], r_thought
assert [step["tool"] for step in r_thought["steps"]] == [
    "thought_add_graph", "thought_add_block", "thought_add_block", "thought_add_block", "thought_add_block"
], r_thought["steps"]
assert all(step["ok"] for step in r_thought["steps"]), r_thought["steps"]

data = thoughtmap.normalize(store.load("thoughtmap"))
graph = data["graphs"][0]
assert graph["name"] == "主线", graph
blocks = {block["type"] + ":" + (block["title"] or block["recordId"]): block for block in graph["blocks"]}
scene = blocks["scene:雨夜药堂"]
event = blocks["event:夺药"]
constraint = blocks["constraint:药方伏笔"]
record = blocks["record:ch_lin"]
assert record["parent"] == scene["id"], record
assert record["text"] == "伪装学徒" and record["title"] == "", record
scene_chain = next(chain for chain in graph["chains"] if scene["id"] in chain["blocks"])
assert scene_chain["blocks"] == [scene["id"], event["id"]], scene_chain
assert any(constraint["id"] in chain["blocks"] for chain in graph["chains"])

# 查看：工作区摘要与读取动作都能看到图谱、积木、场景内设定与关联。
system = assistant.system_message(store.load_all())
assert "思维图谱" in system and "主线" in system, system[-500:]
r_read, _ = run_actions([
    {"thought": "读一下", "actions": [{"tool": "thought_read", "graph": "主线"}]},
    {"thought": "答", "reply": "读完了"},
])
read_step = r_read["steps"][0]
assert read_step["ok"] and "雨夜药堂" in read_step["detail"] and "林序" in read_step["detail"], read_step
assert "内含" in read_step["detail"], read_step

# 关联（积木↔积木、积木组↔积木）、更新设定积木的补充、移动积木。
other_chain = next(chain for chain in graph["chains"] if constraint["id"] in chain["blocks"])
LINK_SCRIPT = [
    {"thought": "连两块积木", "actions": [{"tool": "thought_link", "graph": "主线",
        "from": "夺药", "to": "药方伏笔", "type": "因果"}]},
    {"thought": "整组关联", "actions": [{"tool": "thought_link", "graph": "主线",
        "from": scene_chain["id"], "fromType": "chain", "to": "夺药", "toType": "block", "type": "影响"}]},
    {"thought": "改补充", "actions": [{"tool": "thought_update_block", "graph": "主线",
        "block": "林序", "patch": {"title": "不应生效", "text": "补充二"}}]},
    {"thought": "移动约束", "actions": [{"tool": "thought_move_block", "graph": "主线",
        "block": "药方伏笔", "chain": scene_chain["id"]}]},
    {"thought": "答", "reply": "改好了"},
]
r_link, _ = run_actions(LINK_SCRIPT)
assert all(step["ok"] for step in r_link["steps"]), r_link["steps"]
data = thoughtmap.normalize(store.load("thoughtmap"))
graph = data["graphs"][0]
record = next(block for block in graph["blocks"] if block["id"] == record["id"])
assert record["text"] == "补充二" and record["title"] == "", record
assert len(graph["edges"]) == 2, graph["edges"]
directions = {(edge["fromType"], edge["from"], edge["toType"], edge["to"]) for edge in graph["edges"]}
assert ("block", event["id"], "block", constraint["id"]) in directions, directions
assert ("chain", scene_chain["id"], "block", event["id"]) in directions, directions
moved_chain = next(chain for chain in graph["chains"] if constraint["id"] in chain["blocks"])
assert moved_chain["id"] == scene_chain["id"], graph["chains"]

# 重复关联要报错，不产生改动。
r_dup, _ = run_actions([
    {"thought": "重复关联", "actions": [{"tool": "thought_link", "graph": "主线",
        "from": "夺药", "to": "药方伏笔", "type": "因果"}]},
    {"thought": "答", "reply": "结束了"},
])
assert r_dup["steps"][0]["ok"] is False, r_dup["steps"]
assert "同样的关联" in r_dup["steps"][0]["detail"], r_dup["steps"]
assert len(thoughtmap.normalize(store.load("thoughtmap"))["graphs"][0]["edges"]) == 2

# 撤销这一轮：积木、补充与关联一起回到本轮之前。
before_link = thoughtmap.normalize(store.load("thoughtmap"))
# 上面 r_dup 没有改动；r_link 的撤销点要在这里拿：重新建立一次关联再撤销来验证 replace。
r_link2, _ = run_actions([
    {"thought": "再连一条", "actions": [{"tool": "thought_link", "graph": "主线",
        "from": scene_chain["id"], "fromType": "chain", "to": "药方伏笔", "type": "包含"}]},
    {"thought": "答", "reply": "加了一条"},
])
assert r_link2["steps"][0]["ok"], r_link2["steps"]
assert len(thoughtmap.normalize(store.load("thoughtmap"))["graphs"][0]["edges"]) == 3
assistant.undo(r_link2["turn_id"])
assert thoughtmap.normalize(store.load("thoughtmap")) == before_link

# 同一轮里改设定并改图谱：撤销要把两边都退回去。
r_mixed, _ = run_actions([
    {"thought": "补个人物再连图谱", "actions": [
        {"tool": "create", "target": "characters", "record": {"name": "沈砚", "content": "同门"}},
        {"tool": "thought_link", "graph": "主线", "from": "夺药", "to": scene_chain["id"],
         "toType": "chain", "type": "影响"},
    ]},
    {"thought": "答", "reply": "都加好了"},
])
assert all(step["ok"] for step in r_mixed["steps"]), r_mixed["steps"]
assert any(rec.get("name") == "沈砚" for rec in store.load("characters")["items"])
assert len(thoughtmap.normalize(store.load("thoughtmap"))["graphs"][0]["edges"]) == 3
assistant.undo(r_mixed["turn_id"])
assert not any(rec.get("name") == "沈砚" for rec in store.load("characters")["items"])
assert thoughtmap.normalize(store.load("thoughtmap")) == before_link

# 撤销最初的一轮：图谱整块回到没有图谱的状态（设定条目保留）。
assistant.undo(r_thought["turn_id"])
assert thoughtmap.normalize(store.load("thoughtmap")) == thoughtmap.default()
assert store.load("characters")["items"][0]["name"] == "林序"

# 未知图谱 / 未知积木：返回可读错误，不写库。
r_bad, _ = run_actions([
    {"thought": "试错", "actions": [
        {"tool": "thought_read", "graph": "没有这张图"},
        {"tool": "thought_add_block", "graph": "主线", "type": "event", "title": "x"},
    ]},
    {"thought": "答", "reply": "ok"},
])
assert [step["ok"] for step in r_bad["steps"]] == [False, False], r_bad["steps"]

# 自由填写的类型、任意顶层积木内插入设定，以及显式坐标。
r_custom, _ = run_actions([
    {"thought": "建自定义图谱", "actions": [{"tool": "thought_add_graph", "name": "自定义"}]},
    {"thought": "建自定义积木", "actions": [{"tool": "thought_add_block", "graph": "自定义",
        "type": "伏笔", "title": "暗河", "x": 500, "y": 700}]},
    {"thought": "插入设定", "actions": [{"tool": "thought_add_block", "graph": "自定义",
        "type": "record", "target": "characters", "ref": "林序", "text": "在自定义积木里", "parent": "暗河"}]},
    {"thought": "接在后面", "actions": [{"tool": "thought_add_block", "graph": "自定义",
        "type": "event", "title": "暗河之后", "after": "暗河"}]},
    {"thought": "读一下", "actions": [{"tool": "thought_read", "graph": "自定义"}]},
    {"thought": "答", "reply": "自定义图谱已建好"},
])
assert all(step["ok"] for step in r_custom["steps"]), r_custom["steps"]
data = thoughtmap.normalize(store.load("thoughtmap"))
graph = next(item for item in data["graphs"] if item["name"] == "自定义")
custom = next(block for block in graph["blocks"] if block["title"] == "暗河")
child = next(block for block in graph["blocks"] if block.get("parent") == custom["id"])
assert custom["type"] == "伏笔", custom
assert (custom["x"], custom["y"]) == (500.0, 700.0), custom
assert child["recordId"] == "ch_lin", child
read_detail = r_custom["steps"][4]["detail"]
assert "伏笔" in read_detail and "内含" in read_detail and "林序" in read_detail, read_detail
assert "500.0,700.0" in read_detail, read_detail
assert "自定义" in assistant.system_message(store.load_all())

print("PASS: 助手动作循环、增删改、整轮回滚与错误兜底都正常")
print("PASS: 助手可查看/操作思维图谱（场景内设定、积木组关联、移动、补充），并支持整轮撤销")
print("home:", HOME)

# 模型工具协议异常：仅重试出错的调用，之前已经成功的修改仍可撤销。
from novelhelper import ai  # noqa: E402
from unittest.mock import Mock  # noqa: E402

markup = '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="thought_list">\n</｜｜DSML｜｜ calls>'
assert assistant._model_json(markup) is None
assert assistant._model_json(json.dumps({"reply": markup})) is None
assert assistant._model_json('<||DSML|| calls>{"actions":[{"tool":"delete"}]}') is None
assert assistant._model_json('{"actions":[{}]}') is None
try:
    ai._extract_content({"choices": [{"message": {"content": "", "reasoning_content": "private"}}]})
except ai.EmptyResponse:
    pass
else:
    raise AssertionError("reasoning must not become a reply")


def retry_case(*responses):
    chat = Mock(side_effect=list(responses))
    result = assistant.run(store.current_config(), store.load_all(), [], "新建测试图谱", chat)
    assert chat.call_count == len(responses)
    return result


create = {"text": json.dumps({"actions": [{"tool": "thought_add_graph", "name": "格式测试"}]})}
done = {"text": '{"reply":"OK"}'}
bad = {"text": markup}
for responses in [(bad, create, done), (create, bad, done), (create, bad, bad)]:
    answer = retry_case(*responses)
    assert answer["changes"] == 1 and answer["undoable"], answer
    assert [step["tool"] for step in answer["steps"]] == ["thought_add_graph"]
    assert "DSML" not in answer["reply"]
    assert (answer["reply"] == "OK") == (responses[-1] == done)
    assert assistant.undo(answer["turn_id"])
assert retry_case(ai.EmptyResponse("empty"), done)["reply"] == "OK"
failure = Mock(side_effect=[bad, bad])
try:
    assistant.run(store.current_config(), store.load_all(), [], "test", failure)
except ai.AIError as exc:
    assert "DSML" not in str(exc) and failure.call_count == 2
else:
    raise AssertionError("invalid format must fail after one retry")
print("PASS: DSML recovery, empty content, one retry, no repeated writes and undo")
