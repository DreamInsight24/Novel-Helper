/*
 * Copyright (C) 2026 DreamInsight24 and NovelHelper contributors
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

/* NovelHelper —— 思维图谱：二维拼图积木。
 * 每块积木都有坐标，四边都可以拼接：右边与下边凸出、左边与上边收进。
 * 拼在一起的积木属于同一个「积木组」，移动时整组一起走；长按单块可以把它从
 * 组里取下来。积木类型是自由文本（内置几个可选项），任何顶层的积木都可以插入
 * 设定条目（默认不在画布上显示「插入」入口，只能通过右键或详情插入）。积木或
 * 整个积木组之间仍然可以另建关联。
 *
 * 与关系网（networks.js）完全独立：不同的数据集合、节点模型、读写函数、画布与
 * 样式；这里插入设定条目只读取设定库的名字与类别，不会改动关系网。 */
'use strict';

const THOUGHT_WIDTH = 1200;
const THOUGHT_HEIGHT = 760;
const THOUGHT_BLOCK_TYPES = ['event', 'scene', 'record', 'constraint', 'hint', 'note'];
const THOUGHT_BLOCK_W = 240;
const THOUGHT_BLOCK_H = 104;
const THOUGHT_CHILD_W = 212;
const THOUGHT_CHILD_H = 44;
const THOUGHT_CHILD_START = 106;
const THOUGHT_CHILD_STEP = 50;
const THOUGHT_TAB = 12;
const THOUGHT_TAB_Y = 52;
const THOUGHT_TAB_X = THOUGHT_BLOCK_W / 2;
const THOUGHT_SNAP_TOL = 26;
const THOUGHT_ALIGN_TOL = 14;
const THOUGHT_LONGPRESS = 420;
const THOUGHT_BLOCK_GAP = 48;

let thoughtMarkerSeq = 0;

function thoughtTypeLabel(type) {
  return THOUGHT_BLOCK_TYPES.includes(type) ? i18n.t('thought.type_' + type) : String(type || i18n.t('thought.type_note'));
}

function thoughtTypeKnown(type) { return THOUGHT_BLOCK_TYPES.includes(type); }

