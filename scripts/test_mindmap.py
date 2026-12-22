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

"""Mind maps: several named graphs per novel, nodes from settings or free text.

Checks the collection contract over HTTP: default value, structural normalization,
persistence and per-novel isolation, and that deleting a setting never destroys a
drawn graph (the node stays as a reference so the front end can show a placeholder).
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

# Paths are fixed when novelhelper.store is imported, so isolate before importing anything.
_RUNTIME = tempfile.TemporaryDirectory(prefix="novelhelper_mindmap_")
os.environ["NOVELHELPER_HOME"] = _RUNTIME.name
os.environ["NOVELHELPER_DATA"] = str(Path(_RUNTIME.name) / "data")

from novelhelper import mindmap, server, store  # noqa: E402


def tearDownModule():
    _RUNTIME.cleanup()


def _graph(graph_id="mg_a"):
    return {
        "id": graph_id, "name": "柳如烟的朋友圈",
        "nodes": [
            {"id": "mn_a", "kind": "record", "collection": "characters", "recordId": "ch_a", "x": 120, "y": 80},
            {"id": "mn_b", "kind": "text", "title": "朋友 A", "text": "没有独立设定的朋友。", "x": 380, "y": 120},
        ],
        "edges": [
            {"id": "me_a", "from": "mn_a", "to": "mn_b", "type": "朋友", "directed": True, "note": ""},
        ],
    }


class NormalizeTests(unittest.TestCase):
    def test_default_and_invalid(self):
        self.assertEqual(mindmap.normalize(None), {"version": 1, "active": "", "graphs": []})
        self.assertEqual(mindmap.normalize(dict(mindmap.default())), mindmap.default())
        with self.assertRaises(ValueError):
            mindmap.normalize({"graphs": "bad"})

    def test_structural_cleanup(self):
        data = {"graphs": [
            _graph(),
            {"id": "mg_a", "name": "重复 id", "nodes": [], "edges": []},
            {"name": "没有 id"},
            {"id": "mg_b", "name": "  ", "nodes": [
                {"id": "n1", "kind": "text", "title": "  标题  ", "text": "说明"},
                {"id": "n1", "kind": "text", "title": "duplicate id"},
                {"id": "n2", "kind": "record", "collection": "characters", "recordId": "ch_b", "x": "12.5", "y": float("nan")},
                {"kind": "text", "title": "no id"},
            ], "edges": [
                {"id": "e1", "from": "n1", "to": "n2", "type": " 认识 ", "directed": False, "note": "  备注 "},
                {"id": "e2", "from": "n1", "to": "n2", "type": "认识", "directed": False},
                {"id": "e3", "from": "n1", "to": "n9", "type": "悬空"},
                {"id": "e4", "from": "n2", "to": "n2", "type": "自环"},
                {"id": "e1", "from": "n2", "to": "n1", "type": "重复 id"},
            ]},
        ]}
        result = mindmap.normalize(data)
        self.assertEqual([g["id"] for g in result["graphs"]], ["mg_a", "mg_b"])
        self.assertEqual(result["active"], "mg_a")
        graph = result["graphs"][1]
        self.assertEqual(graph["name"], "")
        self.assertEqual([n["id"] for n in graph["nodes"]], ["n1", "n2"])
        self.assertEqual(graph["nodes"][0]["title"], "标题")
        self.assertEqual(graph["nodes"][1]["x"], 12.5)
        self.assertEqual(graph["nodes"][1]["y"], 0.0)
        # 悬空与自环被丢掉；同一个无向关系只按端点排序保存一次。
        self.assertEqual([e["id"] for e in graph["edges"]], ["e1"])
        edge = graph["edges"][0]
        self.assertEqual((edge["from"], edge["to"]), ("n1", "n2"))
        self.assertEqual(edge["type"], "认识")
        self.assertFalse(edge["directed"])
        self.assertEqual(edge["note"], "备注")
        self.assertNotIn("center", graph)

    def test_record_reference_is_not_validated(self):
        # 引用一个不存在的设定也保留：删掉设定后图不该塌掉，前端显示占位节点。
        graph = mindmap.normalize({"graphs": [{"id": "g", "nodes": [
            {"id": "n", "kind": "record", "collection": "characters", "recordId": "gone"}]}]})
        node = graph["graphs"][0]["nodes"][0]
        self.assertEqual((node["kind"], node["collection"], node["recordId"]), ("record", "characters", "gone"))


class MindmapHttpTests(unittest.TestCase):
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
        self.assertIn("mindmap", state["collections"])
        self.assertEqual(state["collections"]["mindmap"], {"version": 1, "active": "", "graphs": []})

    def test_save_normalize_and_reload(self):
        broken = {"active": "missing", "graphs": [_graph(), {
            "id": "mg_b", "name": "柳如烟的同事们",
            "nodes": [{"id": "x", "kind": "text", "title": "同事 B", "text": "只有文字补充"}],
            "edges": [{"id": "e_ghost", "from": "x", "to": "nope", "type": "同事"}],
        }]}
        saved = self.request("/api/collections/mindmap", {"data": broken})
        data = saved["data"]
        self.assertEqual([g["id"] for g in data["graphs"]], ["mg_a", "mg_b"])
        self.assertEqual(data["active"], "mg_a")
        self.assertEqual(data["graphs"][1]["edges"], [])
        self.assertEqual(data["graphs"][0]["name"], "柳如烟的朋友圈")

        reloaded = self.request("/api/state")["collections"]["mindmap"]
        self.assertEqual(reloaded, data)
        direct = self.request("/api/collections/mindmap")
        self.assertEqual(direct["data"], data)
        # 落盘文件与接口一致，并且每个作品各存一份。
        path = Path(os.environ["NOVELHELPER_DATA"]) / "novels" / self.novel / "mindmap.json"
        self.assertTrue(path.is_file())
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), data)

    def test_invalid_payload_is_rejected(self):
        self.request("/api/collections/mindmap", {"data": {"graphs": "bad"}}, status=400)

    def test_graphs_survive_record_deletion_and_stay_per_novel(self):
        self.request("/api/collections/characters", {"data": {"items": [
            {"id": "ch_a", "name": "柳如烟"}, {"id": "ch_b", "name": "朋友 A"}]}})
        self.request("/api/collections/mindmap", {"data": {"graphs": [_graph()]}})

        # 删掉被引用的设定：节点与连线都留着（占位），不让图静默塌掉。
        self.request("/api/collections/characters", {"data": {"items": [{"id": "ch_b", "name": "朋友 A"}]}})
        state = self.request("/api/state")["collections"]
        self.assertEqual(state["characters"]["items"][0]["id"], "ch_b")
        self.assertEqual(len(state["mindmap"]["graphs"][0]["nodes"]), 2)
        self.assertEqual(len(state["mindmap"]["graphs"][0]["edges"]), 1)

        # 另一部作品从空白开始；切回来关系网还在。
        other = self.request("/api/novels", {"title": "第二部"}, status=201)["novel"]["id"]
        self.request("/api/novels/open", {"id": other})
        self.assertEqual(self.request("/api/state")["collections"]["mindmap"]["graphs"], [])
        self.request("/api/novels/open", {"id": self.novel})
        self.assertEqual(len(self.request("/api/state")["collections"]["mindmap"]["graphs"]), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
