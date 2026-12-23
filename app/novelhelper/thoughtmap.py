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

"""Novel-scoped thought maps: two-dimensional puzzle blocks.

A thought map is a story-planning board.  Every top-level block has a position
(``x``, ``y``); blocks snap together on any of their four sides, and blocks
that are snapped together move as a "group" (``chains[].blocks``).  Block types
are free text (the UI offers 事件 / 场景 / 约束 / 提示 / 补充 as suggestions), so
the type no longer decides what a block can contain.  Any top-level block may
hold setting entries (``type == "record"`` blocks with ``parent`` pointing at
the containing block); those entries keep the setting's own name and category
and only add a local supplement.

Associations in ``edges`` are independent of the puzzle joints: they may link
blocks and/or whole groups.  None of this touches the relationship networks
(``networks.py``).

Data version 3 stores block positions.  Version 2 (horizontal chains with
``chains[].x/y``) and version 1 (free cards with ``nodes``) upgrade on read.
"""
from __future__ import annotations

import math
from .localization import t

VERSION = 3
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

# Geometry shared with the frontend, used only to place new blocks/groups.
BLOCK_W = 240.0
BLOCK_H = 104.0
CHILD_H = 44.0
CHILD_GAP = 50.0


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


def _has_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _has_position(raw) -> bool:
    return isinstance(raw, dict) and _has_number(raw.get("x")) and _has_number(raw.get("y"))


def block_height(block: dict, child_count: int = 0) -> float:
    """Height of a top-level block with ``child_count`` inserted settings."""
    if not child_count:
        return BLOCK_H
    return BLOCK_H + 2.0 + child_count * CHILD_GAP


def _block(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    block_id = _text(raw.get("id"), 80)
    if not block_id:
        return None
    kind = _text(raw.get("type"), TYPE_LIMIT)
    if not kind:
        kind = "note"
    block = {"id": block_id, "type": kind,
             "title": _text(raw.get("title"), TITLE_LIMIT),
             "text": _text(raw.get("text"), TEXT_LIMIT),
             "x": _number(raw.get("x")), "y": _number(raw.get("y")),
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
    chain = {"id": chain_id, "blocks": ids}
    if _has_number(raw.get("x")) and _has_number(raw.get("y")):
        chain["x"] = _number(raw.get("x"))
        chain["y"] = _number(raw.get("y"))
    return chain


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
        if _has_position(item):
            block["x"], block["y"] = _number(item.get("x")), _number(item.get("y"))
        blocks.append(block)
        block_ids.add(node_id)
        chain_id = "tc_" + node_id[:70]
        base = chain_id
        suffix = 2
        while chain_id in chain_ids:
            chain_id = base + "_" + str(suffix)
            suffix += 1
        chain_ids.add(chain_id)
        chain = {"id": chain_id, "blocks": [node_id]}
        if _has_number(item.get("x")) and _has_number(item.get("y")):
            chain["x"], chain["y"] = _number(item.get("x")), _number(item.get("y"))
        chains.append(chain)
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


def _position_blocks(blocks: list, chains: list) -> None:
    """Fill positions for legacy blocks; v3 blocks keep the coordinates they have."""
    by_id = {block["id"]: block for block in blocks}
    child_counts = {}
    for block in blocks:
        parent = block.get("parent")
        if parent:
            child_counts[parent] = child_counts.get(parent, 0) + 1
    missing = {block["id"] for block in blocks
               if not block.get("parent") and not block.get("_positioned")}

    def height(block: dict) -> float:
        return block_height(block, child_counts.get(block["id"], 0))

    def place(block: dict, x: float, y: float) -> None:
        block["x"], block["y"] = _number(x), _number(y)
        missing.discard(block["id"])

    bottom = max((block["y"] + height(block) for block in blocks
                  if block["id"] not in missing and not block.get("parent")),
                 default=0.0) if missing else 0.0
    # Chains that still carry the old horizontal anchor.
    for chain in chains:
        anchor = chain.get("x"), chain.get("y")
        if not _has_number(anchor[0]) or not _has_number(anchor[1]):
            continue
        for index, block_id in enumerate(chain.get("blocks") or []):
            block = by_id.get(block_id)
            if block is None or block["id"] not in missing:
                continue
            place(block, anchor[0] + index * BLOCK_W, anchor[1] - BLOCK_H / 2)

    # Chains from an early v3-style payload without positions: stack them.
    for chain in chains:
        for block_id in chain.get("blocks") or []:
            block = by_id.get(block_id)
            if block is None or block["id"] not in missing:
                continue
            top = bottom + (96.0 if bottom else 64.0)
            place(block, 48.0, top)
            bottom = top + height(block)

    for block in blocks:
        if block["id"] not in missing or block.get("parent"):
            continue
        place(block, 48.0, bottom + (96.0 if bottom else 64.0))
        bottom = block["y"] + height(block)


def _graph(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    graph_id = _text(raw.get("id"), 80)
    if not graph_id:
        return None
    if "blocks" not in raw and isinstance(raw.get("nodes"), list):
        raw = _upgrade_graph(raw)
    raw_blocks = raw.get("blocks") or []
    positioned = set()
    blocks, by_id = [], {}
    for item in raw_blocks:
        block = _block(item)
        if not block or block["id"] in by_id:
            continue
        if _has_position(item):
            positioned.add(block["id"])
        by_id[block["id"]] = block
        blocks.append(block)
        if len(blocks) >= MAX_BLOCKS:
            break
    for block in blocks:
        block["_positioned"] = block["id"] in positioned and not block.get("parent")
        if block.get("parent") and block["id"] in positioned:
            # Nested records are laid out inside their parent; coordinates are unused.
            block["x"] = block["y"] = 0.0

    # Any record may be inserted into any top-level block, one level deep.
    for block in blocks:
        parent = block.get("parent") or ""
        if not parent:
            continue
        container = by_id.get(parent)
        if (block["type"] != "record" or not container
                or container.get("parent") or container["id"] == block["id"]):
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
        chain_ids.add(chain_id)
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
        chains.append({"id": chain_id, "blocks": [block["id"]]})
        used.add(block["id"])

    _position_blocks(blocks, chains)
    for block in blocks:
        block.pop("_positioned", None)
    for chain in chains:
        chain.pop("x", None)
        chain.pop("y", None)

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