function thoughtNum(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function thoughtHasPosition(raw) {
  return !!raw && raw.x !== '' && raw.x != null && raw.y !== '' && raw.y != null
    && Number.isFinite(Number(raw.x)) && Number.isFinite(Number(raw.y));
}

function thoughtRecordKey(collection, recordId) { return String(collection || '') + ':' + String(recordId || ''); }

function thoughtBlockKindClass(block) {
  return THOUGHT_BLOCK_TYPES.includes(block.type) ? block.type : 'custom';
}

/** 画布与助手摘要共用的积木高度：基础高度 + 每插入一条设定多一行。 */
function thoughtBlockHeight(graph, block) {
  const count = (graph?.blocks || []).filter(item => item.parent === block.id).length;
  return count ? THOUGHT_BLOCK_H + 2 + count * THOUGHT_CHILD_STEP : THOUGHT_BLOCK_H;
}

// ═══════════════════════════════════════════
// 数据（state.db.thoughtmap）
// ═══════════════════════════════════════════
function thoughtNormalizeBlock(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const type = String(raw.type == null ? '' : raw.type).trim().slice(0, 80) || 'note';
  return {
    id: String(raw.id), type,
    title: type === 'record' ? '' : String(raw.title == null ? '' : raw.title).trim(),
    text: String(raw.text == null ? (raw.detail == null ? '' : raw.detail) : raw.text),
    x: thoughtNum(raw.x), y: thoughtNum(raw.y),
    collection: type === 'record' ? String(raw.collection || '') : '',
    recordId: type === 'record' ? String(raw.recordId || '') : '',
    parent: type === 'record' ? String(raw.parent || '') : ''
  };
}

/** 版本 1 的「节点 + 详细卡片」→ 带坐标的积木与积木组。 */
function thoughtUpgradeLegacy(graph) {
  if (Array.isArray(graph.blocks) || !Array.isArray(graph.nodes)) return;
  const blocks = [], chains = [], seen = new Set();
  (graph.nodes || []).forEach(node => {
    if (!node || typeof node !== 'object' || !node.id || seen.has(node.id)) return;
    seen.add(node.id);
    const kind = ['constraint', 'hint', 'note'].includes(node.kind) ? node.kind : 'note';
    const block = { id: String(node.id), type: kind, title: String(node.title || ''),
      text: String(node.detail || ''), x: thoughtNum(node.x), y: thoughtNum(node.y),
      collection: '', recordId: '', parent: '' };
    if (!thoughtHasPosition(node)) { block.x = 0; block.y = 0; }
    blocks.push(block);
    chains.push({ id: 'tc_' + String(node.id).slice(0, 70), blocks: [String(node.id)] });
  });
  graph.blocks = blocks;
  graph.chains = chains;
  graph.edges = (graph.edges || []).map(edge => ({ ...edge, fromType: edge.fromType || 'block', toType: edge.toType || 'block' }));
}

/** 归一化并升级一张图谱：v2 的横排坐标转成每块积木自己的坐标。 */
function thoughtUpgradeGraph(graph) {
  graph.id = graph.id || newId('tg');
  graph.name = typeof graph.name === 'string' ? graph.name.trim() : '';
  thoughtUpgradeLegacy(graph);

  const rawBlocks = Array.isArray(graph.blocks) ? graph.blocks : [];
  const positioned = new Set();
  rawBlocks.forEach(raw => {
    if (raw && raw.id && !raw.parent && thoughtHasPosition(raw)) positioned.add(String(raw.id));
  });
  const anchors = new Map();
  (Array.isArray(graph.chains) ? graph.chains : []).forEach(raw => {
    if (raw && raw.id && thoughtHasPosition(raw)) {
      anchors.set(String(raw.id), { x: thoughtNum(raw.x), y: thoughtNum(raw.y) });
    }
  });

  const seenBlocks = new Set();
  graph.blocks = rawBlocks
    .map(thoughtNormalizeBlock)
    .filter(block => block && !seenBlocks.has(block.id) && seenBlocks.add(block.id));
  const byId = new Map(graph.blocks.map(block => [block.id, block]));
  graph.blocks.forEach(block => {
    if (!block.parent) return;
    const container = byId.get(block.parent);
    if (block.type !== 'record' || !container || container.parent || container.id === block.id) block.parent = '';
    else { block.x = 0; block.y = 0; }
  });

  const used = new Set(), chainIds = new Set(), chains = [];
  (Array.isArray(graph.chains) ? graph.chains : []).forEach(raw => {
    if (!raw || typeof raw !== 'object') return;
    const id = raw.id ? String(raw.id) : newId('tc');
    if (chainIds.has(id)) return;
    chainIds.add(id);
    const local = new Set();
    const members = (Array.isArray(raw.blocks) ? raw.blocks : [])
      .map(String)
      .filter(blockId => {
        const block = byId.get(blockId);
        if (!block || block.parent || used.has(blockId) || local.has(blockId)) return false;
        local.add(blockId);
        return true;
      });
    if (!members.length) return;
    members.forEach(blockId => used.add(blockId));
    const chain = { id, blocks: members };
    if (anchors.has(id)) { chain._x = anchors.get(id).x; chain._y = anchors.get(id).y; }
    chains.push(chain);
  });
  graph.chains = chains;
  graph.blocks.forEach(block => {
    if (block.parent || used.has(block.id)) return;
    let id = 'tc_auto_' + block.id.slice(0, 60), suffix = 2;
    while (chainIds.has(id)) { id = 'tc_auto_' + block.id.slice(0, 60) + '_' + suffix; suffix += 1; }
    chainIds.add(id);
    graph.chains.push({ id, blocks: [block.id] });
    used.add(block.id);
  });
  graph.chains.forEach(chain => (chain.blocks || []).forEach(id => used.add(id)));

  function height(block) { return thoughtBlockHeight(graph, block); }
  const missing = new Set(graph.blocks
    .filter(block => !block.parent && !positioned.has(block.id))
    .map(block => block.id));
  let bottom = 0;
  graph.blocks.forEach(block => {
    if (block.parent || missing.has(block.id)) return;
    bottom = Math.max(bottom, block.y + height(block));
  });

  const place = (block, x, y) => {
    block.x = Math.round(x * 100) / 100;
    block.y = Math.round(y * 100) / 100;
    missing.delete(block.id);
    bottom = Math.max(bottom, block.y + height(block));
  };

  // v2 的横排积木组：组坐标是水平锚点，积木按旧宽度依次排开。
  graph.chains.forEach(chain => {
    if (chain._x == null || chain._y == null) return;
    (chain.blocks || []).forEach((blockId, index) => {
      const block = byId.get(blockId);
      if (!block || !missing.has(blockId)) return;
      place(block, chain._x + index * THOUGHT_BLOCK_W, chain._y - THOUGHT_BLOCK_H / 2);
    });
  });
  // 没有位置的积木（极少数旧数据 / 损坏数据）：另起一行。
  graph.chains.forEach(chain => {
    (chain.blocks || []).forEach(blockId => {
      const block = byId.get(blockId);
      if (!block || !missing.has(blockId)) return;
      place(block, 48, bottom + (bottom ? 96 : 64));
    });
  });
  graph.blocks.forEach(block => {
    if (!block.parent && missing.has(block.id)) place(block, 48, bottom + (bottom ? 96 : 64));
  });
  graph.chains.forEach(chain => { delete chain._x; delete chain._y; });

  const edgeIds = new Set(), signatures = new Set();
  graph.edges = (Array.isArray(graph.edges) ? graph.edges : [])
    .filter(edge => edge && typeof edge === 'object' && edge.id)
    .map(edge => ({
      id: String(edge.id),
      from: String(edge.from || ''), fromType: edge.fromType === 'chain' ? 'chain' : 'block',
      to: String(edge.to || ''), toType: edge.toType === 'chain' ? 'chain' : 'block',
      type: String(edge.type || ''), directed: edge.directed !== false, note: String(edge.note || '')
    }))
    .filter(edge => {
      if (edgeIds.has(edge.id)) return false;
      const valid = endpoint => endpoint.fromType === 'chain'
        ? graph.chains.some(chain => chain.id === endpoint.from)
        : byId.has(endpoint.from);
      if (!valid(edge) || !valid({ fromType: edge.toType, from: edge.to })) return false;
      if (edge.fromType === edge.toType && edge.from === edge.to) return false;
      if (!edge.directed) {
        const a = edge.fromType + ':' + edge.from, b = edge.toType + ':' + edge.to;
        if (b < a) {
          [edge.fromType, edge.toType] = [edge.toType, edge.fromType];
          [edge.from, edge.to] = [edge.to, edge.from];
        }
      }
      const signature = [edge.fromType, edge.from, edge.toType, edge.to, edge.type,
        edge.directed ? '1' : '0'].join('|');
      if (signatures.has(signature)) return false;
      signatures.add(signature);
      edgeIds.add(edge.id);
      return true;
    });
  graph.blocks = graph.blocks || [];
  graph.chains = graph.chains || [];
  graph.edges = graph.edges || [];
}

function thoughtStore() {
  const db = state.db = state.db || {};
  let store = db.thoughtmap;
  if (!store || typeof store !== 'object') store = db.thoughtmap = { version: 3, active: '', graphs: [] };
  if (!Array.isArray(store.graphs)) store.graphs = [];
  store.version = 3;
  store.graphs = store.graphs.filter(graph => graph && typeof graph === 'object');
  store.graphs.forEach(thoughtUpgradeGraph);
  store.graphs = store.graphs.filter((graph, index) =>
    store.graphs.findIndex(item => item.id === graph.id) === index);
  if (!store.graphs.some(graph => graph.id === store.active)) {
    store.active = store.graphs.length ? store.graphs[0].id : '';
  }
  return store;
}

function thoughtGraph(id) { return thoughtStore().graphs.find(graph => graph.id === id) || null; }
function thoughtActiveGraph() { return thoughtGraph(thoughtStore().active); }
function thoughtFindBlock(graph, blockId) { return (graph?.blocks || []).find(block => block.id === blockId) || null; }
function thoughtChildren(graph, parentId) { return (graph?.blocks || []).filter(block => block.parent === parentId); }
function thoughtChainOf(graph, blockId) { return (graph?.chains || []).find(chain => (chain.blocks || []).includes(blockId)) || null; }
function thoughtChainIndex(graph, chainId) {
  const index = (graph?.chains || []).findIndex(chain => chain.id === chainId);
  return index >= 0 ? index + 1 : 0;
}
function thoughtGroupLabel(graph, chainId) {
  const n = thoughtChainIndex(graph, chainId);
  return n ? i18n.t('thought.group_name', { n }) : i18n.t('thought.group_badge');
}
function thoughtTouch() { touch('thoughtmap'); }

/** 设定条目目录：所有设定栏目 + 地图区域。只用于显示/挑选，不写回关系网。 */
function thoughtCatalog() {
  const catalog = new Map();
  const entries = settingEntries(true).filter(entry => entry.coll && entry.coll !== 'worldmap');
  entries.forEach(entry => {
    collItems(entry.coll).forEach(rec => {
      if (!rec || !rec.id) return;
      catalog.set(thoughtRecordKey(entry.coll, rec.id), {
        collection: entry.coll, id: rec.id, name: recordBaseName(rec), label: entry.label,
        category: String(rec.category || '').trim() || entry.label, rec
      });
    });
  });
  Object.entries(state.db?.worldmap?.regions || {}).forEach(([id, rec]) => {
    if (!rec) return;
    catalog.set(thoughtRecordKey('worldmap', id), {
      collection: 'worldmap', id, name: recordBaseName(rec), label: i18n.t('nav.worldmap'),
      category: i18n.t('nav.worldmap'), rec
    });
  });
  return catalog;
}

function thoughtCollections() {
  const options = settingEntries(true).filter(entry => entry.coll && entry.coll !== 'worldmap')
    .map(entry => ({ id: entry.coll, label: entry.label }));
  if (Object.keys(state.db?.worldmap?.regions || {}).length) {
    options.push({ id: 'worldmap', label: i18n.t('nav.worldmap') });
  }
  return options;
}

function thoughtRecordsOf(collection) {
  if (collection === 'worldmap') {
    return Object.entries(state.db?.worldmap?.regions || {}).filter(([, rec]) => rec)
      .map(([id, rec]) => ({ id, name: recordBaseName(rec) || i18n.t('thought.untitled_setting'), category: i18n.t('nav.worldmap') }));
  }
  const label = (settingEntries(true).find(entry => entry.coll === collection) || {}).label || '';
  return collItems(collection).map(rec => ({
    id: rec.id, name: recordBaseName(rec) || i18n.t('thought.untitled_setting'),
    category: String(rec.category || '').trim() || label
  }));
}

/** 设定积木的标题与类别始终来自设定条目本身；找不到时显示占位。 */
function thoughtRecordMeta(block) {
  const entry = thoughtCatalog().get(thoughtRecordKey(block.collection, block.recordId));
  if (entry) return { title: entry.name || i18n.t('thought.untitled_setting'),
    category: entry.category || entry.label || '', label: entry.label || '', missing: false };
  const label = (settingEntries(true).find(item => item.coll === block.collection) || {}).label
    || i18n.t('thought.fallback_label');
  return { title: i18n.t('thought.missing_record'), category: label, label, missing: true };
}

function thoughtBlockMeta(block) {
  if (block.type === 'record') {
    const record = thoughtRecordMeta(block);
    return { title: record.title, category: record.category, typeLabel: thoughtTypeLabel('record'),
      missing: record.missing };
  }
  return { title: String(block.title || '').trim() || i18n.t('thought.untitled_block'),
    category: '', typeLabel: thoughtTypeLabel(block.type), missing: false };
}

function thoughtBlockBadge(block) {
  const meta = thoughtBlockMeta(block);
  return block.type === 'record' && meta.category ? meta.typeLabel + ' · ' + meta.category : meta.typeLabel;
}

// ═══════════════════════════════════════════
// 拼装：位置、分组、吸附
// ═══════════════════════════════════════════
function thoughtTopRect(graph, block) {
  return { x: block.x, y: block.y, w: THOUGHT_BLOCK_W, h: thoughtBlockHeight(graph, block) };
}

function thoughtChainMembers(graph, chain) {
  return (chain?.blocks || []).map(id => thoughtFindBlock(graph, id)).filter(Boolean);
}

function thoughtChainRect(graph, chain) {
  const members = thoughtChainMembers(graph, chain);
  if (!members.length) return null;
  const rects = members.map(block => thoughtTopRect(graph, block));
  const x = Math.min(...rects.map(rect => rect.x));
  const y = Math.min(...rects.map(rect => rect.y));
  const right = Math.max(...rects.map(rect => rect.x + rect.w));
  const bottom = Math.max(...rects.map(rect => rect.y + rect.h));
  return { x, y, w: right - x, h: bottom - y };
}

/** 积木组相对于每块积木的几何布局（顶排积木 + 其中插入的设定子积木）。 */
function thoughtLayout(graph) {
  const boxes = new Map(), chains = [];
  (graph.chains || []).forEach(chain => {
    const items = [];
    (chain.blocks || []).forEach(blockId => {
      const block = thoughtFindBlock(graph, blockId);
      if (!block || block.parent) return;
      const h = thoughtBlockHeight(graph, block);
      const box = { block, chain, x: block.x, y: block.y, w: THOUGHT_BLOCK_W, h, children: [] };
      thoughtChildren(graph, block.id).forEach((child, index) => {
        box.children.push({ block: child, parent: box, chain,
          x: block.x + 14, y: block.y + THOUGHT_CHILD_START + index * THOUGHT_CHILD_STEP,
          w: THOUGHT_CHILD_W, h: THOUGHT_CHILD_H });
      });
      box.children.forEach(child => boxes.set(child.block.id, child));
      boxes.set(block.id, box);
      items.push(box);
    });
    if (!items.length) return;
    const x = Math.min(...items.map(item => item.x));
    const y = Math.min(...items.map(item => item.y));
    const right = Math.max(...items.map(item => item.x + item.w));
    const bottom = Math.max(...items.map(item => item.y + item.h));
    chains.push({ chain, items, x, y, width: right - x, height: bottom - y, top: 0, bottom: bottom - y });
  });
  return { boxes, chains };
}

function thoughtFitPan(layout, zoom = 1) {
  if (!layout.chains.length) return { x: 0, y: 0 };
  const minX = Math.min(...layout.chains.map(cl => cl.x)) - 32;
  const maxX = Math.max(...layout.chains.map(cl => cl.x + cl.width)) + 32;
  const minY = Math.min(...layout.chains.map(cl => cl.y)) - 56;
  const maxY = Math.max(...layout.chains.map(cl => cl.y + cl.height)) + 32;
  return { x: THOUGHT_WIDTH / 2 - (minX + maxX) / 2 * zoom, y: THOUGHT_HEIGHT / 2 - (minY + maxY) / 2 * zoom };
}

function thoughtSpotFree(graph, x, y, w, h, ignoreBlockId) {
  return !(graph.blocks || []).some(block => {
    if (block.parent || block.id === ignoreBlockId) return false;
    const rect = thoughtTopRect(graph, block);
    return x < rect.x + rect.w - 0.5 && x + w > rect.x + 0.5
      && y < rect.y + rect.h - 0.5 && y + h > rect.y + 0.5;
  });
}

function thoughtFindFreePosition(graph, x, y, w, h) {
  for (let row = 0; row < 60; row += 1) {
    for (let col = 0; col < 30; col += 1) {
      const left = x + col * (w + THOUGHT_BLOCK_GAP);
      const top = y + row * (h + THOUGHT_BLOCK_GAP);
      if (thoughtSpotFree(graph, left, top, w, h)) return { x: left, y: top };
    }
  }
  return { x, y };
}

function thoughtBottomEdge(graph, extra) {
  let bottom = 0;
  (graph.blocks || []).forEach(block => {
    if (block.parent) return;
    bottom = Math.max(bottom, block.y + thoughtBlockHeight(graph, block));
  });
  if (extra) bottom = Math.max(bottom, extra.y + extra.h);
  return bottom;
}

/** 在锚点积木的一侧找一个空位（零间距，拼上去）。 */
function thoughtPlaceBeside(graph, anchor, sideOrder) {
  const h = thoughtBlockHeight(graph, anchor);
  const choices = {
    right: { x: anchor.x + THOUGHT_BLOCK_W, y: anchor.y },
    bottom: { x: anchor.x, y: anchor.y + h },
    left: { x: anchor.x - THOUGHT_BLOCK_W, y: anchor.y },
    top: { x: anchor.x, y: anchor.y - THOUGHT_BLOCK_H }
  };
  for (const side of (sideOrder || ['right', 'bottom', 'left', 'top'])) {
    const spot = choices[side];
    if (spot && thoughtSpotFree(graph, spot.x, spot.y, THOUGHT_BLOCK_W, THOUGHT_BLOCK_H)) return spot;
  }
  return null;
}

/** 把父积木下方连着的那一支整体平移，保证插入/移除设定后拼装不被撑坏。 */
function thoughtShiftBottomBranch(graph, parent, oldHeight, delta) {
  if (!delta || !parent) return;
  const chain = thoughtChainOf(graph, parent.id);
  if (!chain) return;
  const members = thoughtChainMembers(graph, chain).filter(block => block.id !== parent.id);
  if (!members.length) return;
  const oldBottom = parent.y + oldHeight;
  const roots = members.filter(block => Math.abs(block.y - oldBottom) <= 1.5 && Math.abs(block.x - parent.x) <= 1.5);
  if (!roots.length) return;
  const near = (a, b) => {
    const ra = thoughtTopRect(graph, a), rb = thoughtTopRect(graph, b);
    const horizontal = Math.abs(ra.y - rb.y) <= 1.5
      && (Math.abs(ra.x + ra.w - rb.x) <= 1.5 || Math.abs(rb.x + rb.w - ra.x) <= 1.5);
    const vertical = Math.abs(ra.x - rb.x) <= 1.5
      && (Math.abs(ra.y + ra.h - rb.y) <= 1.5 || Math.abs(rb.y + rb.h - ra.y) <= 1.5);
    return horizontal || vertical;
  };
  const wanted = new Set(roots.map(block => block.id)), queue = [...roots];
  while (queue.length) {
    const current = queue.shift();
    members.forEach(other => {
      if (wanted.has(other.id) || !near(current, other)) return;
      wanted.add(other.id); queue.push(other);
    });
  }
  members.forEach(block => { if (wanted.has(block.id)) block.y += delta; });
}

function thoughtNewChain(graph) {
  return { id: newId('tc'), blocks: [] };
}

function thoughtAddBlock(graph, value, options) {
  options = options || {};
  const type = String(value?.type == null ? '' : value.type).trim().slice(0, 80) || 'event';
  const block = {
    id: newId('tb'), type,
    title: type === 'record' ? '' : (String(value?.title || '').trim() || thoughtTypeLabel(type)),
    text: String(value?.text || ''),
    x: 0, y: 0,
    collection: type === 'record' ? String(value?.collection || '') : '',
    recordId: type === 'record' ? String(value?.recordId || '') : '',
    parent: ''
  };
  const parentId = options.parentId || '';
  if (parentId) {
    const parent = thoughtFindBlock(graph, parentId);
    if (type !== 'record' || !parent || parent.parent) return null;
    block.parent = parent.id;
    const oldHeight = thoughtBlockHeight(graph, parent);
    graph.blocks.push(block);
    const newHeight = thoughtBlockHeight(graph, parent);
    thoughtShiftBottomBranch(graph, parent, oldHeight, newHeight - oldHeight);
    return block;
  }

  let chain = null, anchor = null;
  if (options.afterId) {
    anchor = thoughtFindBlock(graph, options.afterId);
    chain = anchor ? thoughtChainOf(graph, anchor.id) : null;
  } else if (options.chainId) {
    chain = graph.chains.find(item => item.id === options.chainId) || null;
    anchor = chain ? thoughtChainMembers(graph, chain).slice(-1)[0] || null : null;
  }
  if (!chain) {
    chain = thoughtNewChain(graph);
    graph.chains.push(chain);
  }

  if (value && thoughtHasPosition(value)) {
    block.x = thoughtNum(value.x);
    block.y = thoughtNum(value.y);
  } else if (anchor && options.afterId) {
    const spot = thoughtPlaceBeside(graph, anchor, ['right', 'bottom', 'left', 'top'])
      || thoughtPlaceBeside(graph, anchor, ['right']);
    const fallback = spot || { x: anchor.x + THOUGHT_BLOCK_W + THOUGHT_BLOCK_GAP, y: anchor.y };
    block.x = fallback.x; block.y = fallback.y;
  } else if (anchor) {
    const spot = thoughtPlaceBeside(graph, anchor, ['right', 'bottom', 'left', 'top'])
      || thoughtPlaceBeside(graph, anchor, ['right']);
    const fallback = spot || { x: anchor.x + THOUGHT_BLOCK_W + THOUGHT_BLOCK_GAP, y: anchor.y };
    block.x = fallback.x; block.y = fallback.y;
  } else {
    const bottom = thoughtBottomEdge(graph);
    const spot = thoughtFindFreePosition(graph, 48, bottom ? bottom + 96 : 64, THOUGHT_BLOCK_W, THOUGHT_BLOCK_H);
    block.x = spot.x; block.y = spot.y;
  }
  if (!thoughtSpotFree(graph, block.x, block.y, THOUGHT_BLOCK_W, THOUGHT_BLOCK_H, block.id)) {
    const spot = thoughtFindFreePosition(graph, block.x + THOUGHT_BLOCK_W + THOUGHT_BLOCK_GAP, block.y,
      THOUGHT_BLOCK_W, THOUGHT_BLOCK_H);
    block.x = spot.x; block.y = spot.y;
  }
  graph.blocks.push(block);
  chain.blocks.push(block.id);
  return block;
}

function thoughtRemoveBlock(graph, blockId) {
  const block = thoughtFindBlock(graph, blockId);
  if (!block) return { blocks: 0, links: 0 };
  const parent = block.parent ? thoughtFindBlock(graph, block.parent) : null;
  const oldHeight = parent ? thoughtBlockHeight(graph, parent) : 0;
  const removed = new Set([block.id]);
  thoughtChildren(graph, block.id).forEach(child => removed.add(child.id));
  const emptied = new Set();
  graph.chains.forEach(chain => {
    if ((chain.blocks || []).some(id => removed.has(id))) {
      chain.blocks = chain.blocks.filter(id => !removed.has(id));
      if (!chain.blocks.length) emptied.add(chain.id);
    }
  });
  graph.chains = graph.chains.filter(chain => !emptied.has(chain.id));
  graph.blocks = graph.blocks.filter(item => !removed.has(item.id));
  const before = graph.edges.length;
  graph.edges = graph.edges.filter(edge => !(
    (edge.fromType === 'block' && removed.has(edge.from))
    || (edge.toType === 'block' && removed.has(edge.to))
    || (edge.fromType === 'chain' && emptied.has(edge.from))
    || (edge.toType === 'chain' && emptied.has(edge.to))));
  if (parent) {
    const newHeight = thoughtBlockHeight(graph, parent);
    thoughtShiftBottomBranch(graph, parent, oldHeight, newHeight - oldHeight);
  }
  return { blocks: removed.size, links: before - graph.edges.length };
}

function thoughtRemoveChain(graph, chainId) {
  const chain = graph.chains.find(item => item.id === chainId);
  if (!chain) return { blocks: 0, links: 0 };
  const removed = new Set();
  chain.blocks.forEach(id => {
    const block = thoughtFindBlock(graph, id);
    if (!block) return;
    removed.add(block.id);
    thoughtChildren(graph, block.id).forEach(child => removed.add(child.id));
  });
  graph.chains = graph.chains.filter(item => item.id !== chainId);
  graph.blocks = graph.blocks.filter(block => !removed.has(block.id));
  const before = graph.edges.length;
  graph.edges = graph.edges.filter(edge => !(
    (edge.fromType === 'chain' && edge.from === chainId)
    || (edge.toType === 'chain' && edge.to === chainId)
    || (edge.fromType === 'block' && removed.has(edge.from))
    || (edge.toType === 'block' && removed.has(edge.to))));
  return { blocks: removed.size, links: before - graph.edges.length };
}

/** 把插在积木里的设定取出来，单独成为积木组。 */
function thoughtDetachBlock(graph, blockId) {
  const block = thoughtFindBlock(graph, blockId);
  if (!block || !block.parent) return null;
  const parent = thoughtFindBlock(graph, block.parent);
  const oldHeight = parent ? thoughtBlockHeight(graph, parent) : 0;
  block.parent = '';
  if (parent) {
    const newHeight = thoughtBlockHeight(graph, parent);
    thoughtShiftBottomBranch(graph, parent, oldHeight, newHeight - oldHeight);
  }
  const spot = thoughtFindFreePosition(graph,
    (parent ? parent.x + THOUGHT_BLOCK_W + THOUGHT_BLOCK_GAP : 48),
    parent ? parent.y : 64, THOUGHT_BLOCK_W, THOUGHT_BLOCK_H);
  block.x = spot.x; block.y = spot.y;
  const chain = thoughtNewChain(graph);
  graph.chains.push(chain);
  chain.blocks.push(block.id);
  return chain;
}

/** 把一块积木从拼好的组里取下来，位置不变，另成一个积木组。 */
function thoughtDetachFromGroup(graph, blockId) {
  const block = thoughtFindBlock(graph, blockId);
  if (!block || block.parent) return null;
  const chain = thoughtChainOf(graph, block.id);
  if (!chain || chain.blocks.length < 2) return null;
  chain.blocks = chain.blocks.filter(id => id !== block.id);
  const next = thoughtNewChain(graph);
  graph.chains.push(next);
  next.blocks.push(block.id);
  return next;
}

function thoughtEdgeClean(graph) {
  const signatures = new Set(), seen = new Set(), clean = [];
  (graph.edges || []).forEach(edge => {
    const valid = (type, id) => type === 'chain'
      ? (graph.chains || []).some(chain => chain.id === id)
      : !!thoughtFindBlock(graph, id);
    if (!edge || !edge.id || !valid(edge.fromType, edge.from) || !valid(edge.toType, edge.to)) return;
    if (edge.fromType === edge.toType && edge.from === edge.to) return;
    if (!edge.directed) {
      const a = edge.fromType + ':' + edge.from, b = edge.toType + ':' + edge.to;
      if (b < a) {
        [edge.fromType, edge.toType] = [edge.toType, edge.fromType];
        [edge.from, edge.to] = [edge.to, edge.from];
      }
    }
    const signature = [edge.fromType, edge.from, edge.toType, edge.to, edge.type,
      edge.directed ? '1' : '0'].join('|');
    if (seen.has(edge.id) || signatures.has(signature)) return;
    seen.add(edge.id); signatures.add(signature); clean.push(edge);
  });
  graph.edges = clean;
}

/** 两块（组）拼上之后合成一组；原组上的关联改挂到保留的组上。 */
function thoughtMergeGroups(graph, keepId, absorbedId) {
  const keep = graph.chains.find(chain => chain.id === keepId);
  const absorbed = graph.chains.find(chain => chain.id === absorbedId);
  if (!keep || !absorbed || keep === absorbed) return keep || null;
  keep.blocks = [...new Set([...(keep.blocks || []), ...(absorbed.blocks || [])])];
  graph.chains = graph.chains.filter(chain => chain.id !== absorbedId);
  (graph.edges || []).forEach(edge => {
    if (edge.fromType === 'chain' && edge.from === absorbedId) edge.from = keepId;
    if (edge.toType === 'chain' && edge.to === absorbedId) edge.to = keepId;
  });
  thoughtEdgeClean(graph);
  return keep;
}

function thoughtSnapOverlap(a, b, dx, dy) {
  return (a.x + dx) < (b.x + b.w) - 0.6 && (a.x + a.w + dx) > b.x + 0.6
    && (a.y + dy) < (b.y + b.h) - 0.6 && (a.y + a.h + dy) > b.y + 0.6;
}

/** 拖动时寻找可拼接的一侧：上下左右都算，要求边对齐且间隙很小。 */
function thoughtFindSnap(graph, movingChainId) {
  const moving = (graph.chains || []).find(chain => chain.id === movingChainId);
  if (!moving) return null;
  const movingBlocks = thoughtChainMembers(graph, moving);
  if (!movingBlocks.length) return null;
  const movingRects = movingBlocks.map(block => thoughtTopRect(graph, block));
  const others = [];
  (graph.chains || []).forEach(chain => {
    if (chain.id === movingChainId) return;
    thoughtChainMembers(graph, chain).forEach(block => others.push({
      chainId: chain.id, block, rect: thoughtTopRect(graph, block)
    }));
  });
  if (!others.length) return null;
  let best = null;
  const consider = (A, sourceBlock, entry, side, targetSide, align, gap, dx, dy) => {
    if (Math.abs(align) > THOUGHT_ALIGN_TOL || Math.abs(gap) > THOUGHT_SNAP_TOL) return;
    for (const rect of movingRects) {
      for (const other of others) {
        if (thoughtSnapOverlap(rect, other.rect, dx, dy)) return;
      }
    }
    const score = Math.abs(align) + Math.abs(gap);
    if (!best || score < best.score) {
      best = { chainId: entry.chainId, blockId: sourceBlock.id, targetBlockId: entry.block.id,
        side, targetSide, dx, dy, score };
    }
  };
  movingBlocks.forEach(block => {
    const A = thoughtTopRect(graph, block);
    others.forEach(entry => {
      const B = entry.rect;
      // A 的右边接 B 的左边
      consider(A, block, entry, 'right', 'left', A.y - B.y, B.x - (A.x + A.w), B.x - (A.x + A.w), B.y - A.y);
      // A 的左边接 B 的右边
      consider(A, block, entry, 'left', 'right', A.y - B.y, (B.x + B.w) - A.x, (B.x + B.w) - A.x, B.y - A.y);
      // A 的下边接 B 的上边
      consider(A, block, entry, 'bottom', 'top', A.x - B.x, B.y - (A.y + A.h), B.x - A.x, B.y - (A.y + A.h));
      // A 的上边接 B 的下边
      consider(A, block, entry, 'top', 'bottom', A.x - B.x, (B.y + B.h) - A.y, B.x - A.x, (B.y + B.h) - A.y);
    });
  });
  return best;
}

function thoughtApplySnap(graph, movingChainId, snap) {
  const moving = (graph.chains || []).find(chain => chain.id === movingChainId);
  if (!moving || !snap) return null;
  thoughtChainMembers(graph, moving).forEach(block => { block.x += snap.dx; block.y += snap.dy; });
  return thoughtMergeGroups(graph, snap.chainId, movingChainId);
}

function thoughtEndpointKey(type, id) { return String(type || 'block') + ':' + String(id || ''); }

function thoughtEndpointValid(graph, type, id) {
  if (type === 'chain') return graph.chains.some(chain => chain.id === id);
  return !!thoughtFindBlock(graph, id);
}

function thoughtFindEdge(graph, fromType, fromId, toType, toId, type, directed, ignoreId) {
  const wanted = new Set([thoughtEndpointKey(fromType, fromId), thoughtEndpointKey(toType, toId)]);
  return (graph.edges || []).find(edge => {
    if (ignoreId && edge.id === ignoreId) return false;
    if ((edge.directed !== false) !== !!directed) return false;
    if (String(edge.type || '') !== String(type || '')) return false;
    if (directed) return edge.fromType === fromType && edge.from === fromId && edge.toType === toType && edge.to === toId;
    return new Set([thoughtEndpointKey(edge.fromType, edge.from), thoughtEndpointKey(edge.toType, edge.to)]).size
      === wanted.size && [thoughtEndpointKey(edge.fromType, edge.from), thoughtEndpointKey(edge.toType, edge.to)]
      .every(key => wanted.has(key));
  }) || null;
}

function thoughtSaveEdge(graph, value, existing) {
  const edge = existing || { id: newId('tx') };
  edge.fromType = value.fromType === 'chain' ? 'chain' : 'block';
  edge.from = String(value.from || '');
  edge.toType = value.toType === 'chain' ? 'chain' : 'block';
  edge.to = String(value.to || '');
  edge.type = String(value.type || '').trim();
  edge.directed = value.directed !== false;
  edge.note = String(value.note || '').trim();
  if (!edge.directed) {
    const a = thoughtEndpointKey(edge.fromType, edge.from), b = thoughtEndpointKey(edge.toType, edge.to);
    if (b < a) {
      [edge.fromType, edge.toType] = [edge.toType, edge.fromType];
      [edge.from, edge.to] = [edge.to, edge.from];
    }
  }
  if (!existing) graph.edges.push(edge);
  return edge;
}

function thoughtCreateGraph(options) {
  options = options || {};
  const store = thoughtStore();
  const graph = { id: newId('tg'), name: String(options.name || '').trim() || i18n.t('thought.untitled_graph'),
    blocks: [], chains: [], edges: [] };
  store.graphs.push(graph);
  store.active = graph.id;
  return graph;
}

function thoughtDeleteGraph(id) {
  const store = thoughtStore();
  store.graphs = store.graphs.filter(graph => graph.id !== id);
  if (store.active === id) store.active = store.graphs.length ? store.graphs[0].id : '';
  return store;
}

function thoughtRenameGraph(id, name) {
  const graph = thoughtGraph(id);
  const value = String(name || '').trim();
  if (!graph || !value) return false;
  graph.name = value;
  return true;
}

function thoughtDuplicateGraph(id) {
  const source = thoughtGraph(id);
  if (!source) return null;
  const copy = { id: newId('tg'), name: source.name + i18n.t('thought.copy_suffix'), blocks: [], chains: [], edges: [] };
  const blockIds = new Map(), chainIds = new Map();
  (source.blocks || []).forEach(block => {
    const next = { ...block, id: newId('tb') };
    blockIds.set(block.id, next.id);
    copy.blocks.push(next);
  });
  copy.blocks.forEach(block => { if (block.parent) block.parent = blockIds.get(block.parent) || ''; });
  (source.chains || []).forEach(chain => {
    const next = { id: newId('tc'), blocks: chain.blocks.map(blockId => blockIds.get(blockId)).filter(Boolean) };
    chainIds.set(chain.id, next.id);
    copy.chains.push(next);
  });
  (source.edges || []).forEach(edge => {
    const next = { ...edge, id: newId('tx') };
    if (next.fromType === 'chain') next.from = chainIds.get(next.from);
    else next.from = blockIds.get(next.from);
    if (next.toType === 'chain') next.to = chainIds.get(next.to);
    else next.to = blockIds.get(next.to);
    if (next.from && next.to) copy.edges.push(next);
  });
  thoughtStore().graphs.push(copy);
  thoughtStore().active = copy.id;
  return copy;
}

// ═══════════════════════════════════════════
// 几何与绘制辅助
// ═══════════════════════════════════════════
function thoughtWrap(text, perLine, maxLines) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [''];
  const lines = [];
  let line = '', width = 0;
  for (const char of clean) {
    const charWidth = /[\u3000-\u9fff\uff00-\uffef]/.test(char) ? 1 : 0.55;
    if (width + charWidth > perLine && line) {
      lines.push(line);
      line = '';
      width = 0;
      if (lines.length === maxLines) break;
    }
    line += char;
    width += charWidth;
  }
  if (lines.length < maxLines && line) lines.push(line);
  const shown = lines.join('').length;
  if (shown < clean.length && lines.length) {
    lines[lines.length - 1] = lines[lines.length - 1].slice(0, Math.max(1, perLine - 1)) + '…';
  }
  return lines.length ? lines : [''];
}

