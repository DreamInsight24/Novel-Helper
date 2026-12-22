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

"""Novel-scoped mind maps: named graphs whose nodes are settings or text notes.

One novel may own many graphs. A node either points at an existing setting
record (``kind == "record"``: collection + recordId) or is a free-text
supplement (``kind == "text"``: title + text). Edges only reference node ids of
the same graph. A record may appear in several graphs, and each graph owns its
own copy of the node (position included).

The normalizer is structural only: it never checks whether a referenced record
still exists, so deleting a setting never silently destroys a drawn graph. The
front end shows a placeholder for missing records instead.
"""
from __future__ import annotations

import math
from .localization import t

VERSION = 1
MAX_GRAPHS = 400
MAX_NODES = 800
MAX_EDGES = 2400
NAME_LIMIT = 120
TYPE_LIMIT = 80
NOTE_LIMIT = 1000
TEXT_LIMIT = 4000
COLLECTION_LIMIT = 64
PAIR_LIMIT = 60
TEXT_KINDS = ('text', 'note')


def default() -> dict:
    return {"version": VERSION, "active": "", "graphs": []}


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
    node = {"id": node_id, "kind": kind,
            "x": _number(raw.get("x")), "y": _number(raw.get("y"))}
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
    # `center` 只是创建时的布局提示，不构成「这张关系网属于某人」的绑定，因此不落盘。
    return {"id": graph_id, "name": _text(raw.get("name"), NAME_LIMIT),
            "nodes": nodes, "edges": edges}


def normalize(data) -> dict:
    """Return a structurally valid mind-map store; malformed parts are dropped."""
    if data is None:
        return default()
    if not isinstance(data, dict) or not isinstance(data.get("graphs", []), list):
        raise ValueError(t("mind.invalid_data"))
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
    return {"version": VERSION, "active": active, "graphs": graphs}
