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

"""Novel-scoped thought maps: horizontal, Scratch-like puzzle blocks.

A thought map is a story-planning board made of horizontal "chains" (block
groups) laid out from left to right.  The block types are ``event`` (事件),
``scene`` (场景), ``record`` (设定条目), ``constraint`` (约束), ``hint``
(提示) and ``note`` (补充).  A record block points at a setting collection
and record id and carries only the author's supplementary text; its title and
category stay with the setting.  A scene block may contain record blocks
(``parent`` = the scene block id) — for example a scene with several
characters in it.  The link is one-way and completely separate from the
relationship networks (``networks.py``): inserting a setting here never
touches ``networks.json`` and the other direction is also true.

Blocks in a chain follow ``chains[].blocks`` order.  Free-standing
associations between blocks and/or whole chains live in ``edges`` with
explicit endpoint types (``block`` or ``chain``).  Version 1 (free cards with
``nodes`` and ``detail``) is upgraded on read: every card becomes a one-block
chain and old edges become block-to-block associations.
"""
from __future__ import annotations

import math
from .localization import t

VERSION = 2
MAX_GRAPHS = 200
MAX_BLOCKS = 800
MAX_CHAINS = 400
MAX_EDGES = 2400
NAME_LIMIT = 120
TITLE_LIMIT = 160
TEXT_LIMIT = 8000
TYPE_LIMIT = 80
NOTE_LIMIT = 2000
BLOCK_TYPES = ('event', 'scene', 'record', 'constraint', 'hint', 'note')
ENDPOINT_TYPES = ('block', 'chain')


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


