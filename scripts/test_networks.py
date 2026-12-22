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

"""Relationship networks: several named graphs per novel, nodes from settings or free text.

Checks the collection contract over HTTP plus the one-time migration of the
retired single-graph relations store into an ordinary network.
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
_RUNTIME = tempfile.TemporaryDirectory(prefix="novelhelper_networks_")
os.environ["NOVELHELPER_HOME"] = _RUNTIME.name
os.environ["NOVELHELPER_DATA"] = str(Path(_RUNTIME.name) / "data")

from novelhelper import networks, server, store  # noqa: E402
from novelhelper.localization import t  # noqa: E402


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
        self.assertEqual(networks.normalize(None),
                         {"version": 1, "active": "", "relations_migrated": False, "graphs": []})
        self.assertEqual(networks.normalize(dict(networks.default())), networks.default())
        with self.assertRaises(ValueError):
            networks.normalize({"graphs": "bad"})

    def test_structural_cleanup(self):
        data = {"relations_migrated": True, "graphs": [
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
        result = networks.normalize(data)
        self.assertEqual([g["id"] for g in result["graphs"]], ["mg_a", "mg_b"])
        self.assertEqual(result["active"], "mg_a")
        self.assertTrue(result["relations_migrated"])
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
        graph = networks.normalize({"graphs": [{"id": "g", "nodes": [
            {"id": "n", "kind": "record", "collection": "characters", "recordId": "gone"}]}]})
        node = graph["graphs"][0]["nodes"][0]
        self.assertEqual((node["kind"], node["collection"], node["recordId"]), ("record", "characters", "gone"))


class MigrationTests(unittest.TestCase):
    def _db(self):
        return {
            "characters": {"items": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]},
            "relations": {"initialized": True, "items": [
                {"id": "r1", "source": {"collection": "characters", "id": "a"},
                 "target": {"collection": "characters", "id": "b"}, "type": "朋友", "note": "备注", "directed": False}]},
        }

    def test_relations_become_one_network_once(self):
        db = self._db()
        result = networks.migrate_relations(networks.default(), db)
        self.assertTrue(result["relations_migrated"])
        self.assertEqual(len(result["graphs"]), 1)
        graph = result["graphs"][0]
        self.assertEqual(graph["name"], t("net.migrated_name"))
        self.assertEqual(len(graph["nodes"]), 2)
        self.assertEqual(len(graph["edges"]), 1)
        nodes = {node["recordId"]: node for node in graph["nodes"]}
        self.assertEqual(set(nodes), {"a", "b"})
        self.assertEqual({graph["edges"][0]["from"], graph["edges"][0]["to"]},
                         {nodes["a"]["id"], nodes["b"]["id"]})
        self.assertEqual(graph["edges"][0]["type"], "朋友")
        self.assertFalse(graph["edges"][0]["directed"])
        self.assertTrue(all(isinstance(node["x"], (int, float)) for node in graph["nodes"]))
        self.assertEqual(result["active"], graph["id"])

        # 第二次不会再迁一遍；迁移之后旧 relations 再变也不影响新关系网。
        again = networks.migrate_relations(result, db)
        self.assertEqual(again, result)
        db["relations"]["items"].append({"id": "r2", "source": {"collection": "characters", "id": "a"},
                                         "target": {"collection": "characters", "id": "b"},
                                         "type": "同事", "note": "", "directed": True})
        self.assertEqual(len(networks.migrate_relations(result, db)["graphs"]), 1)

    def test_no_relations_marks_migrated_without_empty_graph(self):
        result = networks.migrate_relations(networks.default(), {"relations": {"initialized": True, "items": []}})
        self.assertTrue(result["relations_migrated"])
        self.assertEqual(result["graphs"], [])

    def test_record_links_for_context(self):
        db = {
            "characters": {"items": [{"id": "a", "name": "柳如烟"}, {"id": "b", "name": "林霜"}]},
            "networks": {"version": 1, "active": "g", "relations_migrated": True, "graphs": [{
                "id": "g", "name": "朋友圈",
                "nodes": [
                    {"id": "n1", "kind": "record", "collection": "characters", "recordId": "a", "x": 0, "y": 0},
                    {"id": "n2", "kind": "record", "collection": "characters", "recordId": "b", "x": 100, "y": 0},
                    {"id": "n3", "kind": "text", "title": "朋友A", "text": "", "x": 200, "y": 0}],
                "edges": [
                    {"id": "e1", "from": "n1", "to": "n2", "type": "朋友", "directed": True, "note": ""},
                    {"id": "e2", "from": "n2", "to": "n3", "type": "认识", "directed": False, "note": ""}]}]},
        }
        links = networks.record_links(db, "characters", "a")
        self.assertEqual(len(links), 1)
        self.assertEqual(links[0]["graph"], "朋友圈")
        self.assertEqual(links[0]["links"][0]["arrow"], "→")
        self.assertEqual(links[0]["links"][0]["label"], "林霜")
        self.assertEqual(links[0]["links"][0]["type"], "朋友")
        # 文字补充也可以成为另一端；没有直接连线的条目返回空列表。
        b_links = networks.record_links(db, "characters", "b")
        self.assertEqual({link["label"] for link in b_links[0]["links"]}, {"柳如烟", "朋友A"})
        self.assertEqual(networks.record_links(db, "characters", "missing"), [])


class NetworksHttpTests(unittest.TestCase):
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
        self.assertIn("networks", state["collections"])
        self.assertIn("thoughtmap", state["collections"])
        self.assertEqual(state["collections"]["networks"]["graphs"], [])
        self.assertTrue(state["collections"]["networks"]["relations_migrated"])

    def test_save_normalize_and_reload(self):
        broken = {"active": "missing", "graphs": [_graph(), {
            "id": "mg_b", "name": "柳如烟的同事们",
            "nodes": [{"id": "x", "kind": "text", "title": "同事 B", "text": "只有文字补充"}],
            "edges": [{"id": "e_ghost", "from": "x", "to": "nope", "type": "同事"}],
        }]}
        saved = self.request("/api/collections/networks", {"data": broken})
        data = saved["data"]
        self.assertEqual([g["id"] for g in data["graphs"]], ["mg_a", "mg_b"])
        self.assertEqual(data["active"], "mg_a")
        self.assertEqual(data["graphs"][1]["edges"], [])
        self.assertEqual(data["graphs"][0]["name"], "柳如烟的朋友圈")

        reloaded = self.request("/api/state")["collections"]["networks"]
        self.assertTrue(reloaded["relations_migrated"], "第一次读取后标记旧关系已迁移")
        self.assertEqual(reloaded["active"], data["active"])
        self.assertEqual(reloaded["graphs"], data["graphs"])
        direct = self.request("/api/collections/networks")
        self.assertEqual(direct["data"], reloaded)
        path = Path(os.environ["NOVELHELPER_DATA"]) / "novels" / self.novel / "networks.json"
        self.assertTrue(path.is_file())
        self.assertEqual(json.loads(path.read_text(encoding="utf-8")), reloaded)

    def test_invalid_payload_is_rejected(self):
        self.request("/api/collections/networks", {"data": {"graphs": "bad"}}, status=400)

    def test_legacy_relations_migrate_on_first_open(self):
        self.request("/api/collections/characters", {"data": {"items": [
            {"id": "ch_a", "name": "柳如烟"}, {"id": "ch_b", "name": "林霜"}]}})
        store.save("relations", {"initialized": True, "items": [{
            "id": "rel_old", "source": {"collection": "characters", "id": "ch_a"},
            "target": {"collection": "characters", "id": "ch_b"},
            "type": "朋友", "directed": True, "note": "旧数据"}]})
        store.save("networks", store.default_for("networks"))
        state = self.request("/api/state")["collections"]
        maps = state["networks"]
        self.assertTrue(maps["relations_migrated"])
        self.assertEqual(len(maps["graphs"]), 1)
        migrated = maps["graphs"][0]
        self.assertEqual(migrated["name"], t("net.migrated_name"))
        self.assertEqual(len(migrated["nodes"]), 2)
        self.assertEqual(len(migrated["edges"]), 1)
        self.assertEqual({node["recordId"] for node in migrated["nodes"]}, {"ch_a", "ch_b"})
        self.assertEqual(migrated["edges"][0]["note"], "旧数据")

    def test_legacy_mindmap_file_is_adopted(self):
        data_dir = Path(os.environ["NOVELHELPER_DATA"]) / "novels" / self.novel
        (data_dir / "mindmap.json").write_text(json.dumps({
            "version": 1, "active": "mg_legacy", "graphs": [_graph("mg_legacy")]}, ensure_ascii=False),
            encoding="utf-8")
        maps = self.request("/api/state")["collections"]["networks"]
        self.assertEqual([g["id"] for g in maps["graphs"]], ["mg_legacy"])
        self.assertTrue((data_dir / "networks.json").is_file())

    def test_graphs_survive_record_deletion_and_stay_per_novel(self):
        self.request("/api/collections/characters", {"data": {"items": [
            {"id": "ch_a", "name": "柳如烟"}, {"id": "ch_b", "name": "朋友 A"}]}})
        self.request("/api/collections/networks", {"data": {"graphs": [_graph()]}})

        # 删掉被引用的设定：节点与连线都留着（占位），不让图静默塌掉。
        self.request("/api/collections/characters", {"data": {"items": [{"id": "ch_b", "name": "朋友 A"}]}})
        state = self.request("/api/state")["collections"]
        self.assertEqual(state["characters"]["items"][0]["id"], "ch_b")
        self.assertEqual(len(state["networks"]["graphs"][0]["nodes"]), 2)
        self.assertEqual(len(state["networks"]["graphs"][0]["edges"]), 1)

        # 另一部作品从空白开始；切回来关系网还在。
        other = self.request("/api/novels", {"title": "第二部"}, status=201)["novel"]["id"]
        self.request("/api/novels/open", {"id": other})
        self.assertEqual(self.request("/api/state")["collections"]["networks"]["graphs"], [])
        self.request("/api/novels/open", {"id": self.novel})
        self.assertEqual(len(self.request("/api/state")["collections"]["networks"]["graphs"]), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
