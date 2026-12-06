#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AI 设定生成改为产 Markdown：字段按模板顺序整理成小节，不再写字段树。"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))

from novelhelper import setting_gen  # noqa: E402

SCHEMA = [
    {"key": "基本信息", "children": [
        {"key": "性别"},
        {"key": "年龄"},
        {"key": "出生地"},
    ]},
    {"key": "性格"},
    {"key": "关闭的节点", "on": False, "children": [{"key": "不该出现"}]},
]


def test_markdown_fields_grouping():
    body = setting_gen.markdown_fields(SCHEMA, {
        "基本信息/性别": "女",
        "基本信息/年龄": "22",
        "性格": "谨慎、擅长伪装",
    })
    assert body.startswith("## 基本信息"), body
    assert "- 性别：女" in body, body
    assert "- 年龄：22" in body, body
    assert "## 性格" in body and "谨慎、擅长伪装" in body, body
    # 未命中的字段不出现
    assert "出生地" not in body, body


def test_markdown_fields_skips_disabled_and_unknown():
    body = setting_gen.markdown_fields(SCHEMA, {
        "关闭的节点/不该出现": "x",
        "不存在的字段": "y",
        "基本信息/性别": "男",
    })
    assert "不该出现" not in body, body
    assert "不存在的字段" not in body, body
    assert "- 性别：男" in body, body


def test_build_record_writes_markdown_only():
    rec = setting_gen._build_record(
        "characters", "林序", {"基本信息/性别": "女"}, {"content": "开头一句"},
        SCHEMA, "素材")
    assert rec["name"] == "林序"
    assert "elements" not in rec, rec
    assert rec["content"].startswith("开头一句"), rec["content"]
    assert "## 基本信息" in rec["content"], rec["content"]
    assert "- 性别：女" in rec["content"], rec["content"]


def test_build_record_without_fields_keeps_plain_content():
    rec = setting_gen._build_record("characters", "沈砚", {}, {"content": "只有正文"}, SCHEMA)
    assert rec["content"] == "只有正文", rec
    assert "elements" not in rec, rec


if __name__ == "__main__":
    test_markdown_fields_grouping()
    test_markdown_fields_skips_disabled_and_unknown()
    test_build_record_writes_markdown_only()
    test_build_record_without_fields_keeps_plain_content()
    print("PASS: 设定生成只产 Markdown，按模板顺序分小节，跳过关闭与未知字段")