/** 积木外形：下边和右边凸出，上边和左边收进；四边都能拼接。 */
function thoughtBlockPath(w, h) {
  const r = 14, tab = THOUGHT_TAB, cx = w / 2, cy = Math.min(THOUGHT_TAB_Y, h / 2), neck = 9;
  return [
    'M', r, 0, 'H', cx - neck,
    'C', cx - neck, tab * 0.55, cx - 5, tab, cx, tab,
    'C', cx + 5, tab, cx + neck, tab * 0.55, cx + neck, 0,
    'H', w - r, 'Q', w, 0, w, r,
    'V', cy - neck,
    'C', w + tab * 0.55, cy - neck, w + tab, cy - 5, w + tab, cy,
    'C', w + tab, cy + 5, w + tab * 0.55, cy + neck, w, cy + neck,
    'V', h - r, 'Q', w, h, w - r, h,
    'H', cx + neck,
    'C', cx + neck, h + tab * 0.55, cx + 5, h + tab, cx, h + tab,
    'C', cx - 5, h + tab, cx - neck, h + tab * 0.55, cx - neck, h,
    'H', r, 'Q', 0, h, 0, h - r,
    'V', cy + neck,
    'C', tab * 0.55, cy + neck, tab, cy + 5, tab, cy,
    'C', tab, cy - 5, tab * 0.55, cy - neck, 0, cy - neck,
    'V', r, 'Q', 0, 0, r, 0, 'Z'
  ].join(' ');
}

