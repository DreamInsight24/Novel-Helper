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

/* NovelHelper —— 思维图谱：横向、Scratch 式的积木拼图。
 * 每张图谱里有多条横排「积木组」（链），积木沿链从左到右拼在一起；积木可以是
 * 事件、场景、约束、提示、补充或「设定条目」。场景积木可以再插入数条设定条目
 * （它们只是引用 + 本图的文字补充）；积木或整个积木组之间都可以创建关联。
 *
 * 与关系网（networks.js）完全独立：不同的数据集合、节点模型、读写函数、画布与
 * 样式；这里插入设定条目只读取设定库的名字与类别，不会改动关系网。 */
'use strict';

const THOUGHT_WIDTH = 1000;
const THOUGHT_HEIGHT = 620;
const THOUGHT_BLOCK_TYPES = ['event', 'scene', 'record', 'constraint', 'hint', 'note'];
const THOUGHT_BLOCK_W = { event: 220, scene: 308, record: 216, constraint: 184, hint: 184, note: 184 };
const THOUGHT_BLOCK_H = { event: 98, scene: 70, record: 104, constraint: 92, hint: 92, note: 92 };
const THOUGHT_SCENE_HEAD = 70;
const THOUGHT_CHILD_W = 272;
const THOUGHT_CHILD_H = 44;
const THOUGHT_CHILD_GAP = 6;
const THOUGHT_ADD_ROW_H = 28;
const THOUGHT_TAB = 10;

let thoughtMarkerSeq = 0;

function thoughtTypeLabel(type) {
  return i18n.t('thought.type_' + (THOUGHT_BLOCK_TYPES.includes(type) ? type : 'note'));
}

function thoughtNum(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function thoughtRecordKey(collection, recordId) { return String(collection || '') + ':' + String(recordId || ''); }

// ═══════════════════════════════════════════
// 数据（state.db.thoughtmap）
// ═══════════════════════════════════════════
function thoughtNormalizeBlock(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id) return null;
  const type = THOUGHT_BLOCK_TYPES.includes(raw.type) ? raw.type : 'note';
  return {
    id: String(raw.id), type,
    title: type === 'record' ? '' : String(raw.title == null ? '' : raw.title).trim(),
    text: String(raw.text == null ? (raw.detail == null ? '' : raw.detail) : raw.text),
    collection: type === 'record' ? String(raw.collection || '') : '',
    recordId: type === 'record' ? String(raw.recordId || '') : '',
    parent: type === 'record' ? String(raw.parent || '') : ''
  };
}

/** 版本 1 的「节点 + 详细卡片」→ 版本 2 的积木与积木组。 */
function thoughtUpgradeLegacy(graph) {
  if (Array.isArray(graph.blocks) || !Array.isArray(graph.nodes)) return;
  const blocks = [], chains = [], seen = new Set();
  (graph.nodes || []).forEach(node => {
    if (!node || typeof node !== 'object' || !node.id || seen.has(node.id)) return;
    seen.add(node.id);
    const kind = ['constraint', 'hint', 'note'].includes(node.kind) ? node.kind : 'note';
    blocks.push({ id: String(node.id), type: kind, title: String(node.title || ''),
      text: String(node.detail || ''), collection: '', recordId: '', parent: '' });
    chains.push({ id: 'tc_' + String(node.id).slice(0, 70), blocks: [String(node.id)],
      x: thoughtNum(node.x), y: thoughtNum(node.y) });
  });
  graph.blocks = blocks;
  graph.chains = chains;
  graph.edges = (graph.edges || []).map(edge => ({ ...edge, fromType: edge.fromType || 'block', toType: edge.toType || 'block' }));
}

