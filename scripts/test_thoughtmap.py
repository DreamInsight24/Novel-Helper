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

"""Thought maps: several named story-level maps per novel with detailed cards.

Independent from the relationship networks: no record references, long-form
detail on every node, and its own collection (``thoughtmap.json``).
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
        "nodes": [
            {"id": "tn_a", "kind": "constraint", "title": "第三幕前失去药堂", "detail": "主角必须在第三幕前失去药堂，\n否则结局的转折不成立。", "x": 420, "y": 300},
            {"id": "tn_b", "kind": "hint", "title": "药方里少一味", "detail": "提前埋下药方，作为后面失去药堂的提示。", "x": 660, "y": 300},
        ],
        "edges": [
            {"id": "te_a", "from": "tn_b", "to": "tn_a", "type": "提示", "directed": True, "note": ""},
        ],
    }


class ThoughtNormalizeTests(unittest.TestCase):
    def test_default_and_invalid(self):
        self.assertEqual(thoughtmap.normalize(None), {"version": 1, "active": "", "graphs": []})
        self.assertEqual(thoughtmap.normalize(dict(thoughtmap.default())), thoughtmap.default())
        with self.assertRaises(ValueError):
            thoughtmap.normalize({"graphs": "bad"})

    def test_structural_cleanup(self):
        data = {"graphs": [
            _graph(),
            {"id": "tg_a", "name": "重复 id"},
            {"name": "没有 id"},
            {"id": "tg_b", "name": "  ", "nodes": [
                {"id": "n1", "kind": "constraint", "title": " 标题 ", "detail": " 详细内容 "},
                {"id": "n1", "kind": "hint", "title": "duplicate"},
                {"id": "n2", "kind": "weird", "title": "未知类型", "x": "12.5", "y": float("nan")},
                {"title": "no id"},
            ], "edges": [
                {"id": "e1", "from": "n1", "to": "n2", "type": " 制约 ", "directed": False, "note": " 备注 "},
                {"id": "e2", "from": "n1", "to": "n2", "type": "制约", "directed": False},
                {"id": "e3", "from": "n1", "to": "missing", "type": "悬空"},
                {"id": "e4", "from": "n2", "to": "n2", "type": "自环"},
                {"id": "e1", "from": "n2", "to": "n1", "type": "重复 id"},
            ]},
        ]}
        result = thoughtmap.normalize(data)
        self.assertEqual([g["id"] for g in result["graphs"]], ["tg_a", "tg_b"])
        self.assertEqual(result["active"], "tg_a")
        graph = result["graphs"][1]
        self.assertEqual(graph["name"], "")
        self.assertEqual([n["id"] for n in graph["nodes"]], ["n1", "n2"])
        self.assertEqual(graph["nodes"][0]["title"], "标题")
        self.assertEqual(graph["nodes"][0]["detail"], "详细内容")
        self.assertEqual(graph["nodes"][1]["kind"], "note")
        self.assertEqual(graph["nodes"][1]["x"], 12.5)
        self.assertEqual(graph["nodes"][1]["y"], 0.0)
        self.assertEqual([e["id"] for e in graph["edges"]], ["e1"])
        edge = graph["edges"][0]
        self.assertEqual((edge["from"], edge["to"]), ("n1", "n2"))
        self.assertEqual((edge["type"], edge["directed"], edge["note"]), ("制约", False, "备注"))

    def test_detail_is_kept(self):
        long_text = "细节" * 2000
        result = thoughtmap.normalize({"graphs": [{"id": "g", "nodes": [
            {"id": "n", "kind": "hint", "title": "标题", "detail": long_text}]}]})
        self.assertEqual(len(result["graphs"][0]["nodes"][0]["detail"]), 4000)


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
        self.assertEqual(state["collections"]["thoughtmap"], {"version": 1, "active": "", "graphs": []})

    def test_save_normalize_and_reload(self):
        broken = {"active": "missing", "graphs": [_graph(), {
            "id": "tg_b", "name": "伏笔",
            "nodes": [{"id": "x", "kind": "hint", "title": "伏笔", "detail": "细节"}],
            "edges": [{"id": "e_ghost", "from": "x", "to": "nope", "type": "回收"}],
        }]}
        saved = self.request("/api/collections/thoughtmap", {"data": broken})
        data = saved["data"]
        self.assertEqual([g["id"] for g in data["graphs"]], ["tg_a", "tg_b"])
        self.assertEqual(data["active"], "tg_a")
        self.assertEqual(data["graphs"][1]["edges"], [])
        self.assertEqual(data["graphs"][0]["nodes"][0]["detail"].count("\n"), 1)
        self.assertEqual(data["graphs"][0]["nodes"][0]["kind"], "constraint")

        reloaded = self.request("/api/state")["collections"]["thoughtmap"]
        self.assertEqual(reloaded, data)
        direct = self.request("/api/collections/thoughtmap")
        self.assertEqual(direct["data"], data)
        path = Path(os.environ["NOVELHELPER_DATA"]) / "novels" / self.novel / "thoughtmap.json"
        self.assertTrue(path.is_file())
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), data)

    def test_invalid_payload_is_rejected(self):
        self.request("/api/collections/thoughtmap", {"data": {"graphs": "bad"}}, status=400)

    def test_maps_are_per_novel_and_independent_of_networks(self):
        self.request("/api/collections/networks", {"data": {"graphs": [_graph()]}})
        self.request("/api/collections/thoughtmap", {"data": {"graphs": [_graph()]}})
        state = self.request("/api/state")["collections"]
        self.assertEqual(len(state["thoughtmap"]["graphs"]), 1)
        self.assertEqual(len(state["networks"]["graphs"]), 1)
        other = self.request("/api/novels", {"title": "第二部"}, status=201)["novel"]["id"]
        self.request("/api/novels/open", {"id": other})
        state = self.request("/api/state")["collections"]
        self.assertEqual(state["thoughtmap"]["graphs"], [])
        self.assertEqual(state["networks"]["graphs"], [])
        self.request("/api/novels/open", {"id": self.novel})
        self.assertEqual(len(self.request("/api/state")["collections"]["thoughtmap"]["graphs"]), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