function thoughtEdgePath(w, h, side) {
  const tab = THOUGHT_TAB, cx = w / 2, cy = Math.min(THOUGHT_TAB_Y, h / 2), neck = 9;
  if (side === 'right') {
    return ['M', w, 14, 'V', cy - neck,
      'C', w + tab * 0.55, cy - neck, w + tab, cy - 5, w + tab, cy,
      'C', w + tab, cy + 5, w + tab * 0.55, cy + neck, w, cy + neck, 'V', h - 14].join(' ');
  }
  if (side === 'left') {
    return ['M', 0, h - 14, 'V', cy + neck,
      'C', tab * 0.55, cy + neck, tab, cy + 5, tab, cy,
      'C', tab, cy - 5, tab * 0.55, cy - neck, 0, cy - neck, 'V', 14].join(' ');
  }
  if (side === 'top') {
    return ['M', 14, 0, 'H', cx - neck,
      'C', cx - neck, tab * 0.55, cx - 5, tab, cx, tab,
      'C', cx + 5, tab, cx + neck, tab * 0.55, cx + neck, 0, 'H', w - 14].join(' ');
  }
  return ['M', w - 14, h, 'H', cx + neck,
    'C', cx + neck, h + tab * 0.55, cx + 5, h + tab, cx, h + tab,
    'C', cx - 5, h + tab, cx - neck, h + tab * 0.55, cx - neck, h, 'H', 14].join(' ');
}

function thoughtClip(text, length) {
  const value = String(text == null ? '' : text);
  return value.length > length ? value.slice(0, Math.max(1, length - 1)) + '…' : value;
}

// ═══════════════════════════════════════════
// 对话框：添加 / 编辑积木，关联
// ═══════════════════════════════════════════
function thoughtTypeChooser(options) {
  options = options || {};
  const initial = String(options.value || 'event');
  const allowRecord = options.allowRecord !== false;
  const known = THOUGHT_BLOCK_TYPES.includes(initial);
  const custom = !known;
  const choices = ['event', 'scene', 'constraint', 'hint', 'note'];
  if (allowRecord) choices.push('record');
  const select = h('select', { name: 'thought-type', value: custom ? '__custom' : initial,
    'aria-label': i18n.t('thought.block_type') },
    choices.map(value => h('option', { value, text: thoughtTypeLabel(value),
      selected: (!custom && value === initial) }))
      .concat([h('option', { value: '__custom', text: i18n.t('thought.type_custom'),
        selected: custom })]));
  const input = h('input', { type: 'text', name: 'thought-type-custom', maxlength: 80,
    value: custom ? initial : '', placeholder: i18n.t('thought.type_custom_placeholder'),
    'aria-label': i18n.t('thought.type_custom') });
  const row = h('div', { class: 'field thought-custom-type' },
    h('label', { text: i18n.t('thought.type_custom') }), input);
  const sync = () => { row.hidden = select.value !== '__custom'; };
  select.addEventListener('change', sync);
  sync();
  const node = h('div', { class: 'field' },
    h('label', { text: i18n.t('thought.block_type') }), select, row);
  return {
    node, select, input,
    getType: () => select.value === '__custom' ? input.value.trim() : select.value,
    sync
  };
}

