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

"""Novel-scoped thought maps: macro story-level constraints and hints.

A thought map is a whole-story planning canvas that is deliberately separate
from the relationship networks (``networks.py``): it stores no record
references, its nodes carry long-form detail instead of a link to a setting,
and each novel may keep several named maps (for example "主线", "伏笔").
Node kinds are ``constraint`` (约束), ``hint`` (提示) and ``note`` (补充).
"""
from __future__ import annotations

import math
from .localization import t

VERSION = 1
MAX_GRAPHS = 200
MAX_NODES = 600
MAX_EDGES = 1800
NAME_LIMIT = 120
TITLE_LIMIT = 160
DETAIL_LIMIT = 8000
TYPE_LIMIT = 80
NOTE_LIMIT = 2000
KINDS = ('constraint', 'hint', 'note')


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
    kind = _text(raw.get("kind"), 16)
    return {"id": node_id, "kind": kind if kind in KINDS else "note",
            "title": _text(raw.get("title"), TITLE_LIMIT),
            "detail": _text(raw.get("detail"), DETAIL_LIMIT),
            "x": _number(raw.get("x")), "y": _number(raw.get("y"))}


def _edge(raw, node_ids: set[str]) -> dict | None:
    if not isinstance(raw, dict):
        return None
    edge_id = _text(raw.get("id"), 80)
    source, target = _text(raw.get("from"), 80), _text(raw.get("to"), 80)
    if not edge_id or not source or not target or source == target:
        return None
    if source not in node_ids or target not in node_ids:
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
    """Return a structurally valid thought-map store; malformed parts are dropped."""
    if data is None:
        return default()
    if not isinstance(data, dict) or not isinstance(data.get("graphs", []), list):
        raise ValueError(t("thought.invalid_data"))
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
