#!/usr/bin/env python3
# Copyright (C) 2026 DreamInsight24 and NovelHelper contributors
#
# SPDX-License-Identifier: GPL-3.0-or-later
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Thought maps: two-dimensional puzzle blocks, inserted settings and associations.

Independent from the relationship networks: its own collection
(``thoughtmap.json``), positioned blocks, normalization and assistant tools.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

_RUNTIME = tempfile.TemporaryDirectory(prefix="novelhelper_thoughtmap_")
os.environ["NOVELHELPER_HOME"] = _RUNTIME.name
os.environ["NOVELHELPER_DATA"] = str(Path(_RUNTIME.name) / "data")

from novelhelper import server, store, thoughtmap  # noqa: E402


def tearDownModule():
    _RUNTIME.cleanup()


def _graph(graph_id="tg_a"):
    return {
        "id": graph_id, "name": "主线",
        "blocks": [
            {"id": "tb_scene", "type": "scene", "title": "雨夜药堂", "text": "开场场景"},
            {"id": "tb_ev", "type": "event", "title": "夺药", "text": "主角抢下药方"},
            {"id": "tb_rec", "type": "record", "collection": "characters", "recordId": "ch_liu",
             "text": "伪装成学徒", "parent": "tb_scene"},
            {"id": "tb_note", "type": "note", "title": "伏笔", "text": "药方里少一味"},
        ],
        "chains": [
            {"id": "tc_a", "blocks": ["tb_scene", "tb_ev"], "x": 48, "y": 120},
            {"id": "tc_b", "blocks": ["tb_note"], "x": 60, "y": 320},
        ],
        "edges": [
            {"id": "tx_a", "from": "tb_rec", "fromType": "block", "to": "tc_b", "toType": "chain",
             "type": "伏笔", "directed": True, "note": "场景里的设定影响后面的伏笔"},
        ],
    }


def _legacy_graph(graph_id="tg_old"):
    return {
        "id": graph_id, "name": "旧图谱",
        "nodes": [
            {"id": "tn_a", "kind": "constraint", "title": "第三幕前失去药堂",
             "detail": "详细说明一", "x": 420, "y": 300},
            {"id": "tn_b", "kind": "hint", "title": "药方少一味", "detail": "详细说明二", "x": 660, "y": 300},
        ],
        "edges": [
            {"id": "te_a", "from": "tn_b", "to": "tn_a", "type": "提示", "directed": True},
        ],
    }