function thoughtBlockDialog(graph, options, done) {
  options = options || {};
  const parentId = options.parentId || '';
  const lockedType = parentId ? 'record' : '';
  const chooser = lockedType ? null : thoughtTypeChooser({
    value: THOUGHT_BLOCK_TYPES.includes(options.type) ? options.type : 'event'
  });
  let type = lockedType || (chooser ? chooser.getType() : 'event');
  const titleInput = h('input', { type: 'text', name: 'thought-title', maxlength: 160, value: options.title || '',
    placeholder: i18n.t('thought.title_placeholder'), 'aria-label': i18n.t('thought.block_title') });
  const titleRow = h('div', { class: 'field' }, h('label', { text: i18n.t('thought.block_title') }), titleInput);
  const textArea = h('textarea', { name: 'thought-text', rows: parentId ? 6 : 5, maxlength: 8000,
    placeholder: i18n.t('thought.text_placeholder'), 'aria-label': i18n.t('thought.block_text') });
  const textLabel = h('label', { text: i18n.t(parentId ? 'thought.record_supplement' : 'thought.block_text') });
  const textRow = h('div', { class: 'field' }, textLabel, textArea);
  const collections = thoughtCollections();
  const collectionSelect = h('select', { name: 'thought-collection', value: collections[0]?.id || '',
    'aria-label': i18n.t('thought.record_collection') },
    collections.map(item => h('option', { value: item.id, text: item.label })));
  const recordSelect = h('select', { name: 'thought-record', 'aria-label': i18n.t('thought.pick_record') });
  const recordHint = h('div', { class: 'small muted thought-record-hint' });
  const recordRow = h('div', { class: 'field thought-record-fields' },
    h('label', { text: i18n.t('thought.pick_record') }),
    h('div', { class: 'thought-record-pair' }, collectionSelect, recordSelect),
    recordHint);
  const chainSelect = lockedType ? null : h('select', { name: 'thought-chain', value: options.chainId || '',
    'aria-label': i18n.t('thought.block_group') },
    [h('option', { value: '', text: i18n.t('thought.new_group') })]
      .concat(graph.chains.map(chain => h('option', {
        value: chain.id, text: thoughtGroupLabel(graph, chain.id), selected: chain.id === options.chainId
      }))));
  const chainRow = chainSelect ? h('div', { class: 'field' }, h('label', { text: i18n.t('thought.block_group') }), chainSelect) : null;

  const fillRecords = () => {
    clear(recordSelect);
    const items = thoughtRecordsOf(collectionSelect.value);
    items.forEach(item => recordSelect.appendChild(h('option', {
      value: item.id, text: item.name + (item.category ? ' · ' + item.category : '')
    })));
    recordSelect.disabled = !items.length;
    recordHint.textContent = items.length ? i18n.t('thought.record_fixed_hint') : i18n.t('thought.no_records');
  };
  collectionSelect.addEventListener('change', fillRecords);
  fillRecords();

  const syncType = () => {
    if (chooser) type = chooser.getType();
    const record = type === 'record';
    titleRow.hidden = record;
    recordRow.hidden = !record;
    textLabel.textContent = i18n.t(record ? 'thought.record_supplement' : 'thought.block_text');
    textArea.placeholder = i18n.t(record ? 'thought.record_placeholder' : 'thought.text_placeholder');
  };
  if (chooser) chooser.select.addEventListener('change', syncType);
  syncType();

  let dialog = null;
  const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
    type = lockedType || (chooser ? chooser.getType() : 'event');
    if (!type) { toast(i18n.t('thought.type_required'), 'err'); chooser?.input.focus?.(); return; }
    if (chooser && chooser.select.value === '__custom' && type.toLowerCase() === 'record') {
      toast(i18n.t('thought.type_record_reserved'), 'err'); chooser.input.focus?.(); return;
    }
    if (type === 'record') {
      if (!collectionSelect.value || !recordSelect.value) { toast(i18n.t('thought.record_required'), 'err'); recordSelect.focus?.(); return; }
    } else if (!titleInput.value.trim()) {
      toast(i18n.t('thought.title_required'), 'err'); titleInput.focus(); return;
    }
    const value = {
      type, title: titleInput.value.trim(), text: textArea.value,
      collection: collectionSelect.value, recordId: recordSelect.value
    };
    const chainId = chainSelect ? chainSelect.value : '';
    const block = thoughtAddBlock(graph, value, { chainId, parentId });
    if (!block) { toast(i18n.t('thought.record_required'), 'err'); return; }
    dialog.close();
    if (done) done(block);
  } });
  dialog = modal(i18n.t(parentId ? 'thought.insert_record' : 'thought.new_block'), h('div', { class: 'thought-block-form' },
    chooser ? chooser.node : null,
    titleRow, textRow, recordRow, chainRow),
    [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
  (chooser?.select || titleInput).focus?.();
  return dialog;
}

function thoughtEditBlockDialog(graph, block, done) {
  const record = block.type === 'record';
  const meta = thoughtBlockMeta(block);
  let dialog = null;
  if (record) {
    const textArea = h('textarea', { name: 'thought-text', rows: 8, maxlength: 8000,
      placeholder: i18n.t('thought.record_placeholder'), 'aria-label': i18n.t('thought.record_supplement') });
    textArea.value = block.text || '';
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      block.text = textArea.value;
      dialog.close();
      if (done) done(block);
    } });
    dialog = modal(i18n.t('thought.edit_record'), h('div', { class: 'thought-block-form' },
      h('div', { class: 'thought-fixed-record' },
        h('span', { class: 'thought-kind-badge kind-record', text: thoughtBlockBadge(block) }),
        h('strong', { text: meta.title }),
        h('p', { class: 'small muted', text: i18n.t('thought.record_edit_hint') })),
      h('div', { class: 'field' }, h('label', { text: i18n.t('thought.record_supplement') }), textArea)),
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    textArea.focus?.();
    return dialog;
  }
  const chooser = thoughtTypeChooser({ value: block.type, allowRecord: false });
  const titleInput = h('input', { type: 'text', name: 'thought-title', maxlength: 160, value: block.title || '',
    placeholder: i18n.t('thought.title_placeholder') });
  const textArea = h('textarea', { name: 'thought-text', rows: 9, maxlength: 8000,
    placeholder: i18n.t('thought.text_placeholder') });
  textArea.value = block.text || '';
  const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
    const title = titleInput.value.trim();
    if (!title) { toast(i18n.t('thought.title_required'), 'err'); titleInput.focus(); return; }
    const type = chooser.getType();
    if (!type) { toast(i18n.t('thought.type_required'), 'err'); chooser.input.focus?.(); return; }
    if (chooser.select.value === '__custom' && type.toLowerCase() === 'record') {
      toast(i18n.t('thought.type_record_reserved'), 'err'); chooser.input.focus?.(); return;
    }
    block.type = type;
    block.title = title;
    block.text = textArea.value;
    dialog.close();
    if (done) done(block);
  } });
  dialog = modal(i18n.t('thought.edit_block'), h('div', { class: 'thought-block-form' },
    chooser.node,
    h('div', { class: 'field' }, h('label', { text: i18n.t('thought.block_title') }), titleInput),
    h('div', { class: 'field' }, h('label', { text: i18n.t('thought.block_text') }), textArea)),
    [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
  titleInput.focus();
  return dialog;
}

// ═══════════════════════════════════════════
// 画布
// ═══════════════════════════════════════════
function thoughtCanvas(graph, options) {
  options = options || {};
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  graph.blocks = Array.isArray(graph.blocks) ? graph.blocks : [];
  graph.chains = Array.isArray(graph.chains) ? graph.chains : [];
  graph.edges = Array.isArray(graph.edges) ? graph.edges : [];

  const viewStore = state.ui.thoughtViews = state.ui.thoughtViews || {};
  const viewKey = [state.activeNovelId || '', graph.id].join('|');
  const ui = viewStore[viewKey] = viewStore[viewKey] || {
    zoom: 1, pan: null, selected: null, selectedChain: null, linking: null
  };

  const wrap = h('section', { class: 'thought-graph', 'aria-label': i18n.t('thought.canvas_label') });
  const canvas = h('div', { class: 'thought-canvas' });
  const info = h('div', { class: 'thought-info' });
  const countEl = h('span', { class: 'small muted thought-count' });
  const markerId = 'thought-arrow-' + (++thoughtMarkerSeq);
  let svg = null, layer = null, linkPreview = null, refreshEdges = () => {};
  let blockEls = new Map();
  let chainEls = new Map();
  let suppressClick = false;

  const svgNode = (tag, props = {}, ...children) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(props).forEach(([key, value]) => {
      if (value === null || value === undefined || value === false) return;
      if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (key === 'class') el.setAttribute('class', value);
      else el.setAttribute(key, String(value));
    });
    children.forEach(child => {
      if (child === null || child === undefined || child === false) return;
      el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return el;
  };
  const textNode = (x, y, cls, value, anchor) => svgNode('text', {
    x, y, class: cls, ...(anchor ? { 'text-anchor': anchor } : {})
  }, String(value == null ? '' : value));

  const applyTransform = () => {
    if (!layer || !ui.pan) return;
    layer.setAttribute('transform', 'translate(' + ui.pan.x + ' ' + ui.pan.y + ') scale(' + ui.zoom + ')');
  };
  const zoomTo = nextZoom => {
    const old = ui.zoom || 1;
    const next = Math.max(0.35, Math.min(2.4, nextZoom));
    if (next === old) return;
    const cx = THOUGHT_WIDTH / 2, cy = THOUGHT_HEIGHT / 2;
    ui.pan = {
      x: cx - (cx - (ui.pan?.x || 0)) * (next / old),
      y: cy - (cy - (ui.pan?.y || 0)) * (next / old)
    };
    ui.zoom = next;
    applyTransform();
  };

  const svgPoint = event => {
    if (svg && typeof svg.createSVGPoint === 'function' && typeof svg.getScreenCTM === 'function') {
      try {
        const point = svg.createSVGPoint();
        point.x = event.clientX; point.y = event.clientY;
        const transformed = point.matrixTransform(svg.getScreenCTM().inverse());
        return { x: transformed.x, y: transformed.y };
      } catch (error) { /* fall through */ }
    }
    const rect = svg && typeof svg.getBoundingClientRect === 'function'
      ? svg.getBoundingClientRect() : { left: 0, top: 0, width: THOUGHT_WIDTH, height: THOUGHT_HEIGHT };
    return {
      x: (event.clientX - rect.left) * THOUGHT_WIDTH / (rect.width || THOUGHT_WIDTH),
      y: (event.clientY - rect.top) * THOUGHT_HEIGHT / (rect.height || THOUGHT_HEIGHT)
    };
  };
  const virtualPoint = event => {
    const point = svgPoint(event);
    return { x: (point.x - (ui.pan?.x || 0)) / (ui.zoom || 1), y: (point.y - (ui.pan?.y || 0)) / (ui.zoom || 1) };
  };

  const endpointRect = (type, id) => {
    if (type === 'chain') {
      const chain = graph.chains.find(item => item.id === id);
      return chain ? thoughtChainRect(graph, chain) : null;
    }
    const block = thoughtFindBlock(graph, id);
    if (!block) return null;
    if (block.parent) {
      const parent = thoughtFindBlock(graph, block.parent);
      if (!parent) return null;
      const index = thoughtChildren(graph, parent.id).findIndex(item => item.id === block.id);
      return { x: parent.x + 14, y: parent.y + THOUGHT_CHILD_START + Math.max(0, index) * THOUGHT_CHILD_STEP,
        w: THOUGHT_CHILD_W, h: THOUGHT_CHILD_H };
    }
    return thoughtTopRect(graph, block);
  };
  const centerOf = rect => ({ x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 });
  const rectAnchor = (rect, toward) => {
    const cx = rect.x + rect.w / 2, cy = rect.y + rect.h / 2;
    const dx = toward.x - cx, dy = toward.y - cy;
    const length = Math.max(1e-6, Math.hypot(dx, dy));
    const ux = dx / length, uy = dy / length;
    const scale = 1 / Math.max(1e-6, Math.hypot(ux / (rect.w / 2), uy / (rect.h / 2)));
    return { x: cx + ux * scale, y: cy + uy * scale };
  };

  const queryAll = selector => {
    try { return Array.from(svg?.querySelectorAll(selector) || []); } catch (error) { return []; }
  };

  const clearDockHighlight = () => {
    queryAll('.thought-block').forEach(el => {
      el.classList.remove('dock-left', 'dock-right', 'dock-top', 'dock-bottom');
    });
  };
  const showDockHighlight = snap => {
    clearDockHighlight();
    if (!snap) return;
    const source = blockEls.get(snap.blockId), target = blockEls.get(snap.targetBlockId);
    if (source) source.classList.add('dock-' + snap.side);
    if (target) target.classList.add('dock-' + snap.targetSide);
  };

  const openEdgeDialog = (from, to, existing) => {
    const source = existing ? { type: existing.fromType || 'block', id: existing.from } : from;
    const target = existing ? { type: existing.toType || 'block', id: existing.to } : to;
    if (!thoughtEndpointValid(graph, source.type, source.id) || !thoughtEndpointValid(graph, target.type, target.id)) {
      toast(i18n.t('thought.edge_missing'), 'err'); return;
    }
    const endpointInfo = endpoint => endpoint.type === 'chain'
      ? { title: thoughtGroupLabel(graph, endpoint.id), meta: i18n.t('thought.group_badge') }
      : (() => {
        const block = thoughtFindBlock(graph, endpoint.id);
        if (!block) return { title: i18n.t('thought.missing_record'), meta: '' };
        const meta = thoughtBlockMeta(block);
        return { title: meta.title, meta: meta.typeLabel + (meta.category ? ' · ' + meta.category : '') };
      })();
    const a = endpointInfo(source), b = endpointInfo(target);
    const kind = h('input', { type: 'text', name: 'thought-edge-type', maxlength: 80,
      value: existing ? existing.type || '' : i18n.t('thought.default_type'), list: 'thought-edge-types',
      'aria-label': i18n.t('thought.edge_type') });
    const direction = h('select', { name: 'thought-edge-direction',
      value: existing && existing.directed === false ? 'both' : 'out',
      'aria-label': i18n.t('thought.edge_direction') },
      [['out', i18n.t('thought.edge_out')], ['in', i18n.t('thought.edge_in')], ['both', i18n.t('thought.edge_both')]]
        .map(([value, text]) => h('option', { value, text, selected: value === (existing && existing.directed === false ? 'both' : 'out') })));
    const note = h('textarea', { name: 'thought-edge-note', rows: 3, maxlength: 2000, 'aria-label': i18n.t('thought.edge_note') });
    note.value = existing ? existing.note || '' : '';
    const arrow = h('span', { class: 'thought-arrow-glyph', 'aria-hidden': 'true' });
    const syncArrow = () => { arrow.textContent = direction.value === 'in' ? '←' : direction.value === 'both' ? '↔' : '→'; };
    direction.addEventListener('change', syncArrow);
    syncArrow();
    const body = h('div', { class: 'thought-edge-dialog' },
      h('div', { class: 'thought-pair' },
        h('section', { class: 'thought-endpoint current' },
          h('span', { class: 'thought-endpoint-role', text: i18n.t('thought.edge_from') }),
          h('strong', { class: 'thought-endpoint-name', text: a.title }),
          h('span', { class: 'thought-endpoint-meta', text: a.meta })),
        h('div', { class: 'thought-pair-arrow' }, arrow),
        h('section', { class: 'thought-endpoint target' },
          h('span', { class: 'thought-endpoint-role', text: i18n.t('thought.edge_to') }),
          h('strong', { class: 'thought-endpoint-name', text: b.title }),
          h('span', { class: 'thought-endpoint-meta', text: b.meta }))),
      h('div', { class: 'thought-fields' },
        h('div', { class: 'field' }, h('label', { text: i18n.t('thought.edge_type') }), kind),
        h('div', { class: 'field' }, h('label', { text: i18n.t('thought.edge_direction') }), direction),
        h('div', { class: 'field thought-note-field' }, h('label', { text: i18n.t('thought.edge_note') }), note)),
      h('datalist', { id: 'thought-edge-types' },
        i18n.t('thought.suggestions').split('|').map(item => h('option', { value: item }))));
    let dialog = null;
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const type = kind.value.trim();
      if (!type) { toast(i18n.t('thought.edge_required'), 'err'); kind.focus(); return; }
      const directed = direction.value !== 'both';
      let fromType = source.type, fromId = source.id, toType = target.type, toId = target.id;
      if (direction.value === 'in') {
        [fromType, toType] = [toType, fromType];
        [fromId, toId] = [toId, fromId];
      }
      const duplicate = thoughtFindEdge(graph, fromType, fromId, toType, toId, type, directed, existing?.id);
      if (duplicate) { toast(i18n.t('thought.edge_duplicate'), 'err'); return; }
      dialog.close();
      thoughtSaveEdge(graph, { fromType, from: fromId, toType, to: toId, type, directed, note: note.value }, existing);
      thoughtTouch(); onChange(); draw();
      toast(i18n.t(existing ? 'thought.edge_updated' : 'thought.edge_added'), 'ok');
    } });
    dialog = modal(i18n.t(existing ? 'thought.edge_edit' : 'thought.edge_create'), body,
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    kind.focus(); kind.select?.();
  };

  const deleteBlockDialog = block => {
    const meta = thoughtBlockMeta(block);
    const children = thoughtChildren(graph, block.id);
    const removedIds = new Set([block.id, ...children.map(child => child.id)]);
    const count = (graph.edges || []).filter(edge =>
      (edge.fromType === 'block' && removedIds.has(edge.from)) || (edge.toType === 'block' && removedIds.has(edge.to)))
      .length;
    const text = children.length
      ? i18n.t('thought.delete_block_nested_confirm', { name: meta.title, items: children.length, count })
      : i18n.t(block.type === 'record' ? 'thought.delete_record_confirm' : 'thought.delete_block_confirm',
        { name: meta.title, count });
    confirmDialog(i18n.t('thought.delete_block'), text, () => {
      thoughtRemoveBlock(graph, block.id);
      if (ui.selected === block.id || removedIds.has(ui.selected)) ui.selected = null;
      thoughtTouch(); onChange(); draw();
      toast(i18n.t('thought.block_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: meta.title }), danger: true });
  };

  const deleteChainDialog = chain => {
    const label = thoughtGroupLabel(graph, chain.id);
    const removed = thoughtChainRemovalPreview(graph, chain.id);
    confirmDialog(i18n.t('thought.delete_group'), i18n.t('thought.delete_group_confirm', {
      name: label, blocks: removed.blocks, count: removed.links
    }), () => {
      thoughtRemoveChain(graph, chain.id);
      if (ui.selectedChain === chain.id) ui.selectedChain = null;
      thoughtTouch(); onChange(); draw();
      toast(i18n.t('thought.group_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: label }), danger: true });
  };

  const cancelLink = () => {
    ui.linking = null;
    wrap.classList.remove('thought-linking');
    if (linkPreview) linkPreview.setAttribute('opacity', '0');
  };
  const beginLink = endpoint => {
    cancelLink();
    ui.linking = { from: endpoint || null };
    wrap.classList.toggle('thought-linking', true);
    if (endpoint?.type === 'block') { ui.selected = endpoint.id; ui.selectedChain = null; }
    else if (endpoint?.type === 'chain') { ui.selectedChain = endpoint.id; ui.selected = null; }
    draw();
  };

  const detail = () => {
    clear(info);
    queryAll('.thought-block').forEach(el => el.classList.toggle('selected', el.dataset.block === ui.selected));
    queryAll('.thought-chain-handle').forEach(el => el.classList.toggle('selected', el.dataset.chain === ui.selectedChain));
    queryAll('.thought-edge').forEach(el => {
      const block = ui.selected, chain = ui.selectedChain;
      const related = (block && ((el.dataset.fromType === 'block' && el.dataset.from === block)
        || (el.dataset.toType === 'block' && el.dataset.to === block)))
        || (chain && ((el.dataset.fromType === 'chain' && el.dataset.from === chain)
          || (el.dataset.toType === 'chain' && el.dataset.to === chain)));
      el.classList.toggle('highlighted', !!related);
    });
    const source = ui.linking?.from;
    queryAll('.thought-block').forEach(el => el.classList.toggle('linking-source',
      !!source && source.type === 'block' && el.dataset.block === source.id));
    queryAll('.thought-chain-handle').forEach(el => el.classList.toggle('linking-source',
      !!source && source.type === 'chain' && el.dataset.chain === source.id));

    const chain = ui.selectedChain ? graph.chains.find(item => item.id === ui.selectedChain) : null;
    if (chain) {
      const label = thoughtGroupLabel(graph, chain.id);
      const removed = thoughtChainRemovalPreview(graph, chain.id);
      info.appendChild(h('div', { class: 'thought-info-head' },
        h('span', { class: 'thought-kind-badge kind-group', text: i18n.t('thought.group_badge') }),
        h('strong', { class: 'thought-info-title', text: label }),
        h('div', { class: 'inline thought-info-actions' },
          h('button', { class: 'mini', text: i18n.t('thought.add_block'), onclick: () => addBlockToChain(chain.id) }),
          h('button', { class: 'mini', text: i18n.t('thought.from_here_link'), onclick: () => beginLink({ type: 'chain', id: chain.id }) }),
          h('button', { class: 'mini danger', text: i18n.t('thought.delete_group'), onclick: () => deleteChainDialog(chain) }))));
      info.appendChild(h('div', { class: 'small muted',
        text: i18n.t('thought.group_info', { blocks: chain.blocks.length, nested: removed.nested, links: removed.links }) }));
      return;
    }
    const block = ui.selected ? thoughtFindBlock(graph, ui.selected) : null;
    if (!block) {
      info.appendChild(h('span', { class: 'small muted', text: i18n.t('thought.pick_hint') }));
      return;
    }
    const meta = thoughtBlockMeta(block);
    const owner = block.parent ? null : thoughtChainOf(graph, block.id);
    const actions = [
      h('button', { class: 'mini', text: i18n.t(block.type === 'record' ? 'thought.edit_record' : 'thought.edit_block'),
        onclick: () => openEdit(block) }),
      h('button', { class: 'mini', text: i18n.t('thought.from_here_link'), onclick: () => beginLink({ type: 'block', id: block.id }) })
    ];
    if (!block.parent) {
      actions.push(h('button', { class: 'mini', text: i18n.t('thought.insert_record'), onclick: () => insertRecord(block) }));
    } else {
      actions.push(h('button', { class: 'mini', text: i18n.t('thought.remove_from_scene'), onclick: () => {
        thoughtDetachBlock(graph, block.id);
        thoughtTouch(); onChange(); draw();
        toast(i18n.t('thought.record_moved_out'), 'ok');
      } }));
    }
    if (owner && owner.blocks.length > 1) {
      actions.push(h('button', { class: 'mini', text: i18n.t('thought.detach_block'), onclick: () => {
        thoughtDetachFromGroup(graph, block.id);
        thoughtTouch(); onChange(); draw();
        toast(i18n.t('thought.block_detached'), 'ok');
      } }));
    }
    actions.push(h('button', { class: 'mini danger', text: i18n.t('thought.delete_block'), onclick: () => deleteBlockDialog(block) }));
    info.appendChild(h('div', { class: 'thought-info-head' },
      h('span', { class: 'thought-kind-badge kind-' + thoughtBlockKindClass(block), text: thoughtBlockBadge(block) }),
      h('strong', { class: 'thought-info-title', text: meta.title }),
      h('div', { class: 'inline thought-info-actions' }, actions)));
    if (block.type === 'record') {
      info.appendChild(h('div', { class: 'small muted', text: i18n.t(block.parent ? 'thought.record_nested_hint' : 'thought.record_fixed_hint') }));
    } else if (!block.parent) {
      info.appendChild(h('div', { class: 'small muted', text: i18n.t('thought.insert_hint') }));
    }
    info.appendChild(h('div', { class: 'thought-info-detail',
      text: String(block.text || '').trim() || i18n.t(block.type === 'record' ? 'thought.no_supplement' : 'thought.no_text') }));
  };

  function openEdit(block) {
    thoughtEditBlockDialog(graph, block, () => {
      thoughtTouch(); onChange(); draw();
    });
  }
  function insertRecord(container) {
    thoughtBlockDialog(graph, { parentId: container.id }, () => {
      thoughtTouch(); onChange(); draw();
    });
  }
  function addBlockToChain(chainId) {
    thoughtBlockDialog(graph, { chainId }, block => {
      ui.selected = block?.id || null; ui.selectedChain = null;
      thoughtTouch(); onChange(); draw();
    });
  }
  function newBlock() {
    thoughtBlockDialog(graph, { chainId: '' }, block => {
      ui.selected = block?.id || null; ui.selectedChain = null;
      thoughtTouch(); onChange(); draw();
    });
  }
  function detachAndToast(block) {
    thoughtDetachFromGroup(graph, block.id);
    thoughtTouch(); onChange(); draw();
    toast(i18n.t('thought.block_detached'), 'ok');
  }

  /** 当前 DOM 与坐标一致时，开始一次拖拽。长按单块会把它从组里取下来。 */
  const attachDrag = (target, chain, block) => {
    if (!target) return;
    let state = null;
    const clearTimer = () => {
      if (state?.timer) { clearTimeout(state.timer); state.timer = null; }
    };
    const move = event => {
      if (!state || event.pointerId !== state.pointerId) return;
      const point = virtualPoint(event);
      const dx = point.x - state.point.x, dy = point.y - state.point.y;
      if (!state.moved && Math.hypot(dx, dy) > 3) {
        state.moved = true;
        clearTimer();
      }
      if (!state.moved) return;
      state.parts.forEach(part => {
        part.block.x = Math.round((part.x + dx) * 100) / 100;
        part.block.y = Math.round((part.y + dy) * 100) / 100;
        if (part.el) part.el.setAttribute('transform', 'translate(' + part.block.x + ' ' + part.block.y + ')');
      });
      state.extras.forEach(extra => {
        extra.el.setAttribute('transform', 'translate(' + (extra.x + dx) + ' ' + (extra.y + dy) + ')');
      });
      refreshEdges();
      showDockHighlight(thoughtFindSnap(graph, state.chainId));
    };
    target.addEventListener('pointerdown', event => {
      if (ui.linking || event.button !== 0) return;
      event.stopPropagation();
      const moving = graph.chains.find(item => item.id === chain.id);
      if (!moving) return;
      const parts = thoughtChainMembers(graph, moving).map(member => ({
        block: member, x: member.x, y: member.y, el: blockEls.get(member.id)
      })).filter(part => part.el);
      const handleEl = chainEls.get(chain.id)?.handle;
      const handleStart = handleEl?.getAttribute('transform') || '';
      const extra = [];
      if (handleEl) {
        const match = /translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)/.exec(handleStart);
        if (match) extra.push({ el: handleEl, x: Number(match[1]), y: Number(match[2]) });
      }
      const addEl = chainEls.get(chain.id)?.add;
      if (addEl) {
        const match = /translate\(([-0-9.]+)[ ,]+([-0-9.]+)\)/.exec(addEl.getAttribute('transform') || '');
        if (match) extra.push({ el: addEl, x: Number(match[1]), y: Number(match[2]) });
      }
      state = {
        pointerId: event.pointerId, chainId: moving.id, blockId: block?.id || '',
        point: virtualPoint(event), parts, extras: extra, moved: false, longPress: false, timer: null
      };
      if (block && moving.blocks.length > 1) {
        state.timer = setTimeout(() => {
          if (!state || state.moved) return;
          const next = thoughtDetachFromGroup(graph, block.id);
          if (!next) return;
          state.chainId = next.id;
          state.longPress = true;
          suppressClick = true;
          state.parts = state.parts.filter(part => part.block.id === block.id);
          state.extras = [];
          const part = state.parts[0];
          if (part?.el) part.el.classList.add('thought-picked');
        }, THOUGHT_LONGPRESS);
      }
      target.setPointerCapture?.(event.pointerId);
    });
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', event => {
      if (!state || event.pointerId !== state.pointerId) return;
      move(event);
      const moved = state.moved, chainId = state.chainId, longPress = state.longPress;
      clearTimer(); clearDockHighlight();
      state = null;
      target.releasePointerCapture?.(event.pointerId);
      // macOS 的 Ctrl+左键会产生 contextmenu 而没有 click。松开时才取下，避免误判拖动。
      if (!moved && !longPress && block && chain.blocks.length > 1 &&
          !ui.linking && (event.ctrlKey || event.metaKey)) {
        detachAndToast(block);
        return;
      }
      if (moved) {
        const snap = thoughtFindSnap(graph, chainId);
        if (snap) thoughtApplySnap(graph, chainId, snap);
      }
      if (moved || longPress) {
        thoughtTouch(); onChange(); suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 350);
        draw();
      }
    });
    target.addEventListener('pointercancel', () => {
      if (!state) return;
      const changed = state.moved || state.longPress;
      clearTimer(); clearDockHighlight();
      if (state.longPress) {
        thoughtTouch(); onChange(); draw();
      }
      state = null;
      if (changed) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 350); }
    });
    target.addEventListener('lostpointercapture', () => {
      if (!state) return;
      clearTimer(); clearDockHighlight();
      state = null;
    });
  };

  const linkTo = endpoint => {
    if (!ui.linking) return false;
    const from = ui.linking.from;
    if (!from) {
      ui.linking.from = endpoint;
      if (endpoint.type === 'block') { ui.selected = endpoint.id; ui.selectedChain = null; }
      else { ui.selectedChain = endpoint.id; ui.selected = null; }
      draw();
      return true;
    }
    if (from.type === endpoint.type && from.id === endpoint.id) return true;
    ui.linking = null;
    wrap.classList.remove('thought-linking');
    openEdgeDialog(from, endpoint, null);
    draw();
    return true;
  };

  const draw = () => {
    clear(canvas);
    svg = null; layer = null; linkPreview = null;
    blockEls = new Map(); chainEls = new Map();
    if (ui.selected && !thoughtFindBlock(graph, ui.selected)) ui.selected = null;
    if (ui.selectedChain && !graph.chains.some(chain => chain.id === ui.selectedChain)) ui.selectedChain = null;
    const layout = thoughtLayout(graph);
    countEl.textContent = i18n.t('thought.map_counts', {
      blocks: graph.blocks.length, groups: graph.chains.length, links: graph.edges.length
    });
    if (!graph.blocks.length) {
      clear(info);
      canvas.appendChild(h('div', { class: 'thought-empty-stage' },
        h('strong', { text: i18n.t('thought.stage_empty_title') }),
        h('p', { class: 'small muted', text: i18n.t('thought.stage_empty_desc') }),
        h('button', { class: 'primary', text: i18n.t('thought.add_block'), onclick: () => newBlock() })));
      return;
    }
    if (!ui.pan) ui.pan = thoughtFitPan(layout, ui.zoom || 1);
    svg = svgNode('svg', {
      viewBox: '0 0 ' + THOUGHT_WIDTH + ' ' + THOUGHT_HEIGHT,
      class: 'thought-svg', role: 'group', 'aria-label': i18n.t('thought.canvas_label')
    });
    layer = svgNode('g', { class: 'thought-layer' });
    svg.appendChild(svgNode('defs', {}, svgNode('marker', {
      id: markerId, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse'
    }, svgNode('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'thought-arrow' }))));
    svg.appendChild(layer);
    applyTransform();
    const edgeLayer = svgNode('g', { class: 'thought-edges' });
    const chainLayer = svgNode('g', { class: 'thought-chains' });
    layer.append(chainLayer, edgeLayer);

    const pairCounts = new Map(), edgeIndex = new Map();
    graph.edges.forEach(edge => {
      const pair = [thoughtEndpointKey(edge.fromType, edge.from), thoughtEndpointKey(edge.toType, edge.to)].sort().join('|');
      edgeIndex.set(edge.id, pairCounts.get(pair) || 0);
      pairCounts.set(pair, (pairCounts.get(pair) || 0) + 1);
    });
    const edgeGeometry = edge => {
      const aRect = endpointRect(edge.fromType || 'block', edge.from);
      const bRect = endpointRect(edge.toType || 'block', edge.to);
      if (!aRect || !bRect) return null;
      const a = centerOf(aRect), b = centerOf(bRect);
      const start = rectAnchor(aRect, b), end = rectAnchor(bRect, a);
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.max(1e-6, Math.hypot(dx, dy));
      const ux = dx / length, uy = dy / length;
      const back = edge.directed === false ? 0 : 8;
      const ex = end.x - ux * back, ey = end.y - uy * back;
      const index = edgeIndex.get(edge.id) || 0;
      const bend = index ? 44 * Math.ceil(index / 2) * (index % 2 ? 1 : -1) : 0;
      const cx = (start.x + ex) / 2 - uy * bend, cy = (start.y + ey) / 2 + ux * bend;
      return {
        d: 'M' + start.x + ',' + start.y + ' Q' + cx + ',' + cy + ' ' + ex + ',' + ey,
        lx: (start.x + 2 * cx + ex) / 4, ly: (start.y + 2 * cy + ey) / 4 - 6
      };
    };
    const updates = [];
    graph.edges.forEach(edge => {
      const group = svgNode('g', {
        class: 'thought-edge', 'data-edge': edge.id,
        'data-from-type': edge.fromType || 'block', 'data-to-type': edge.toType || 'block',
        'data-from': edge.from, 'data-to': edge.to, role: 'button', tabindex: '0',
        onclick: event => { if (event) event.stopPropagation(); cancelLink(); openEdgeDialog(null, null, edge); },
        oncontextmenu: event => {
          event.preventDefault(); event.stopPropagation(); cancelLink();
          contextMenu([
            { label: i18n.t('thought.edge_edit'), run: () => openEdgeDialog(null, null, edge) },
            { label: i18n.t('thought.unlink'), danger: true, run: () => confirmDialog(i18n.t('thought.unlink'), i18n.t('thought.unlink_confirm'), () => {
              graph.edges = graph.edges.filter(item => item.id !== edge.id);
              thoughtTouch(); onChange(); draw();
            }) }
          ], event);
        },
        onkeydown: event => { if (event.key === 'Enter') { event.preventDefault(); cancelLink(); openEdgeDialog(null, null, edge); } }
      });
      const geometry = edgeGeometry(edge);
      if (!geometry) return;
      const line = svgNode('path', {
        d: geometry.d, fill: 'none', class: 'thought-edge-line',
        ...(edge.directed === false ? {} : { 'marker-end': 'url(#' + markerId + ')' })
      });
      const hit = svgNode('path', {
        d: geometry.d, fill: 'none', stroke: '#000', 'stroke-opacity': 0, class: 'thought-edge-hit',
        'stroke-width': 16, 'pointer-events': 'stroke'
      });
      const label = svgNode('text', { x: geometry.lx, y: geometry.ly, 'text-anchor': 'middle', class: 'thought-edge-label' }, edge.type || '');
      const update = () => {
        const next = edgeGeometry(edge);
        if (!next) return;
        line.setAttribute('d', next.d); hit.setAttribute('d', next.d);
        label.setAttribute('x', next.lx); label.setAttribute('y', next.ly);
      };
      group.appendChild(hit); group.appendChild(line); group.appendChild(label);
      edgeLayer.appendChild(group);
      updates.push(update);
    });
    refreshEdges = () => updates.forEach(update => update());

    layout.chains.forEach(cl => {
      const chain = cl.chain;
      const group = svgNode('g', { class: 'thought-chain', 'data-chain': chain.id });
      chainLayer.appendChild(group);

      const handle = svgNode('g', {
        class: 'thought-chain-handle' + (ui.selectedChain === chain.id ? ' selected' : ''),
        'data-chain': chain.id, role: 'button', tabindex: '0',
        'aria-label': thoughtGroupLabel(graph, chain.id),
        transform: 'translate(' + cl.x + ' ' + (cl.y - 32) + ')'
      });
      const handleLabel = thoughtGroupLabel(graph, chain.id);
      const handleWidth = Math.max(72, handleLabel.length * 13 + 26);
      handle.appendChild(svgNode('rect', { class: 'thought-chain-handle-shape', x: 0, y: 0,
        width: handleWidth, height: 22, rx: 8 }));
      for (let i = 0; i < 3; i += 1) {
        handle.appendChild(svgNode('circle', { class: 'thought-chain-grip', cx: 10, cy: 6 + i * 5, r: 1.4 }));
      }
      handle.appendChild(svgNode('text', { x: 20, y: 15, class: 'thought-chain-handle-label' }, handleLabel));
      handle.appendChild(svgNode('title', {}, i18n.t('thought.group_handle_hint')));
      attachDrag(handle, chain, null);
      handle.addEventListener('click', event => {
        if (suppressClick) return;
        event.stopPropagation();
        if (ui.linking) { linkTo({ type: 'chain', id: chain.id }); return; }
        ui.selectedChain = chain.id; ui.selected = null; detail();
      });
      handle.addEventListener('contextmenu', event => {
        event.preventDefault(); event.stopPropagation(); cancelLink();
        contextMenu([
          { label: i18n.t('thought.add_block'), run: () => addBlockToChain(chain.id) },
          { label: i18n.t('thought.from_here_link'), run: () => beginLink({ type: 'chain', id: chain.id }) },
          { label: i18n.t('thought.delete_group'), danger: true, run: () => deleteChainDialog(chain) }
        ], event);
      });
      handle.addEventListener('keydown', event => {
        if (event.key === 'Enter') { event.preventDefault(); ui.selectedChain = chain.id; ui.selected = null; detail(); }
      });
      group.appendChild(handle);

      cl.items.forEach(box => {
        const block = box.block;
        const meta = thoughtBlockMeta(block);
        const kindClass = thoughtBlockKindClass(block);
        const blockGroup = svgNode('g', {
          class: 'thought-block kind-' + kindClass + (ui.selected === block.id ? ' selected' : ''),
          'data-block': block.id, transform: 'translate(' + box.x + ' ' + box.y + ')',
          role: 'button', tabindex: '0', 'aria-label': thoughtBlockBadge(block) + '｜' + meta.title
        });
        blockEls.set(block.id, blockGroup);
        blockGroup.appendChild(svgNode('path', { d: thoughtBlockPath(box.w, box.h), class: 'thought-block-shape' }));
        ['left', 'right', 'top', 'bottom'].forEach(side => {
          blockGroup.appendChild(svgNode('path', {
            d: thoughtEdgePath(box.w, box.h, side), class: 'thought-dock-edge side-' + side
          }));
        });
        const padLeft = 24, padRight = 18, inner = box.w - padLeft - padRight;
        blockGroup.appendChild(textNode(padLeft, 22, 'thought-block-kind', thoughtClip(thoughtBlockBadge(block), 30)));
        const titleLines = thoughtWrap(meta.title, Math.max(8, Math.floor(inner / 13)), 2);
        titleLines.forEach((line, lineIndex) => blockGroup.appendChild(textNode(padLeft,
          titleLines.length > 1 ? (lineIndex ? 60 : 44) : 45, 'thought-block-title', line)));
        const textLines = thoughtWrap(block.text || '', Math.max(10, Math.floor(inner / 10)), 1);
        blockGroup.appendChild(textNode(padLeft, 82, 'thought-block-text', textLines[0]));
        blockGroup.appendChild(svgNode('title', {}, thoughtBlockBadge(block) + '｜' + meta.title + (block.text ? '\n' + block.text : '')));
        if (box.children.length) {
          blockGroup.appendChild(svgNode('line', { class: 'thought-child-divider', x1: 20, y1: 96, x2: box.w - 20, y2: 96 }));
        }
        attachDrag(blockGroup, chain, block);
        blockGroup.addEventListener('click', event => {
          if (suppressClick) return;
          if (ui.linking) { event.stopPropagation(); linkTo({ type: 'block', id: block.id }); return; }
          ui.selected = block.id; ui.selectedChain = null;
          if (event) event.stopPropagation();
          detail();
        });
        blockGroup.addEventListener('dblclick', event => {
          event?.stopPropagation();
          if (suppressClick) return;
          openEdit(block);
        });
        blockGroup.addEventListener('contextmenu', event => {
          event.preventDefault(); event.stopPropagation();
          if (suppressClick || (event.ctrlKey && event.button === 0 && chain.blocks.length > 1)) return;
          cancelLink();
          const items = [
            { label: i18n.t(block.type === 'record' ? 'thought.edit_record' : 'thought.edit_block'), run: () => openEdit(block) },
            { label: i18n.t('thought.from_here_link'), run: () => beginLink({ type: 'block', id: block.id }) },
            { label: i18n.t('thought.insert_record'), run: () => insertRecord(block) }
          ];
          const owner = thoughtChainOf(graph, block.id);
          if (owner && owner.blocks.length > 1) items.push({ label: i18n.t('thought.detach_block'), run: () => detachAndToast(block) });
          items.push({ label: i18n.t('thought.delete_block'), danger: true, run: () => deleteBlockDialog(block) });
          contextMenu(items, event);
        });
        blockGroup.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); ui.selected = block.id; ui.selectedChain = null; detail(); }
          if (event.key === ' ') { event.preventDefault(); openEdit(block); }
        });
        group.appendChild(blockGroup);

        box.children.forEach(child => {
          const childMeta = thoughtBlockMeta(child.block);
          const childGroup = svgNode('g', {
            class: 'thought-block thought-child kind-record' + (ui.selected === child.block.id ? ' selected' : ''),
            'data-block': child.block.id, transform: 'translate(' + (child.x - box.x) + ' ' + (child.y - box.y) + ')',
            role: 'button', tabindex: '0', 'aria-label': i18n.t('thought.type_record') + '｜' + childMeta.title
          });
          blockEls.set(child.block.id, childGroup);
          childGroup.appendChild(svgNode('rect', { class: 'thought-block-shape thought-child-shape',
            x: 0, y: 0, width: child.w, height: child.h, rx: 10 }));
          childGroup.appendChild(textNode(10, 17, 'thought-child-kind', i18n.t('thought.type_record')));
          const childTitle = thoughtWrap(childMeta.title, Math.max(8, Math.floor((child.w - 80) / 12)), 1);
          childGroup.appendChild(textNode(46, 17, 'thought-child-title', childTitle[0]));
          if (childMeta.category) {
            const category = thoughtWrap(childMeta.category, Math.max(6, Math.floor(74 / 11)), 1);
            childGroup.appendChild(textNode(child.w - 10, 17, 'thought-child-category', category[0], 'end'));
          }
          const childText = thoughtWrap(child.block.text || '', Math.max(12, Math.floor((child.w - 20) / 10)), 1);
          childGroup.appendChild(textNode(10, 35, 'thought-child-text', childText[0]));
          childGroup.appendChild(svgNode('title', {}, i18n.t('thought.child_title', {
            title: childMeta.title, category: childMeta.category
          }) + (child.block.text ? '\n' + child.block.text : '')));
          childGroup.addEventListener('pointerdown', event => event.stopPropagation());
          childGroup.addEventListener('click', event => {
            if (suppressClick) return;
            if (ui.linking) { event.stopPropagation(); linkTo({ type: 'block', id: child.block.id }); return; }
            event.stopPropagation(); ui.selected = child.block.id; ui.selectedChain = null; detail();
          });
          childGroup.addEventListener('dblclick', event => { event?.stopPropagation(); openEdit(child.block); });
          childGroup.addEventListener('contextmenu', event => {
            event.preventDefault(); event.stopPropagation(); cancelLink();
            contextMenu([
              { label: i18n.t('thought.edit_record'), run: () => openEdit(child.block) },
              { label: i18n.t('thought.from_here_link'), run: () => beginLink({ type: 'block', id: child.block.id }) },
              { label: i18n.t('thought.remove_from_scene'), run: () => {
                thoughtDetachBlock(graph, child.block.id); thoughtTouch(); onChange(); draw();
                toast(i18n.t('thought.record_moved_out'), 'ok');
              } },
              { label: i18n.t('thought.delete_block'), danger: true, run: () => deleteBlockDialog(child.block) }
            ], event);
          });
          childGroup.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); ui.selected = child.block.id; detail(); }
            if (event.key === ' ') { event.preventDefault(); openEdit(child.block); }
          });
          blockGroup.appendChild(childGroup);
        });
      });

      const addButton = svgNode('g', {
        class: 'thought-chain-add', 'data-chain': chain.id, role: 'button', tabindex: '0',
        transform: 'translate(' + (cl.x + cl.width + 20) + ' ' + (cl.y + 18) + ')', 'aria-label': i18n.t('thought.add_block')
      });
      addButton.appendChild(svgNode('circle', { class: 'thought-chain-add-shape', cx: 0, cy: 0, r: 13 }));
      addButton.appendChild(svgNode('path', { class: 'thought-chain-add-icon', d: 'M -5 0 H 5 M 0 -5 V 5' }));
      addButton.appendChild(svgNode('title', {}, i18n.t('thought.add_block')));
      addButton.addEventListener('click', event => {
        event.stopPropagation();
        if (ui.linking) { cancelLink(); draw(); }
        addBlockToChain(chain.id);
      });
      addButton.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); addBlockToChain(chain.id); }
      });
      addButton.addEventListener('pointerdown', event => event.stopPropagation());
      group.appendChild(addButton);
      chainEls.set(chain.id, { handle, add: addButton });
    });

    linkPreview = svgNode('path', {
      class: 'thought-link-preview', fill: 'none', 'stroke-width': 2,
      'stroke-dasharray': '7 5', 'marker-end': 'url(#' + markerId + ')', opacity: 0
    });
    layer.appendChild(linkPreview);

    let panStart = null;
    svg.addEventListener('pointerdown', event => {
      if (event.target?.closest && (event.target.closest('.thought-block') || event.target.closest('.thought-edge')
        || event.target.closest('.thought-chain-handle') || event.target.closest('.thought-chain-add'))) return;
      if (ui.linking) { cancelLink(); draw(); return; }
      const point = svgPoint(event);
      panStart = { x: point.x, y: point.y, panX: ui.pan.x, panY: ui.pan.y, moved: false, pointerId: event.pointerId };
      svg.setPointerCapture?.(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (ui.linking) {
        const from = ui.linking.from;
        if (from) {
          const rect = endpointRect(from.type, from.id);
          if (rect && linkPreview) {
            const point = virtualPoint(event);
            const start = rectAnchor(rect, point);
            linkPreview.setAttribute('d', 'M' + start.x + ',' + start.y + ' L' + point.x + ',' + point.y);
            linkPreview.setAttribute('opacity', '0.9');
          }
        }
      }
      if (!panStart) return;
      const point = svgPoint(event);
      if (Math.hypot(point.x - panStart.x, point.y - panStart.y) > 3) panStart.moved = true;
      ui.pan = { x: panStart.panX + point.x - panStart.x, y: panStart.panY + point.y - panStart.y };
      applyTransform();
    });
    svg.addEventListener('pointerup', event => {
      const wasPan = panStart; panStart = null;
      svg.releasePointerCapture?.(event.pointerId);
      if (wasPan && !wasPan.moved) { ui.selected = null; ui.selectedChain = null; detail(); }
    });
    svg.addEventListener('pointercancel', () => { panStart = null; });
    svg.addEventListener('wheel', event => {
      event.preventDefault();
      zoomTo((ui.zoom || 1) * (event.deltaY > 0 ? 0.9 : 1.1));
    }, { passive: false });

    canvas.appendChild(svg);
    wrap.classList.toggle('thought-linking', !!ui.linking);
    detail();
  };

  const head = h('div', { class: 'thought-graph-head' },
    h('div', { class: 'thought-graph-title' },
      h('strong', { text: graph.name || i18n.t('thought.untitled_graph') }),
      countEl),
    h('div', { class: 'inline thought-tools' },
      h('button', { class: 'mini', text: i18n.t('thought.add_block'), onclick: () => newBlock() }),
      h('button', {
        class: 'mini thought-link-btn' + (ui.linking ? ' active' : ''), text: i18n.t('thought.link'),
        title: i18n.t('thought.link_hint'), 'aria-pressed': String(!!ui.linking),
        onclick: () => { if (ui.linking) { cancelLink(); draw(); } else beginLink(null); }
      }),
      h('div', { class: 'inline thought-zoom' },
        h('button', { class: 'mini', text: '−', title: i18n.t('thought.zoom_out'), 'aria-label': i18n.t('thought.zoom_out'),
          onclick: () => zoomTo((ui.zoom || 1) - 0.2) }),
        h('button', { class: 'mini', text: '+', title: i18n.t('thought.zoom_in'), 'aria-label': i18n.t('thought.zoom_in'),
          onclick: () => zoomTo((ui.zoom || 1) + 0.2) }),
        h('button', { class: 'mini', text: i18n.t('thought.reset_view'), onclick: () => {
          ui.zoom = 1; ui.pan = null; draw();
        } }))));

  wrap.append(head, canvas, info, h('div', { class: 'small muted thought-hint', text: i18n.t('thought.hint') }));
  draw();
  return wrap;
}