def _block(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    block_id = _text(raw.get("id"), 80)
    if not block_id:
        return None
    kind = _text(raw.get("type"), 16)
    if kind not in BLOCK_TYPES:
        kind = "note"
    block = {"id": block_id, "type": kind,
             "title": _text(raw.get("title"), TITLE_LIMIT),
             "text": _text(raw.get("text"), TEXT_LIMIT),
             "collection": "", "recordId": "", "parent": ""}
    if kind == "record":
        # The heading belongs to the setting; only the supplement is local.
        block["title"] = ""
        block["text"] = _text(raw.get("text"), TEXT_LIMIT)
        block["collection"] = _text(raw.get("collection"), 80)
        block["recordId"] = _text(raw.get("recordId"), 120)
        block["parent"] = _text(raw.get("parent"), 80)
    return block


def _chain(raw, blocks_by_id: dict, used: set) -> dict | None:
    if not isinstance(raw, dict):
        return None
    chain_id = _text(raw.get("id"), 80)
    if not chain_id:
        return None
    ids, local = [], set()
    for value in raw.get("blocks") or []:
        block_id = _text(value, 80)
        block = blocks_by_id.get(block_id)
        if not block or block.get("parent") or block_id in used or block_id in local:
            continue
        local.add(block_id)
        ids.append(block_id)
        if len(ids) >= MAX_BLOCKS:
            break
    if not ids:
        return None
    return {"id": chain_id, "blocks": ids,
            "x": _number(raw.get("x")), "y": _number(raw.get("y"))}


def _endpoint(raw: dict, side: str, block_ids: set, chain_ids: set) -> tuple | None:
    endpoint_id = _text(raw.get(side), 80)
    kind = _text(raw.get(side + "Type"), 12)
    if kind not in ENDPOINT_TYPES:
        kind = "block"          # old edges addressed cards (now blocks) directly
    ids = block_ids if kind == "block" else chain_ids
    if not endpoint_id or endpoint_id not in ids:
        return None
    return kind, endpoint_id


def _edge(raw, block_ids: set, chain_ids: set) -> dict | None:
    if not isinstance(raw, dict):
        return None
    edge_id = _text(raw.get("id"), 80)
    if not edge_id:
        return None
    source = _endpoint(raw, "from", block_ids, chain_ids)
    target = _endpoint(raw, "to", block_ids, chain_ids)
    if not source or not target or source == target:
        return None
    directed = raw.get("directed", True) is not False
    if not directed and target < source:
        source, target = target, source
    return {"id": edge_id, "from": source[1], "fromType": source[0],
            "to": target[1], "toType": target[0],
            "type": _text(raw.get("type"), TYPE_LIMIT),
            "directed": directed, "note": _text(raw.get("note"), NOTE_LIMIT)}


def _upgrade_graph(raw: dict) -> dict:
    """Version 1 cards (``nodes``) → blocks, each in its own one-block chain."""
    blocks, chains, block_ids, chain_ids = [], [], set(), set()
    for item in raw.get("nodes") or []:
        if not isinstance(item, dict):
            continue
        node_id = _text(item.get("id"), 80)
        if not node_id or node_id in block_ids:
            continue
        kind = _text(item.get("kind"), 16)
        if kind not in ("constraint", "hint", "note"):
            kind = "note"
        block = {"id": node_id, "type": kind,
                 "title": _text(item.get("title"), TITLE_LIMIT),
                 "text": _text(item.get("detail"), TEXT_LIMIT),
                 "collection": "", "recordId": "", "parent": ""}
        blocks.append(block)
        block_ids.add(node_id)
        chain_id = "tc_" + node_id[:70]
        base = chain_id
        suffix = 2
        while chain_id in chain_ids:
            chain_id = base + "_" + str(suffix)
            suffix += 1
        chain_ids.add(chain_id)
        chains.append({"id": chain_id, "blocks": [node_id],
                       "x": _number(item.get("x")), "y": _number(item.get("y"))})
        if len(blocks) >= MAX_BLOCKS:
            break
    edges = []
    for item in raw.get("edges") or []:
        if not isinstance(item, dict):
            continue
        copy = dict(item)
        copy.setdefault("fromType", "block")
        copy.setdefault("toType", "block")
        edges.append(copy)
    return {"id": _text(raw.get("id"), 80), "name": _text(raw.get("name"), NAME_LIMIT),
            "blocks": blocks, "chains": chains, "edges": edges}


def _graph(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    graph_id = _text(raw.get("id"), 80)
    if not graph_id:
        return None
    if "blocks" not in raw and isinstance(raw.get("nodes"), list):
        raw = _upgrade_graph(raw)
    blocks, by_id = [], {}
    for item in raw.get("blocks") or []:
        block = _block(item)
        if not block or block["id"] in by_id:
            continue
        by_id[block["id"]] = block
        blocks.append(block)
        if len(blocks) >= MAX_BLOCKS:
            break
    # A nested block is only meaningful as a record inside an existing scene.
    for block in blocks:
        parent = block.get("parent") or ""
        if not parent:
            continue
        scene = by_id.get(parent)
        if (block["type"] != "record" or not scene or scene["type"] != "scene"
                or scene.get("parent") or scene["id"] == block["id"]):
            block["parent"] = ""
    chains, chain_ids, used = [], set(), set()
    for item in raw.get("chains") or []:
        if not isinstance(item, dict):
            continue
        chain_id = _text(item.get("id"), 80)
        if not chain_id or chain_id in chain_ids:
            continue
        chain = _chain(item, by_id, used)
        if not chain:
            continue
        chain_ids.add(chain["id"])
        used.update(chain["blocks"])
        chains.append(chain)
        if len(chains) >= MAX_CHAINS:
            break
    # Top-level blocks that no chain claimed still need a home: give each one
    # a deterministic one-block chain instead of silently dropping it.
    for block in blocks:
        if block.get("parent") or block["id"] in used:
            continue
        if len(chains) >= MAX_CHAINS:
            break
        base = "tc_auto_" + block["id"][:70]
        chain_id = base
        suffix = 2
        while chain_id in chain_ids:
            chain_id = base + "_" + str(suffix)
            suffix += 1
        chain_ids.add(chain_id)
        chains.append({"id": chain_id, "blocks": [block["id"]],
                       "x": 64.0, "y": 64.0 + len(chains) * 150.0})
        used.add(block["id"])
    block_ids = set(by_id)
    edges, edge_ids, seen = [], set(), set()
    for item in raw.get("edges") or []:
        edge = _edge(item, block_ids, chain_ids)
        if not edge or edge["id"] in edge_ids:
            continue
        signature = (edge["fromType"], edge["from"], edge["toType"],
                     edge["to"], edge["type"], edge["directed"])
        if signature in seen:
            continue
        seen.add(signature)
        edge_ids.add(edge["id"])
        edges.append(edge)
        if len(edges) >= MAX_EDGES:
            break
    return {"id": graph_id, "name": _text(raw.get("name"), NAME_LIMIT),
            "blocks": blocks, "chains": chains, "edges": edges}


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


def graph_stats(graph: dict) -> dict:
    """Counts used by UI summaries and assistant tooling."""
    return {"blocks": len(graph.get("blocks") or []),
            "chains": len(graph.get("chains") or []),
            "links": len(graph.get("edges") or []),
            "nested": sum(1 for block in graph.get("blocks") or [] if block.get("parent"))}