function thoughtUpgradeGraph(graph) {
  graph.id = graph.id || newId('tg');
  graph.name = typeof graph.name === 'string' ? graph.name.trim() : '';
  thoughtUpgradeLegacy(graph);
  const seenBlocks = new Set();
  graph.blocks = (Array.isArray(graph.blocks) ? graph.blocks : [])
    .map(thoughtNormalizeBlock)
    .filter(block => block && !seenBlocks.has(block.id) && seenBlocks.add(block.id));
  const byId = new Map(graph.blocks.map(block => [block.id, block]));
  graph.blocks.forEach(block => {
    if (!block.parent) return;
    const scene = byId.get(block.parent);
    if (block.type !== 'record' || !scene || scene.type !== 'scene' || scene.parent || scene.id === block.id) block.parent = '';
  });
  const used = new Set(), chainIds = new Set();
  graph.chains = (Array.isArray(graph.chains) ? graph.chains : [])
    .filter(chain => chain && typeof chain === 'object')
    .map(chain => {
      const id = chain.id ? String(chain.id) : newId('tc');
      if (chainIds.has(id)) return null;
      chainIds.add(id);
      const blocks = (Array.isArray(chain.blocks) ? chain.blocks : [])
        .map(String)
        .filter(blockId => {
          const block = byId.get(blockId);
          if (!block || block.parent || used.has(blockId)) return false;
          used.add(blockId);
          return true;
        });
      if (!blocks.length) return null;
      return { id, blocks, x: thoughtNum(chain.x), y: thoughtNum(chain.y) };
    })
    .filter(Boolean);
  graph.blocks.forEach(block => {
    if (block.parent || used.has(block.id)) return;
    let id = 'tc_auto_' + block.id.slice(0, 60), suffix = 2;
    while (chainIds.has(id)) { id = 'tc_auto_' + block.id.slice(0, 60) + '_' + suffix; suffix += 1; }
    chainIds.add(id);
    graph.chains.push({ id, blocks: [block.id], x: 48, y: 64 + graph.chains.length * 150 });
    used.add(block.id);
  });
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
      if (!valid(edge)) return false;
      if (valid({ fromType: edge.toType, from: edge.to })) {
        if (edge.fromType === edge.toType && edge.from === edge.to) return false;
      } else return false;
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
  if (!graph.blocks) graph.blocks = [];
  if (!graph.chains) graph.chains = [];
  if (!graph.edges) graph.edges = [];
}

