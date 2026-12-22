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

"""Novel-scoped relationship networks: named graphs whose nodes are settings or notes.

One novel may own many networks. A node either points at an existing setting
record (``kind == "record"``: collection + recordId) or is a free-text
supplement (``kind == "text"``: title + text). Edges only reference node ids of
the same network. A record may appear in several networks, and each network owns
its own copy of the node (position included).

``relations.json`` is the retired single-graph relationship store. The first
time a novel is opened, its edges are converted into one ordinary network
(``migrate_relations``) so nobody loses their links; the flag
``relations_migrated`` keeps that from happening twice, even if the user later
deletes the migrated network.

The normalizer is structural only: it never checks whether a referenced record
still exists, so deleting a setting never silently destroys a drawn network.
The front end shows a placeholder for missing records instead.
"""
from __future__ import annotations

import hashlib
import json
import math
from .localization import t
from .relations import catalog as relation_catalog, normalize as normalize_relations, ref_key

VERSION = 1
MAX_GRAPHS = 400
MAX_NODES = 800
MAX_EDGES = 2400
NAME_LIMIT = 120
TYPE_LIMIT = 80
NOTE_LIMIT = 1000
TEXT_LIMIT = 4000
COLLECTION_LIMIT = 64
TEXT_KINDS = ('text', 'note')
CANVAS_CENTER = (500.0, 310.0)
GRID_X = 220.0
GRID_Y = 170.0


def default() -> dict:
    return {"version": VERSION, "active": "", "relations_migrated": False, "graphs": []}