/** 删除积木组之前算清会带走多少积木与关联（确认框里复述后果）。 */
function thoughtChainRemovalPreview(graph, chainId) {
  const chain = graph.chains.find(item => item.id === chainId);
  if (!chain) return { blocks: 0, nested: 0, links: 0 };
  const removed = new Set();
  let nested = 0;
  chain.blocks.forEach(id => {
    const block = thoughtFindBlock(graph, id);
    if (!block) return;
    removed.add(block.id);
    thoughtChildren(graph, block.id).forEach(child => { removed.add(child.id); nested += 1; });
  });
  const links = graph.edges.filter(edge =>
    (edge.fromType === 'chain' && edge.from === chainId) || (edge.toType === 'chain' && edge.to === chainId)
    || (edge.fromType === 'block' && removed.has(edge.from)) || (edge.toType === 'block' && removed.has(edge.to))).length;
  return { blocks: removed.size, nested, links };
}

// ═══════════════════════════════════════════
// 页面：思维图谱
// ═══════════════════════════════════════════
function thoughtRailItem(options) {
  const { active, onClick, onContextMenu, name, meta, id } = options;
  return h('button', {
    class: 'thought-graph-item' + (active ? ' on' : ''), 'data-graph': id,
    'aria-current': active ? 'true' : null, onclick: onClick, oncontextmenu: onContextMenu
  },
    h('span', { class: 'thought-graph-name', text: name }),
    h('span', { class: 'small muted thought-graph-meta', text: meta }));
}

