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

print("PASS: 助手动作循环、增删改、整轮回滚与错误兜底都正常")
print("home:", HOME)