function thoughtStore() {
  const db = state.db = state.db || {};
  let store = db.thoughtmap;
  if (!store || typeof store !== 'object') store = db.thoughtmap = { version: 2, active: '', graphs: [] };
  if (!Array.isArray(store.graphs)) store.graphs = [];
  store.version = 2;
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
function thoughtChildren(graph, sceneId) { return (graph?.blocks || []).filter(block => block.parent === sceneId); }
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
        collection: entry.coll, id: rec.id, name: recordName(rec), label: entry.label,
        category: String(rec.category || '').trim() || entry.label, rec
      });
    });
  });
  Object.entries(state.db?.worldmap?.regions || {}).forEach(([id, rec]) => {
    if (!rec) return;
    catalog.set(thoughtRecordKey('worldmap', id), {
      collection: 'worldmap', id, name: recordName(rec), label: i18n.t('nav.worldmap'),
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
      .map(([id, rec]) => ({ id, name: recordName(rec) || i18n.t('thought.untitled_setting'), category: i18n.t('nav.worldmap') }));
  }
  const label = (settingEntries(true).find(entry => entry.coll === collection) || {}).label || '';
  return collItems(collection).map(rec => ({
    id: rec.id, name: recordName(rec) || i18n.t('thought.untitled_setting'),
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

function thoughtNewChain(graph, y) {
  if (y == null) {
    const layout = thoughtLayout(graph);
    y = layout.chains.length
      ? Math.max(...layout.chains.map(cl => cl.chain.y + cl.bottom)) + 96
      : 64;
  }
  return { id: newId('tc'), blocks: [], x: 48, y };
}

function thoughtAddBlock(graph, value, options) {
  options = options || {};
  const type = THOUGHT_BLOCK_TYPES.includes(value?.type) ? value.type : 'event';
  const block = {
    id: newId('tb'), type,
    title: type === 'record' ? '' : (String(value?.title || '').trim() || thoughtTypeLabel(type)),
    text: String(value?.text || ''),
    collection: type === 'record' ? String(value?.collection || '') : '',
    recordId: type === 'record' ? String(value?.recordId || '') : '',
    parent: ''
  };
  let parentId = options.parentId || '';
  if (parentId) {
    const scene = thoughtFindBlock(graph, parentId);
    if (type !== 'record' || !scene || scene.type !== 'scene' || scene.parent) return null;
    block.parent = scene.id;
  }
  graph.blocks.push(block);
  if (block.parent) return block;
  let chain = null, afterIndex = -1;
  if (options.afterId) {
    chain = thoughtChainOf(graph, options.afterId);
    if (chain) afterIndex = chain.blocks.indexOf(options.afterId);
  } else if (options.chainId) {
    chain = graph.chains.find(item => item.id === options.chainId) || null;
  }
  if (!chain) chain = graph.chains[graph.chains.push(thoughtNewChain(graph)) - 1];
  if (afterIndex >= 0) chain.blocks.splice(afterIndex + 1, 0, block.id);
  else chain.blocks.push(block.id);
  return block;
}

function thoughtRemoveBlock(graph, blockId) {
  const block = thoughtFindBlock(graph, blockId);
  if (!block) return { blocks: 0, links: 0 };
  const removed = new Set([block.id]);
  if (block.type === 'scene') thoughtChildren(graph, block.id).forEach(child => removed.add(child.id));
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
    if (block.type === 'scene') thoughtChildren(graph, block.id).forEach(child => removed.add(child.id));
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

function thoughtDetachBlock(graph, blockId) {
  const block = thoughtFindBlock(graph, blockId);
  if (!block || !block.parent) return null;
  block.parent = '';
  const chain = thoughtNewChain(graph);
  graph.chains.push(chain);
  chain.blocks.push(block.id);
  return chain;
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
    const next = { ...chain, id: newId('tc'), blocks: chain.blocks.map(blockId => blockIds.get(blockId)).filter(Boolean) };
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
// 布局与几何
// ═══════════════════════════════════════════
function thoughtSceneHeight(childCount) {
  return THOUGHT_SCENE_HEAD + childCount * (THOUGHT_CHILD_H + THOUGHT_CHILD_GAP) + THOUGHT_ADD_ROW_H + 10;
}

function thoughtBlockHeight(graph, block) {
  if (block.type === 'scene') return thoughtSceneHeight(thoughtChildren(graph, block.id).length);
  return THOUGHT_BLOCK_H[block.type] || THOUGHT_BLOCK_H.note;
}

/** 积木组内的相对布局：每个积木（含场景里的设定子积木）的位置与尺寸。 */
function thoughtLayout(graph) {
  const boxes = new Map();
  const chains = [];
  (graph.chains || []).forEach(chain => {
    let offset = 0, maxHeight = 0;
    const items = [];
    (chain.blocks || []).forEach((blockId, index) => {
      const block = thoughtFindBlock(graph, blockId);
      if (!block) return;
      const w = THOUGHT_BLOCK_W[block.type] || THOUGHT_BLOCK_W.note;
      const h = thoughtBlockHeight(graph, block);
      const box = { block, chain, relX: offset, relY: -h / 2, w, h, index, children: [], addRow: null };
      if (block.type === 'scene') {
        const children = thoughtChildren(graph, block.id);
        children.forEach((child, childIndex) => {
          box.children.push({ block: child, parent: box, chain,
            relX: offset + 16, relY: box.relY + THOUGHT_SCENE_HEAD + childIndex * (THOUGHT_CHILD_H + THOUGHT_CHILD_GAP),
            w: THOUGHT_CHILD_W, h: THOUGHT_CHILD_H });
        });
        box.addRow = { parent: box, chain, relX: offset + 16,
          relY: box.relY + THOUGHT_SCENE_HEAD + children.length * (THOUGHT_CHILD_H + THOUGHT_CHILD_GAP),
          w: THOUGHT_CHILD_W, h: THOUGHT_ADD_ROW_H };
        box.children.forEach(child => boxes.set(child.block.id, child));
      }
      boxes.set(block.id, box);
      items.push(box);
      offset += w;
      maxHeight = Math.max(maxHeight, h);
    });
    chains.push({ chain, items, width: offset, height: maxHeight, top: -maxHeight / 2, bottom: maxHeight / 2 });
  });
  return { boxes, chains };
}

function thoughtFitPan(layout, zoom = 1) {
  if (!layout.chains.length) return { x: 0, y: 0 };
  const rects = layout.chains.map(cl => ({ x: cl.chain.x, y: cl.chain.y + cl.top, w: cl.width, h: cl.height }));
  const minX = Math.min(...rects.map(rect => rect.x)) - 24;
  const maxX = Math.max(...rects.map(rect => rect.x + rect.w)) + 24;
  const minY = Math.min(...rects.map(rect => rect.y)) - 44;
  const maxY = Math.max(...rects.map(rect => rect.y + rect.h)) + 24;
  return { x: THOUGHT_WIDTH / 2 - (minX + maxX) / 2 * zoom, y: THOUGHT_HEIGHT / 2 - (minY + maxY) / 2 * zoom };
}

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

/** 横向拼图积木的外轮廓：左边凹口、右边凸榫，像 Scratch 积木那样左右相接。 */
function thoughtBlockPath(w, h, first) {
  const r = 14, mid = h / 2, tab = THOUGHT_TAB;
  let d = 'M ' + r + ' 0 H ' + (w - r) + ' Q ' + w + ' 0 ' + w + ' ' + r;
  d += ' V ' + (mid - 8)
    + ' C ' + (w + 5) + ' ' + (mid - 8) + ' ' + (w + tab) + ' ' + (mid - 4) + ' ' + (w + tab) + ' ' + mid
    + ' C ' + (w + tab) + ' ' + (mid + 4) + ' ' + (w + 5) + ' ' + (mid + 8) + ' ' + w + ' ' + (mid + 8);
  d += ' V ' + (h - r) + ' Q ' + w + ' ' + h + ' ' + (w - r) + ' ' + h + ' H ' + r
    + ' Q 0 ' + h + ' 0 ' + (h - r);
  if (first) {
    d += ' V ' + r + ' Q 0 0 ' + r + ' 0 Z';
  } else {
    d += ' V ' + (mid + 8)
      + ' C 4 ' + (mid + 8) + ' ' + tab + ' ' + (mid + 4) + ' ' + tab + ' ' + mid
      + ' C ' + tab + ' ' + (mid - 4) + ' 4 ' + (mid - 8) + ' 0 ' + (mid - 8)
      + ' V ' + r + ' Q 0 0 ' + r + ' 0 Z';
  }
  return d;
}

// ═══════════════════════════════════════════
// 对话框：添加 / 编辑积木，关联
// ═══════════════════════════════════════════
function thoughtBlockDialog(graph, options, done) {
  options = options || {};
  const parentId = options.parentId || '';
  const lockedType = parentId ? 'record' : '';
  let type = lockedType || (THOUGHT_BLOCK_TYPES.includes(options.type) ? options.type : 'event');
  const typeSelect = lockedType ? null : h('select', { name: 'thought-type', value: type,
    'aria-label': i18n.t('thought.block_type') },
    THOUGHT_BLOCK_TYPES.map(value => h('option', { value, text: thoughtTypeLabel(value), selected: value === type })));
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
    if (typeSelect) type = typeSelect.value;
    const record = type === 'record';
    titleRow.hidden = record;
    recordRow.hidden = !record;
    textLabel.textContent = i18n.t(record ? 'thought.record_supplement' : 'thought.block_text');
    textArea.placeholder = i18n.t(record ? 'thought.record_placeholder' : 'thought.text_placeholder');
  };
  if (typeSelect) typeSelect.addEventListener('change', syncType);
  syncType();

  let dialog = null;
  const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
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
    typeSelect ? h('div', { class: 'field' }, h('label', { text: i18n.t('thought.block_type') }), typeSelect) : null,
    titleRow, textRow, recordRow, chainRow),
    [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
  (typeSelect ? titleInput : recordSelect).focus?.();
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
  const titleInput = h('input', { type: 'text', name: 'thought-title', maxlength: 160, value: block.title || '',
    placeholder: i18n.t('thought.title_placeholder') });
  const textArea = h('textarea', { name: 'thought-text', rows: 9, maxlength: 8000,
    placeholder: i18n.t('thought.text_placeholder') });
  textArea.value = block.text || '';
  const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
    const title = titleInput.value.trim();
    if (!title) { toast(i18n.t('thought.title_required'), 'err'); titleInput.focus(); return; }
    block.title = title;
    block.text = textArea.value;
    dialog.close();
    if (done) done(block);
  } });
  dialog = modal(i18n.t('thought.edit_block'), h('div', { class: 'thought-block-form' },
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
  let svg = null, layer = null, linkPreview = null, layout = null, refreshEdges = () => {};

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
    if (!layout) return null;
    if (type === 'chain') {
      const cl = layout.chains.find(item => item.chain.id === id);
      if (!cl) return null;
      return { x: cl.chain.x, y: cl.chain.y + cl.top, w: cl.width, h: cl.height };
    }
    const box = layout.boxes.get(id);
    if (!box) return null;
    return { x: box.chain.x + box.relX, y: box.chain.y + box.relY, w: box.w, h: box.h };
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

  const openEdgeDialog = (from, to, existing) => {
    const source = existing ? { type: existing.fromType || 'block', id: existing.from } : from;
    const target = existing ? { type: existing.toType || 'block', id: existing.to } : to;
    const sourceBlock = source.type === 'block' ? thoughtFindBlock(graph, source.id) : null;
    const targetBlock = target.type === 'block' ? thoughtFindBlock(graph, target.id) : null;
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
    const count = (graph.edges || []).filter(edge =>
      (edge.fromType === 'block' && edge.from === block.id) || (edge.toType === 'block' && edge.to === block.id)
      || (block.type === 'scene' && ((edge.fromType === 'block' && thoughtFindBlock(graph, edge.from)?.parent === block.id)
        || (edge.toType === 'block' && thoughtFindBlock(graph, edge.to)?.parent === block.id)))).length;
    const children = block.type === 'scene' ? thoughtChildren(graph, block.id).length : 0;
    const text = block.type === 'scene'
      ? i18n.t('thought.delete_scene_confirm', { name: meta.title, items: children, count })
      : i18n.t(block.type === 'record' ? 'thought.delete_record_confirm' : 'thought.delete_block_confirm', { name: meta.title, count });
    confirmDialog(i18n.t(block.type === 'scene' ? 'thought.delete_scene' : 'thought.delete_block'), text, () => {
      thoughtRemoveBlock(graph, block.id);
      if (ui.selected === block.id) ui.selected = null;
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
      const block = ui.selected;
      const chain = ui.selectedChain;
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
    const actions = [
      h('button', { class: 'mini', text: i18n.t(block.type === 'record' ? 'thought.edit_record' : 'thought.edit_block'),
        onclick: () => openEdit(block) }),
      h('button', { class: 'mini', text: i18n.t('thought.from_here_link'), onclick: () => beginLink({ type: 'block', id: block.id }) })
    ];
    if (block.type === 'scene') {
      actions.push(h('button', { class: 'mini', text: i18n.t('thought.insert_record'), onclick: () => insertRecord(block) }));
    }
    if (block.type === 'record' && block.parent) {
      actions.push(h('button', { class: 'mini', text: i18n.t('thought.remove_from_scene'), onclick: () => {
        thoughtDetachBlock(graph, block.id);
        thoughtTouch(); onChange(); draw();
        toast(i18n.t('thought.record_moved_out'), 'ok');
      } }));
    }
    actions.push(h('button', { class: 'mini danger', text: i18n.t('thought.delete_block'), onclick: () => deleteBlockDialog(block) }));
    info.appendChild(h('div', { class: 'thought-info-head' },
      h('span', { class: 'thought-kind-badge kind-' + block.type, text: thoughtBlockBadge(block) }),
      h('strong', { class: 'thought-info-title', text: meta.title }),
      h('div', { class: 'inline thought-info-actions' }, actions)));
    if (block.type === 'record') {
      info.appendChild(h('div', { class: 'small muted', text: i18n.t(block.parent ? 'thought.record_scene_hint' : 'thought.record_fixed_hint') }));
    }
    info.appendChild(h('div', { class: 'thought-info-detail',
      text: String(block.text || '').trim() || i18n.t(block.type === 'record' ? 'thought.no_supplement' : 'thought.no_text') }));
  };

  function openEdit(block) {
    thoughtEditBlockDialog(graph, block, () => {
      thoughtTouch(); onChange(); draw();
    });
  }
  function insertRecord(scene) {
    thoughtBlockDialog(graph, { parentId: scene.id }, () => {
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

  const attachChainDrag = (target, cl) => {
    const chain = cl.chain;
    let dragged = false, start = null;
    const move = event => {
      if (!start || event.pointerId !== start.pointerId) return;
      if (!dragged && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 3) return;
      const point = virtualPoint(event);
      dragged = true;
      chain.x = Math.round((start.x + point.x - start.point.x) * 100) / 100;
      chain.y = Math.round((start.y + point.y - start.point.y) * 100) / 100;
      cl.group.setAttribute('transform', 'translate(' + chain.x + ' ' + chain.y + ')');
      refreshEdges();
    };
    target.addEventListener('pointerdown', event => {
      if (ui.linking) return;
      if (event.button !== 0) return;
      event.stopPropagation();
      dragged = false;
      start = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
        point: virtualPoint(event), x: chain.x, y: chain.y };
      target.setPointerCapture?.(event.pointerId);
    });
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', event => {
      if (!start || event.pointerId !== start.pointerId) return;
      move(event); start = null;
      if (dragged) { thoughtTouch(); onChange(); }
      if (typeof target.releasePointerCapture === 'function' && target.hasPointerCapture?.(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
      setTimeout(() => { dragged = false; }, 0);
    });
    target.addEventListener('pointercancel', () => { start = null; dragged = false; });
    target.addEventListener('lostpointercapture', () => { start = null; dragged = false; });
    return () => dragged;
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
    layout = thoughtLayout(graph);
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

    // ── 关联线（积木 ↔ 积木 / 积木 ↔ 积木组 / 积木组 ↔ 积木组）──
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
        onclick: event => { if (event) event.stopPropagation(); cancelLink();
          openEdgeDialog(null, null, edge); },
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

    // ── 积木与积木组 ──
    layout.chains.forEach((cl, chainOrder) => {
      const chain = cl.chain;
      const group = svgNode('g', { class: 'thought-chain', 'data-chain': chain.id,
        transform: 'translate(' + chain.x + ' ' + chain.y + ')' });
      cl.group = group;
      chainLayer.appendChild(group);

      const handle = svgNode('g', {
        class: 'thought-chain-handle' + (ui.selectedChain === chain.id ? ' selected' : ''),
        'data-chain': chain.id, role: 'button', tabindex: '0',
        'aria-label': thoughtGroupLabel(graph, chain.id)
      });
      const handleLabel = thoughtGroupLabel(graph, chain.id);
      const handleWidth = Math.max(72, handleLabel.length * 13 + 26);
      handle.appendChild(svgNode('rect', { class: 'thought-chain-handle-shape', x: 0, y: cl.top - 30,
        width: handleWidth, height: 22, rx: 8 }));
      for (let i = 0; i < 3; i += 1) {
        handle.appendChild(svgNode('circle', { class: 'thought-chain-grip', cx: 10, cy: cl.top - 24 + i * 5, r: 1.4 }));
      }
      handle.appendChild(svgNode('text', { x: 20, y: cl.top - 15, class: 'thought-chain-handle-label' }, handleLabel));
      handle.appendChild(svgNode('title', {}, i18n.t('thought.group_handle_hint')));
      const handleDragged = attachChainDrag(handle, cl);
      handle.addEventListener('click', event => {
        if (handleDragged()) return;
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

      cl.items.forEach((box, index) => {
        const block = box.block;
        const meta = thoughtBlockMeta(block);
        const first = index === 0;
        const blockGroup = svgNode('g', {
          class: 'thought-block kind-' + block.type + (ui.selected === block.id ? ' selected' : ''),
          'data-block': block.id, transform: 'translate(' + box.relX + ' ' + box.relY + ')',
          role: 'button', tabindex: '0', 'aria-label': thoughtBlockBadge(block) + '｜' + meta.title
        });
        blockGroup.appendChild(svgNode('path', {
          d: thoughtBlockPath(box.w, box.h, first), class: 'thought-block-shape'
        }));
        const padLeft = first ? 14 : 26, padRight = 14;
        const inner = box.w - padLeft - padRight;
        blockGroup.appendChild(textNode(padLeft, 19, 'thought-block-kind', thoughtBlockBadge(block)));
        if (block.type === 'scene') {
          const titleLines = thoughtWrap(meta.title, Math.max(8, Math.floor(inner / 13)), 1);
          blockGroup.appendChild(textNode(padLeft, 42, 'thought-block-title', titleLines[0]));
          const textLines = thoughtWrap(block.text || '', Math.max(10, Math.floor(inner / 10)), 1);
          blockGroup.appendChild(textNode(padLeft, 62, 'thought-block-text', textLines[0]));
        } else {
          const titleLines = thoughtWrap(meta.title, Math.max(8, Math.floor(inner / 13)), 2);
          titleLines.forEach((line, lineIndex) => blockGroup.appendChild(textNode(padLeft,
            titleLines.length > 1 ? (lineIndex ? 56 : 40) : 42, 'thought-block-title', line)));
          const textLines = thoughtWrap(block.text || '', Math.max(10, Math.floor(inner / 10)), 1);
          blockGroup.appendChild(textNode(padLeft, 81, 'thought-block-text', textLines[0]));
        }
        const full = thoughtBlockBadge(block) + '｜' + meta.title + (block.text ? '\n' + block.text : '');
        blockGroup.appendChild(svgNode('title', {}, full));
        const isDragged = attachChainDrag(blockGroup, cl);
        blockGroup.addEventListener('click', event => {
          if (isDragged()) return;
          if (ui.linking) { event.stopPropagation(); linkTo({ type: 'block', id: block.id }); return; }
          ui.selected = block.id; ui.selectedChain = null;
          if (event) event.stopPropagation();
          detail();
        });
        blockGroup.addEventListener('dblclick', event => {
          event?.stopPropagation();
          if (isDragged()) return;
          openEdit(block);
        });
        blockGroup.addEventListener('contextmenu', event => {
          event.preventDefault(); event.stopPropagation(); cancelLink();
          const items = [
            { label: i18n.t(block.type === 'record' ? 'thought.edit_record' : 'thought.edit_block'), run: () => openEdit(block) },
            { label: i18n.t('thought.from_here_link'), run: () => beginLink({ type: 'block', id: block.id }) }
          ];
          if (block.type === 'scene') items.push({ label: i18n.t('thought.insert_record'), run: () => insertRecord(block) });
          if (block.type === 'record' && block.parent) items.push({ label: i18n.t('thought.remove_from_scene'), run: () => {
            thoughtDetachBlock(graph, block.id); thoughtTouch(); onChange(); draw();
            toast(i18n.t('thought.record_moved_out'), 'ok');
          } });
          items.push({ label: i18n.t('thought.delete_block'), danger: true, run: () => deleteBlockDialog(block) });
          contextMenu(items, event);
        });
        blockGroup.addEventListener('keydown', event => {
          if (event.key === 'Enter') { event.preventDefault(); ui.selected = block.id; ui.selectedChain = null; detail(); }
          if (event.key === ' ') { event.preventDefault(); openEdit(block); }
        });
        group.appendChild(blockGroup);

        // 场景内插入的设定积木（独立的一块小积木，标题固定为设定名与类别）。
        box.children.forEach(child => {
          const childMeta = thoughtBlockMeta(child.block);
          const childGroup = svgNode('g', {
            class: 'thought-block thought-child kind-record' + (ui.selected === child.block.id ? ' selected' : ''),
            'data-block': child.block.id, transform: 'translate(' + child.relX + ' ' + child.relY + ')',
            role: 'button', tabindex: '0', 'aria-label': thoughtBlockBadge(child.block) + '｜' + childMeta.title
          });
          childGroup.appendChild(svgNode('rect', { class: 'thought-block-shape thought-child-shape',
            x: 0, y: 0, width: child.w, height: child.h, rx: 10 }));
          childGroup.appendChild(textNode(10, 16, 'thought-child-kind', i18n.t('thought.type_record')));
          const titleLines = thoughtWrap(childMeta.title, Math.max(8, Math.floor((child.w - 150) / 12)), 1);
          childGroup.appendChild(textNode(52, 16, 'thought-child-title', titleLines[0]));
          if (childMeta.category) {
            const category = thoughtWrap(childMeta.category, Math.max(6, Math.floor(70 / 11)), 1);
            childGroup.appendChild(textNode(child.w - 12, 16, 'thought-child-category', category[0], 'end'));
          }
          const textLines = thoughtWrap(child.block.text || '', Math.max(12, Math.floor((child.w - 22) / 10)), 1);
          childGroup.appendChild(textNode(12, 34, 'thought-child-text', textLines[0]));
          childGroup.appendChild(svgNode('title', {}, i18n.t('thought.child_title', {
            title: childMeta.title, category: childMeta.category
          }) + (child.block.text ? '\n' + child.block.text : '')));
          childGroup.addEventListener('pointerdown', event => event.stopPropagation());
          childGroup.addEventListener('click', event => {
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
          group.appendChild(childGroup);
        });
        if (box.addRow) {
          const addRow = svgNode('g', {
            class: 'thought-child-add', 'data-scene': block.id, role: 'button', tabindex: '0',
            transform: 'translate(' + box.addRow.relX + ' ' + box.addRow.relY + ')',
            'aria-label': i18n.t('thought.insert_record')
          });
          addRow.appendChild(svgNode('rect', { class: 'thought-child-add-shape', x: 0, y: 0,
            width: box.addRow.w, height: box.addRow.h, rx: 9 }));
          addRow.appendChild(svgNode('text', { x: box.addRow.w / 2, y: 19, 'text-anchor': 'middle', class: 'thought-child-add-label' },
            i18n.t('thought.insert_record')));
          addRow.addEventListener('click', event => { event.stopPropagation(); insertRecord(block); });
          addRow.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); insertRecord(block); } });
          addRow.addEventListener('pointerdown', event => event.stopPropagation());
          group.appendChild(addRow);
        }
      });

      const addButton = svgNode('g', {
        class: 'thought-chain-add', 'data-chain': chain.id, role: 'button', tabindex: '0',
        transform: 'translate(' + (cl.width + 20) + ' 0)', 'aria-label': i18n.t('thought.add_block')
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
    });

    linkPreview = svgNode('path', {
      class: 'thought-link-preview', fill: 'none', 'stroke-width': 2,
      'stroke-dasharray': '7 5', 'marker-end': 'url(#' + markerId + ')', opacity: 0
    });
    layer.appendChild(linkPreview);

    let panStart = null;
    svg.addEventListener('pointerdown', event => {
      if (event.target?.closest && (event.target.closest('.thought-block') || event.target.closest('.thought-edge')
        || event.target.closest('.thought-chain-handle') || event.target.closest('.thought-chain-add')
        || event.target.closest('.thought-child-add'))) return;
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
      if (svg.hasPointerCapture?.(event.pointerId)) svg.releasePointerCapture(event.pointerId);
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
    if (block.type === 'scene') {
      thoughtChildren(graph, block.id).forEach(child => { removed.add(child.id); nested += 1; });
    }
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

  main.appendChild(pageHead(i18n.t('thought.title'), i18n.t('thought.desc'),
    h('button', { class: 'primary', text: i18n.t('thought.new_graph'), onclick: () => thoughtNewGraphDialog() })));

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