function viewThoughtmap(main) {
  let ui = state.ui.thoughtmap;
  if (!ui || ui.novel !== state.activeNovelId) {
    ui = state.ui.thoughtmap = { novel: state.activeNovelId, railCollapsed: false };
  }
  const store = thoughtStore();
  if (!thoughtGraph(store.active)) store.active = store.graphs.length ? store.graphs[0].id : '';

  const page = h('div', { class: 'thought-page' + (ui.railCollapsed ? ' rail-collapsed' : '') });
  const rail = h('aside', { class: 'thought-rail', 'aria-label': i18n.t('thought.maps') });
  const stage = h('section', { class: 'thought-main' });
  const handle = h('button', {
    type: 'button',
    class: 'edge-handle thought-rail-handle' + (ui.railCollapsed ? ' is-collapsed' : ''),
    title: i18n.t(ui.railCollapsed ? 'thought.rail_expand' : 'thought.rail_collapse'),
    'aria-label': i18n.t(ui.railCollapsed ? 'thought.rail_expand' : 'thought.rail_collapse'),
    'aria-expanded': String(!ui.railCollapsed),
    onclick: () => { ui.railCollapsed = !ui.railCollapsed; renderMain(); }
  }, edgeHandleIcon());
  page.append(rail, handle, stage);
  main.appendChild(page);

  const drawRail = () => {
    clear(rail);
    rail.appendChild(h('div', { class: 'rail-head thought-rail-head' },
      h('span', { class: 'rail-title', text: i18n.t('thought.maps') }),
      h('span', { class: 'small muted rail-count', text: String(store.graphs.length) }),
      h('button', { class: 'rail-add', type: 'button', text: '+', title: i18n.t('thought.new_graph'),
        'aria-label': i18n.t('thought.new_graph'), onclick: () => thoughtNewGraphDialog() })));
    if (ui.railCollapsed) return;
    const list = h('div', { class: 'rail-list thought-rail-list' });
    store.graphs.forEach(graph => {
      list.appendChild(thoughtRailItem({
        id: graph.id, active: store.active === graph.id, name: graph.name || i18n.t('thought.untitled_graph'),
        meta: i18n.t('thought.rail_meta', { groups: (graph.chains || []).length, blocks: (graph.blocks || []).length }),
        onClick: () => { store.active = graph.id; thoughtTouch(); drawRail(); drawStage(); },
        onContextMenu: event => {
          event.preventDefault();
          contextMenu([
            { label: i18n.t('thought.rename_graph'), run: () => thoughtRenameDialog(graph) },
            { label: i18n.t('thought.duplicate_graph'), run: () => {
              const copy = thoughtDuplicateGraph(graph.id);
              if (copy) { thoughtTouch(); drawRail(); drawStage(); toast(i18n.t('thought.graph_duplicated'), 'ok'); }
            } },
            { label: i18n.t('thought.delete_graph'), danger: true, run: () => thoughtDeleteDialog(graph) }
          ], event);
        }
      }));
    });
    if (!store.graphs.length) list.appendChild(h('p', { class: 'small muted thought-rail-empty', text: i18n.t('thought.rail_empty') }));
    rail.appendChild(list);
  };

  const drawStage = () => {
    clear(stage);
    const graph = thoughtGraph(store.active);
    if (!graph) {
      stage.appendChild(h('div', { class: 'thought-empty' },
        h('strong', { text: i18n.t('thought.empty_title') }),
        h('p', { class: 'small muted', text: i18n.t('thought.empty_desc') }),
        h('button', { class: 'primary', text: i18n.t('thought.new_graph'), onclick: () => thoughtNewGraphDialog() })));
      return;
    }
    stage.appendChild(thoughtCanvas(graph, { onChange: () => { drawRail(); } }));
  };

  const thoughtNewGraphDialog = () => {
    askDialog(i18n.t('thought.new_graph'), i18n.t('thought.graph_name'), i18n.t('thought.graph_name_default'), value => {
      const name = String(value || '').trim();
      if (!name) { toast(i18n.t('thought.graph_name_required'), 'err'); return; }
      const graph = thoughtCreateGraph({ name });
      thoughtTouch(); drawRail(); drawStage();
      toast(i18n.t('thought.graph_created', { name: graph.name }), 'ok');
    });
  };
  const thoughtRenameDialog = graph => {
    askDialog(i18n.t('thought.rename_graph'), i18n.t('thought.graph_name'), graph.name || '', value => {
      if (!thoughtRenameGraph(graph.id, value)) { toast(i18n.t('thought.graph_name_required'), 'err'); return; }
      thoughtTouch(); drawRail(); drawStage();
    });
  };
  const thoughtDeleteDialog = graph => {
    confirmDialog(i18n.t('thought.delete_graph'), i18n.t('thought.delete_graph_confirm', { name: graph.name || i18n.t('thought.untitled_graph') }), () => {
      thoughtDeleteGraph(graph.id);
      thoughtTouch(); drawRail(); drawStage();
      toast(i18n.t('thought.graph_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: graph.name || i18n.t('thought.untitled_graph') }), danger: true });
  };

  drawRail();
  drawStage();
  state.ui.leave = { view: 'thoughtmap', fn: () => flushPendingSaves() };
}