def _text(value, limit: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        value = str(value)
    return value.strip()[:limit]


def _number(value, fallback: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(number):
        return fallback
    return max(-100000.0, min(100000.0, round(number, 2)))


def _node(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    node_id = _text(raw.get("id"), 80)
    if not node_id:
        return None
    kind = "text" if _text(raw.get("kind"), 16) in TEXT_KINDS else "record"
    node = {"id": node_id, "kind": kind, "x": _number(raw.get("x")), "y": _number(raw.get("y"))}
    if kind == "text":
        node["title"] = _text(raw.get("title"), NAME_LIMIT)
        node["text"] = _text(raw.get("text"), TEXT_LIMIT)
    else:
        node["collection"] = _text(raw.get("collection"), COLLECTION_LIMIT)
        node["recordId"] = _text(raw.get("recordId") or raw.get("record"), 120)
        note = _text(raw.get("note"), NOTE_LIMIT)
        if note:
            node["note"] = note
    return node


def _edge(raw, node_ids: set[str]) -> dict | None:
    if not isinstance(raw, dict):
        return None
    edge_id = _text(raw.get("id"), 80)
    source = _text(raw.get("from"), 80)
    target = _text(raw.get("to"), 80)
    if not edge_id or not source or not target:
        return None
    if source == target or source not in node_ids or target not in node_ids:
        return None
    directed = raw.get("directed", True) is not False
    if not directed and target < source:
        source, target = target, source
    return {"id": edge_id, "from": source, "to": target,
            "type": _text(raw.get("type"), TYPE_LIMIT),
            "directed": directed, "note": _text(raw.get("note"), NOTE_LIMIT)}


def _graph(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    graph_id = _text(raw.get("id"), 80)
    if not graph_id:
        return None
    nodes, node_ids = [], set()
    for item in raw.get("nodes") or []:
        node = _node(item)
        if not node or node["id"] in node_ids:
            continue
        node_ids.add(node["id"])
        nodes.append(node)
        if len(nodes) >= MAX_NODES:
            break
    edges, edge_ids, seen = [], set(), set()
    for item in raw.get("edges") or []:
        edge = _edge(item, node_ids)
        if not edge or edge["id"] in edge_ids:
            continue
        signature = (edge["from"], edge["to"], edge["type"], edge["directed"])
        if signature in seen:
            continue
        seen.add(signature)
        edge_ids.add(edge["id"])
        edges.append(edge)
        if len(edges) >= MAX_EDGES:
            break
    return {"id": graph_id, "name": _text(raw.get("name"), NAME_LIMIT),
            "nodes": nodes, "edges": edges}


def normalize(data) -> dict:
    """Return a structurally valid relationship-network store; malformed parts are dropped."""
    if data is None:
        return default()
    if not isinstance(data, dict) or not isinstance(data.get("graphs", []), list):
        raise ValueError(t("net.invalid_data"))
    graphs, ids = [], set()
    for item in data.get("graphs") or []:
        graph = _graph(item)
        if not graph or graph["id"] in ids:
            continue
        ids.add(graph["id"])
        graphs.append(graph)
        if len(graphs) >= MAX_GRAPHS:
            break
    active = _text(data.get("active"), 80)
    if active not in ids:
        active = graphs[0]["id"] if graphs else ""
    return {"version": VERSION, "active": active,
            "relations_migrated": data.get("relations_migrated") is True, "graphs": graphs}


def _node_id(ref) -> str:
    return "mn_" + hashlib.sha1(repr(ref).encode("utf-8")).hexdigest()[:12]


def migrate_relations(data: dict, db: dict) -> dict:
    """Convert the retired relations store into one ordinary network, once."""
    result = normalize(data)
    if result["relations_migrated"]:
        return result
    edges = normalize_relations(db.get("relations") or {}, db)["items"]
    result["relations_migrated"] = True
    if not edges:
        return result
    refs: list[tuple] = []
    for edge in edges:
        for ref in (ref_key(edge["source"]), ref_key(edge["target"])):
            if ref not in refs:
                refs.append(ref)
    columns = max(1, math.ceil(math.sqrt(len(refs))))
    rows = max(1, math.ceil(len(refs) / columns))
    nodes = []
    for index, ref in enumerate(refs):
        column, row = index % columns, index // columns
        nodes.append({"id": _node_id(ref), "kind": "record",
                      "collection": ref[0], "recordId": ref[1],
                      "x": round(CANVAS_CENTER[0] + (column - (columns - 1) / 2) * GRID_X, 2),
                      "y": round(CANVAS_CENTER[1] + (row - (rows - 1) / 2) * GRID_Y, 2)})
    converted, seen = [], set()
    for edge in edges:
        source, target = _node_id(ref_key(edge["source"])), _node_id(ref_key(edge["target"]))
        edge_id = str(edge.get("id") or "me_" + hashlib.sha1(
            repr((source, target, edge.get("type"))).encode("utf-8")).hexdigest()[:12])
        if edge_id in seen:
            continue
        seen.add(edge_id)
        converted.append({"id": edge_id, "from": source, "to": target,
                          "type": edge.get("type", ""), "directed": edge.get("directed", True) is not False,
                          "note": edge.get("note", "")})
    graph = {"id": "mg_" + hashlib.sha1(
        repr(sorted(refs)).encode("utf-8")).hexdigest()[:12],
        "name": t("net.migrated_name"), "nodes": nodes, "edges": converted}
    if not any(item["id"] == graph["id"] for item in result["graphs"]):
        result["graphs"].insert(0, graph)
    result["active"] = graph["id"]
    # 通过一次 normalize 收口（无向边的端点顺序等），保证重复调用结果稳定。
    return normalize(result)


def node_title(node: dict, db: dict) -> str:
    """Display title for a node: record name, text title, or the record id as last resort."""
    if node.get("kind") == "text":
        return str(node.get("title") or "")
    ref = (node.get("collection") or "", node.get("recordId") or "")
    record = relation_catalog(db).get(ref)
    if record:
        return str(record.get("name") or record.get("title") or ref[1])
    return ref[1]


def record_links(db: dict, collection: str, record_id: str) -> list[dict]:
    """Every link a record has inside each relationship network that contains it.

    Returns ``[{"graph": name, "links": [{"arrow": "→"|"←"|"↔", "label": str,
    "type": str, "note": str}]}]``; graphs without links are skipped.
    """
    store = normalize(db.get("networks") or {})
    current = (collection, record_id)
    catalog = relation_catalog(db)
    out = []
    for graph in store["graphs"]:
        by_id = {node["id"]: node for node in graph["nodes"]}
        for node in graph["nodes"]:
            if node.get("kind") == "text":
                continue
            if (node.get("collection"), node.get("recordId")) != current:
                continue
            links = []
            for edge in graph["edges"]:
                if edge["from"] == node["id"]:
                    other_id, outgoing = edge["to"], True
                elif edge["to"] == node["id"]:
                    other_id, outgoing = edge["from"], False
                else:
                    continue
                other = by_id.get(other_id)
                if not other:
                    continue
                label = node_title(other, db) or other_id
                arrow = "↔" if edge["directed"] is False else ("→" if outgoing else "←")
                links.append({"arrow": arrow, "label": label, "type": edge.get("type", ""),
                              "note": edge.get("note", "")})
            if links:
                out.append({"graph": graph["name"] or graph["id"], "links": links})
    return out


def read_legacy_mindmap(path) -> dict | None:
    """Adopt networks created by the unreleased ``mindmap.json`` dev build, if any."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(raw, dict) or not raw.get("graphs"):
        return None
    try:
        return normalize(raw)
    except ValueError:
        return None