class ThoughtNormalizeTests(unittest.TestCase):
    def test_default_and_invalid(self):
        self.assertEqual(thoughtmap.normalize(None), {"version": 3, "active": "", "graphs": []})
        self.assertEqual(thoughtmap.normalize(dict(thoughtmap.default())), thoughtmap.default())
        self.assertEqual(store.default_for("thoughtmap"), thoughtmap.default())
        with self.assertRaises(ValueError):
            thoughtmap.normalize({"graphs": "bad"})

    def test_structural_cleanup(self):
        data = {"graphs": [
            _graph(),
            {"id": "tg_a", "name": "重复 id"},
            {"name": "没有 id"},
            {"id": "tg_b", "name": "  ", "blocks": [
                {"id": "n1", "type": "constraint", "title": " 标题 ", "text": " 详细内容 "},
                {"id": "n1", "type": "hint", "title": "duplicate"},
                {"id": "n2", "type": "weird", "title": "未知类型", "collection": "characters", "recordId": "ch_x",
                 "parent": "n1"},
                {"id": "n3", "type": "record", "title": "不应保留的标题", "text": " 补充 ",
                 "collection": "characters", "recordId": "ch_liu"},
                {"id": "n4", "type": "record", "collection": "characters", "recordId": "ch_orphan",
                 "parent": "missing_scene"},
                {"id": "n5", "type": "scene", "title": "场景"},
                {"id": "n6", "type": "record", "collection": "factions", "recordId": "fa_1", "parent": "n1"},
                {"title": "no id"},
            ], "chains": [
                {"id": "c1", "blocks": ["n1", "n2", "n6", "n1", "ghost"], "x": 10, "y": 20},
                {"id": "c1", "blocks": ["n3"], "x": 99, "y": 99},
                {"id": "c2", "blocks": ["n6"]},
                {"id": "c3", "blocks": ["ghost"]},
            ], "edges": [
                {"id": "e1", "from": "n1", "fromType": "block", "to": "n2", "toType": "block",
                 "type": " 制约 ", "directed": False, "note": " 备注 "},
                {"id": "e2", "from": "n1", "fromType": "block", "to": "n2", "toType": "block",
                 "type": "制约", "directed": False},
                {"id": "e3", "from": "n1", "fromType": "block", "to": "missing", "toType": "block", "type": "悬空"},
                {"id": "e4", "from": "n2", "fromType": "block", "to": "n2", "toType": "block", "type": "自环"},
                {"id": "e1", "from": "n2", "fromType": "block", "to": "n1", "toType": "block", "type": "重复 id"},
                {"id": "e5", "from": "c1", "fromType": "chain", "to": "n5", "toType": "block",
                 "type": "组关联", "directed": True},
            ]},
        ]}
        result = thoughtmap.normalize(data)
        self.assertEqual([g["id"] for g in result["graphs"]], ["tg_a", "tg_b"])
        self.assertEqual(result["active"], "tg_a")
        graph = result["graphs"][1]
        self.assertEqual(graph["name"], "")
        self.assertEqual([b["id"] for b in graph["blocks"]], ["n1", "n2", "n3", "n4", "n5", "n6"])
        n1, n2, n3, n4, n5, n6 = graph["blocks"]
        self.assertEqual(n1["title"], "标题")
        self.assertEqual(n1["text"], "详细内容")
        self.assertEqual(n2["type"], "weird")
        self.assertEqual(n2["parent"], "")
        self.assertEqual(n2["collection"], "")
        # A setting block keeps its reference and supplement, but never its own title.
        self.assertEqual(n3["title"], "")
        self.assertEqual((n3["collection"], n3["recordId"]), ("characters", "ch_liu"))
        self.assertEqual(n3["text"], "补充")
        # Any record may sit inside any top-level block, not only a scene.
        self.assertEqual(n4["parent"], "")
        self.assertEqual(n6["parent"], "n1")
        self.assertEqual(n5["type"], "scene")
        # v2 horizontal anchors become individual block positions (top aligned).
        self.assertEqual((n1["x"], n1["y"]), (10.0, -32.0))
        self.assertEqual((n2["x"], n2["y"]), (250.0, -32.0))
        self.assertNotIn("x", graph["chains"][0])
        self.assertNotIn("y", graph["chains"][0])
        self.assertEqual(graph["chains"][0]["id"], "c1")
        self.assertEqual(graph["chains"][0]["blocks"], ["n1", "n2"])
        self.assertEqual([e["id"] for e in graph["edges"]], ["e1", "e5"])
        edge = graph["edges"][0]
        self.assertEqual((edge["type"], edge["directed"], edge["note"]), ("制约", False, "备注"))
        self.assertEqual({(edge["fromType"], edge["from"]), (edge["toType"], edge["to"])},
                         {("block", "n1"), ("block", "n2")})
        self.assertEqual((graph["edges"][1]["fromType"], graph["edges"][1]["from"]), ("chain", "c1"))
        # Top-level blocks that no chain claimed still get a chain.
        chain_blocks = {block_id for chain in graph["chains"] for block_id in chain["blocks"]}
        self.assertEqual(chain_blocks, {"n1", "n2", "n3", "n4", "n5"})

    def test_record_references_and_text_length(self):
        long_text = "细节" * 5000
        result = thoughtmap.normalize({"graphs": [{"id": "g", "blocks": [
            {"id": "n", "type": "record", "collection": "characters", "recordId": "ch_1", "text": long_text,
             "parent": ""},
            {"id": "s", "type": "scene", "title": "场景"},
            {"id": "child", "type": "record", "collection": "characters", "recordId": "ch_1", "parent": "s"},
        ], "chains": [{"id": "c", "blocks": ["n", "s"]}]}]})
        blocks = {block["id"]: block for block in result["graphs"][0]["blocks"]}
        self.assertEqual(len(blocks["n"]["text"]), 8000)
        self.assertEqual(blocks["child"]["parent"], "s")
        self.assertEqual(result["graphs"][0]["chains"][0]["blocks"], ["n", "s"])

    def test_any_top_level_block_holds_settings_and_custom_types(self):
        blocks = [
            {"id": "parent_event", "type": "event", "title": "事件"},
            {"id": "parent_custom", "type": "伏笔", "title": "自定义类型"},
            {"id": "parent_record", "type": "record", "collection": "characters", "recordId": "ch_1"},
            {"id": "child_event", "type": "record", "collection": "characters", "recordId": "ch_2",
             "parent": "parent_event"},
            {"id": "child_custom", "type": "record", "collection": "characters", "recordId": "ch_3",
             "parent": "parent_custom"},
            {"id": "child_record", "type": "record", "collection": "characters", "recordId": "ch_4",
             "parent": "parent_record"},
        ]
        result = thoughtmap.normalize({"graphs": [{"id": "g", "blocks": blocks,
            "chains": [{"id": "c", "blocks": ["parent_event", "parent_custom", "parent_record"]}]}]})
        by_id = {block["id"]: block for block in result["graphs"][0]["blocks"]}
        self.assertEqual(by_id["parent_custom"]["type"], "伏笔")
        self.assertEqual(by_id["child_event"]["parent"], "parent_event")
        self.assertEqual(by_id["child_custom"]["parent"], "parent_custom")
        self.assertEqual(by_id["child_record"]["parent"], "parent_record")
        self.assertEqual(result["graphs"][0]["chains"][0]["blocks"],
                         ["parent_event", "parent_custom", "parent_record"])

    def test_version_one_is_upgraded(self):
        result = thoughtmap.normalize({"graphs": [_legacy_graph()]})
        self.assertEqual(result["version"], 3)
        graph = result["graphs"][0]
        self.assertEqual([block["id"] for block in graph["blocks"]], ["tn_a", "tn_b"])
        self.assertEqual([block["type"] for block in graph["blocks"]], ["constraint", "hint"])
        self.assertEqual(graph["blocks"][0]["text"], "详细说明一")
        self.assertEqual([chain["id"] for chain in graph["chains"]], ["tc_tn_a", "tc_tn_b"])
        self.assertEqual((graph["blocks"][0]["x"], graph["blocks"][0]["y"]), (420.0, 300.0))
        self.assertEqual((graph["blocks"][1]["x"], graph["blocks"][1]["y"]), (660.0, 300.0))
        self.assertEqual([chain["blocks"] for chain in graph["chains"]], [["tn_a"], ["tn_b"]])
        edge = graph["edges"][0]
        self.assertEqual((edge["fromType"], edge["from"], edge["toType"], edge["to"]),
                         ("block", "tn_b", "block", "tn_a"))
        self.assertEqual(edge["type"], "提示")
        self.assertNotIn("nodes", graph)

    def test_v2_horizontal_groups_become_block_positions(self):
        result = thoughtmap.normalize({"version": 2, "graphs": [_graph()]})
        graph = result["graphs"][0]
        by_id = {block["id"]: block for block in graph["blocks"]}
        self.assertEqual((by_id["tb_scene"]["x"], by_id["tb_scene"]["y"]), (48.0, 68.0))
        self.assertEqual((by_id["tb_ev"]["x"], by_id["tb_ev"]["y"]), (288.0, 68.0))
        self.assertEqual((by_id["tb_note"]["x"], by_id["tb_note"]["y"]), (60.0, 268.0))
        self.assertEqual(result["version"], 3)

    def test_upgrade_is_idempotent(self):
        once = thoughtmap.normalize({"graphs": [_legacy_graph()]})
        twice = thoughtmap.normalize(once)
        self.assertEqual(once, twice)


class ThoughtHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        store.ensure_dirs()
        cls.httpd = server.serve(host="127.0.0.1", port=0)
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = "http://127.0.0.1:" + str(cls.httpd.server_address[1])

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join()

    def request(self, path, body=None, status=200):
        req = Request(self.base + path, data=None if body is None else json.dumps(body).encode(),
                      headers={"Content-Type": "application/json"})
        try:
            response = urlopen(req, timeout=15)
        except HTTPError as exc:
            response = exc
        with response:
            self.assertEqual(response.status, status)
            return json.load(response)

    def setUp(self):
        self.novel = self.request("/api/novels", {"title": self.id()}, status=201)["novel"]["id"]
        self.request("/api/novels/open", {"id": self.novel})

    def test_default_collection_is_present(self):
        state = self.request("/api/state")
        self.assertIn("thoughtmap", state["collections"])
        self.assertEqual(state["collections"]["thoughtmap"], {"version": 3, "active": "", "graphs": []})

    def test_save_normalize_and_reload(self):
        broken = {"active": "missing", "graphs": [_graph(), {
            "id": "tg_b", "name": "伏笔",
            "blocks": [{"id": "x", "type": "hint", "title": "伏笔", "text": "细节"}],
            "chains": [{"id": "cx", "blocks": ["x"], "x": 12, "y": 34}],
            "edges": [{"id": "e_ghost", "from": "x", "to": "nope", "type": "回收"}],
        }]}
        saved = self.request("/api/collections/thoughtmap", {"data": broken})
        data = saved["data"]
        self.assertEqual([g["id"] for g in data["graphs"]], ["tg_a", "tg_b"])
        self.assertEqual(data["active"], "tg_a")
        self.assertEqual(data["graphs"][1]["edges"], [])
        self.assertEqual(data["graphs"][0]["blocks"][2]["parent"], "tb_scene")
        self.assertEqual(data["graphs"][0]["chains"][0]["blocks"], ["tb_scene", "tb_ev"])
        self.assertEqual(data["graphs"][0]["edges"][0]["toType"], "chain")
        self.assertEqual(data["version"], 3)

        reloaded = self.request("/api/state")["collections"]["thoughtmap"]
        self.assertEqual(reloaded, data)
        direct = self.request("/api/collections/thoughtmap")
        self.assertEqual(direct["data"], data)
        path = Path(os.environ["NOVELHELPER_DATA"]) / "novels" / self.novel / "thoughtmap.json"
        self.assertTrue(path.is_file())
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), data)

    def test_version_one_saved_through_http(self):
        saved = self.request("/api/collections/thoughtmap", {"data": {"graphs": [_legacy_graph()]}})
        self.assertEqual(saved["data"]["version"], 3)
        graph = saved["data"]["graphs"][0]
        self.assertEqual([block["type"] for block in graph["blocks"]], ["constraint", "hint"])
        self.assertEqual(graph["chains"][0]["blocks"], ["tn_a"])

    def test_invalid_payload_is_rejected(self):
        self.request("/api/collections/thoughtmap", {"data": {"graphs": "bad"}}, status=400)

    def test_maps_are_per_novel_and_independent_of_networks(self):
        self.request("/api/collections/networks", {"data": {"graphs": [{"id": "mg_a", "name": "关系",
            "nodes": [{"id": "mn_a", "kind": "text", "title": "甲", "text": "", "x": 0, "y": 0}], "edges": []}]}})
        self.request("/api/collections/thoughtmap", {"data": {"graphs": [_graph()]}})
        state = self.request("/api/state")["collections"]
        self.assertEqual(len(state["thoughtmap"]["graphs"]), 1)
        self.assertEqual(len(state["networks"]["graphs"]), 1)
        # Inserting a setting into a thought map never adds a network node.
        self.assertEqual([node["id"] for node in state["networks"]["graphs"][0]["nodes"]], ["mn_a"])
        self.assertEqual(state["thoughtmap"]["graphs"][0]["blocks"][2]["collection"], "characters")
        self.assertEqual([node["kind"] for node in state["networks"]["graphs"][0]["nodes"]], ["text"])
        other = self.request("/api/novels", {"title": "第二部"}, status=201)["novel"]["id"]
        self.request("/api/novels/open", {"id": other})
        state = self.request("/api/state")["collections"]
        self.assertEqual(state["thoughtmap"]["graphs"], [])
        self.assertEqual(state["networks"]["graphs"], [])
        self.request("/api/novels/open", {"id": self.novel})
        self.assertEqual(len(self.request("/api/state")["collections"]["thoughtmap"]["graphs"]), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
