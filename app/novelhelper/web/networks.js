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

/* NovelHelper —— 关系网：一个作品可以有多张命名的关系网（取代旧版单图关系网）。
 * 一张图里既有「设定条目」节点（引用 characters / factions / items … 里的记录），
 * 也有「文字补充」节点（只属于这张图）。节点可以拖动、连线、断开；同一张图里的
 * 同一条设定只出现一次，同一本设定可以同时出现在多张图里，每张图各保存自己的
 * 节点位置、连线和文字补充。数据在 networks 集合里按作品保存。 */
'use strict';

const NET_WIDTH = 1000;
const NET_HEIGHT = 620;
const NET_RECORD_RADIUS = 34;
const NET_NOTE_W = 112;
const NET_NOTE_H = 60;
const NET_LINK_DEFAULT = 'net.default_type';

let netMarkerSeq = 0;

/** 设定引用在关系网里的键：collection:id。 */
function netRefKey(ref) { return (ref?.collection || '') + ':' + (ref?.id || ''); }

/** 可加入关系网的条目目录：所有设定条目与地图区域（显示名 + 栏目名）。 */
function netCatalog() {
  const entries = settingEntries(true).filter(entry => entry.coll && entry.coll !== 'worldmap');
  const nodes = entries.flatMap(entry => collItems(entry.coll).map(rec => ({
    collection: entry.coll, id: rec.id, name: recordName(rec), label: entry.label, rec
  })));
  Object.entries(state.db.worldmap?.regions || {}).forEach(([id, rec]) => nodes.push({
    collection: 'worldmap', id, name: recordName(rec), label: i18n.t('nav.worldmap'), rec
  }));
  return new Map(nodes.map(node => [netRefKey(node), node]));
}

// ═══════════════════════════════════════════
// 数据（state.db.networks）
// ═══════════════════════════════════════════
function netRecordNode(graph, ref) {
  if (!graph || !ref) return null;
  const target = netRefKey(ref);
  return (graph.nodes || []).find(node =>
    node && node.kind !== 'text' && netRefKey({ collection: node.collection, id: node.recordId }) === target) || null;
}

/** 某条设定出现在哪些关系网里。只按节点引用找，不给节点或关系网加「属于某人」的绑定。 */
function netGraphsOfRecord(ref) {
  const target = netRefKey(ref);
  return netStore().graphs.filter(graph => (graph.nodes || []).some(node =>
    node && node.kind !== 'text' && netRefKey({ collection: node.collection, id: node.recordId }) === target));
}

function netStore() {
  const db = state.db = state.db || {};
  let store = db.networks;
  if (!store || typeof store !== 'object') store = db.networks = { version: 1, active: '', graphs: [] };
  if (!Array.isArray(store.graphs)) store.graphs = [];
  store.graphs = store.graphs.filter(graph => graph && typeof graph === 'object');
  store.graphs.forEach(graph => {
    graph.id = graph.id || newId('mg');
    graph.name = typeof graph.name === 'string' ? graph.name.trim() : '';
    const seenNodes = new Set();
    graph.nodes = (Array.isArray(graph.nodes) ? graph.nodes : [])
      .filter(node => node && typeof node === 'object' && node.id)
      .filter(node => { if (seenNodes.has(node.id)) return false; seenNodes.add(node.id); return true; });
    const seenEdges = new Set();
    graph.edges = (Array.isArray(graph.edges) ? graph.edges : [])
      .filter(edge => edge && typeof edge === 'object' && edge.id)
      .filter(edge => { if (seenEdges.has(edge.id)) return false; seenEdges.add(edge.id); return true; });
    graph.nodes.forEach(node => {
      if (node.kind !== 'text') node.kind = 'record';
      node.x = Number.isFinite(Number(node.x)) ? Number(node.x) : 0;
      node.y = Number.isFinite(Number(node.y)) ? Number(node.y) : 0;
    });
    const ids = new Set(graph.nodes.map(node => node.id));
    graph.edges = graph.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to);
  });
  if (!store.graphs.some(graph => graph.id === store.active)) {
    store.active = store.graphs.length ? store.graphs[0].id : '';
  }
  return store;
}

function netGraph(id) { return netStore().graphs.find(graph => graph.id === id) || null; }
function netActiveGraph() { return netGraph(netStore().active); }

function netRecordOf(node) {
  if (!node || node.kind === 'text' || !node.collection || !node.recordId) return null;
  if (!state.db) return null;
  if (node.collection === 'worldmap') return (state.db.worldmap?.regions || {})[node.recordId] || null;
  return findById(node.collection, node.recordId);
}

/** 节点标题与副标题：设定节点显示条目名与栏目名，找不到条目时显示「已删除的条目」。 */
function netNodeMeta(node, catalog) {
  if (node.kind === 'text') {
    return { title: (node.title || '').trim() || i18n.t('net.note_label'), label: i18n.t('net.note_label'), missing: false };
  }
  const entry = catalog ? catalog.get(netRefKey({ collection: node.collection, id: node.recordId })) : null;
  if (entry) return { title: entry.name || i18n.t('net.missing_record'), label: entry.label || '', missing: false };
  const record = netRecordOf(node);
  if (record) {
    const label = (settingEntries(true).find(item => item.coll === node.collection) || {}).label || i18n.t('net.fallback_label');
    return { title: recordName(record), label, missing: false };
  }
  return { title: i18n.t('net.missing_record'), label: i18n.t('net.fallback_label'), missing: true };
}

function netTouch() { touch('networks'); }

function netFreeSpot(graph, near) {
  const nodes = graph.nodes || [];
  const baseX = near ? near.x + 160 : NET_WIDTH / 2;
  const baseY = near ? near.y : NET_HEIGHT / 2;
  for (let i = 0; i < 60; i += 1) {
    const angle = i * 2.399963;
    const radius = i === 0 ? 0 : 76 + 46 * Math.sqrt(i);
    const x = Math.round(baseX + radius * Math.cos(angle));
    const y = Math.round(baseY + radius * Math.sin(angle));
    if (!nodes.some(node => Math.hypot((node.x || 0) - x, (node.y || 0) - y) < 110)) return { x, y };
  }
  return { x: baseX + 160, y: baseY + 60 };
}

function netCreateGraph(options) {
  options = options || {};
  const store = netStore();
  const graph = { id: newId('mg'), name: String(options.name || '').trim() || i18n.t('net.untitled_graph'), nodes: [], edges: [] };
  if (options.node) graph.nodes.push({ ...options.node, id: options.node.id || newId('mn') });
  store.graphs.push(graph);
  store.active = graph.id;
  return graph;
}

function netDeleteGraph(id) {
  const store = netStore();
  store.graphs = store.graphs.filter(graph => graph.id !== id);
  if (store.active === id) store.active = store.graphs.length ? store.graphs[0].id : '';
  return store;
}

function netRenameGraph(id, name) {
  const graph = netGraph(id);
  const value = String(name || '').trim();
  if (!graph || !value) return false;
  graph.name = value;
  return true;
}

function netDuplicateGraph(id) {
  const source = netGraph(id);
  if (!source) return null;
  const copy = { id: newId('mg'), name: source.name + i18n.t('net.copy_suffix'), nodes: [], edges: [] };
  const nodeIds = new Map();
  (source.nodes || []).forEach(node => {
    const next = { ...node, id: newId('mn') };
    nodeIds.set(node.id, next.id);
    copy.nodes.push(next);
  });
  (source.edges || []).forEach(edge => copy.edges.push({ ...edge, id: newId('me'), from: nodeIds.get(edge.from), to: nodeIds.get(edge.to) }));
  copy.edges = copy.edges.filter(edge => edge.from && edge.to);
  netStore().graphs.push(copy);
  netStore().active = copy.id;
  return copy;
}

function netAddRecordNode(graph, ref, position) {
  if (!graph || !ref) return null;
  if (netRecordNode(graph, ref)) return null;
  const spot = position || netFreeSpot(graph);
  const node = { id: newId('mn'), kind: 'record', collection: ref.collection, recordId: ref.id, x: spot.x, y: spot.y };
  graph.nodes.push(node);
  return node;
}

function netAddNoteNode(graph, title, text, position) {
  const spot = position || netFreeSpot(graph);
  const node = { id: newId('mn'), kind: 'text', title: String(title || '').trim() || i18n.t('net.note_label'),
    text: String(text || ''), x: spot.x, y: spot.y };
  graph.nodes.push(node);
  return node;
}

function netRemoveNode(graph, nodeId) {
  const before = graph.edges.length;
  graph.nodes = graph.nodes.filter(node => node.id !== nodeId);
  graph.edges = graph.edges.filter(edge => edge.from !== nodeId && edge.to !== nodeId);
  return before - graph.edges.length;
}

function netFindEdge(graph, fromId, toId, type, directed) {
  return (graph.edges || []).find(edge => {
    if ((edge.directed !== false) !== directed) return false;
    if ((edge.type || '') !== type) return false;
    if (edge.from === fromId && edge.to === toId) return true;
    return !directed && edge.from === toId && edge.to === fromId;
  }) || null;
}

function netSaveEdge(graph, value, existing) {
  const edge = existing || { id: newId('me') };
  edge.from = value.from;
  edge.to = value.to;
  edge.type = String(value.type || '').trim();
  edge.directed = value.directed !== false;
  edge.note = String(value.note || '').trim();
  if (!existing) graph.edges.push(edge);
  return edge;
}

function netFindNode(graph, nodeId) {
  return (graph.nodes || []).find(node => node.id === nodeId) || null;
}

/** 画布上的节点分组（同一个节点被同一张图画一次）。 */
function netVisible(graph, focus) {
  if (!focus) return { nodes: graph.nodes || [], edges: graph.edges || [] };
  const center = netRecordNode(graph, focus);
  if (!center) return { nodes: [], edges: [] };
  const ids = new Set([center.id]);
  (graph.edges || []).forEach(edge => {
    if (edge.from === center.id) ids.add(edge.to);
    if (edge.to === center.id) ids.add(edge.from);
  });
  return {
    nodes: (graph.nodes || []).filter(node => ids.has(node.id)),
    edges: (graph.edges || []).filter(edge => ids.has(edge.from) && ids.has(edge.to))
  };
}

// ═══════════════════════════════════════════
// 画布：节点 / 连线 / 平移缩放
// ═══════════════════════════════════════════
function netFitPan(nodes, focusId, zoom = 1) {
  if (!nodes.length) return { x: 0, y: 0 };
  const focusNode = focusId ? nodes.find(node => node.id === focusId) : null;
  const xs = nodes.map(node => node.x || 0), ys = nodes.map(node => node.y || 0);
  const cx = focusNode ? focusNode.x : (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = focusNode ? focusNode.y : (Math.min(...ys) + Math.max(...ys)) / 2;
  // 画布坐标先平移再缩放：pan + pos * zoom 要落在画布中心。
  return { x: NET_WIDTH / 2 - cx * zoom, y: NET_HEIGHT / 2 - cy * zoom };
}

function netTextLines(text, perLine, lines) {
  const clean = String(text || '').replace(/^【示例】/, '');
  const out = [];
  for (let i = 0; i < lines; i += 1) {
    const chunk = clean.slice(i * perLine, (i + 1) * perLine);
    if (!chunk) break;
    out.push(i === lines - 1 && clean.length > (i + 1) * perLine ? chunk.slice(0, perLine - 1) + '…' : chunk);
  }
  return out.length ? out : [''];
}

function netCanvas(graph, options) {
  options = options || {};
  const focus = options.focus || null;
  const compact = options.compact === true;
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  const onGraphCreated = typeof options.onGraphCreated === 'function' ? options.onGraphCreated : null;
  graph.nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  graph.edges = Array.isArray(graph.edges) ? graph.edges : [];

  const viewStore = state.ui.netViews = state.ui.netViews || {};
  const viewKey = [state.activeNovelId || '', graph.id, focus ? 'f:' + netRefKey(focus) : 'all'].join('|');
  const ui = viewStore[viewKey] = viewStore[viewKey] || {
    zoom: focus ? 1.35 : 1, pan: null, selected: null, linking: null
  };

  const wrap = h('section', {
    class: 'net-graph' + (compact ? ' net-graph-compact' : ''),
    'aria-label': i18n.t('net.canvas_label')
  });
  const canvas = h('div', { class: 'net-canvas' });
  const info = h('div', { class: 'net-info' });
  const markerId = 'net-arrow-' + (++netMarkerSeq);
  let svg = null, layer = null, linkPreview = null, linkSourceId = null;

  const svgNode = (tag, props = {}, ...children) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.entries(props).forEach(([key, value]) => {
      if (value === null || value === undefined || value === false) return;
      if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else el.setAttribute(key, String(value));
    });
    children.forEach(child => {
      if (child === null || child === undefined || child === false) return;
      el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return el;
  };

  const visible = () => netVisible(graph, focus);
  const focusNode = () => (focus ? netRecordNode(graph, focus) : null);

  const applyTransform = () => {
    if (!layer || !ui.pan) return;
    layer.setAttribute('transform', 'translate(' + ui.pan.x + ' ' + ui.pan.y + ') scale(' + ui.zoom + ')');
  };
  /** 以画布中心为锚点缩放：屏幕位置 = pan + 画布坐标 * zoom。 */
  const zoomTo = nextZoom => {
    const old = ui.zoom || 1;
    const next = Math.max(0.35, Math.min(2.6, nextZoom));
    if (next === old) return;
    const cx = NET_WIDTH / 2, cy = NET_HEIGHT / 2;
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
      } catch (error) { /* 退回到矩形换算 */ }
    }
    const rect = svg && typeof svg.getBoundingClientRect === 'function'
      ? svg.getBoundingClientRect() : { left: 0, top: 0, width: NET_WIDTH, height: NET_HEIGHT };
    return {
      x: (event.clientX - rect.left) * NET_WIDTH / (rect.width || NET_WIDTH),
      y: (event.clientY - rect.top) * NET_HEIGHT / (rect.height || NET_HEIGHT)
    };
  };
  const virtualPoint = event => {
    const point = svgPoint(event);
    return { x: (point.x - (ui.pan?.x || 0)) / (ui.zoom || 1), y: (point.y - (ui.pan?.y || 0)) / (ui.zoom || 1) };
  };

  const nodeBox = node => (node.kind === 'text'
    ? { rx: NET_NOTE_W / 2, ry: NET_NOTE_H / 2 } : { r: NET_RECORD_RADIUS });

  const edgeAnchor = (node, dx, dy) => {
    const length = Math.max(1e-6, Math.hypot(dx, dy));
    const ux = dx / length, uy = dy / length;
    if (node.kind === 'text') {
      const t = 1 / Math.max(1e-6, Math.hypot(ux / (NET_NOTE_W / 2), uy / (NET_NOTE_H / 2)));
      return { x: (node.x || 0) + ux * t, y: (node.y || 0) + uy * t };
    }
    return { x: (node.x || 0) + ux * NET_RECORD_RADIUS, y: (node.y || 0) + uy * NET_RECORD_RADIUS };
  };

  const previewLink = event => {
    if (!ui.linking || linkPreview === null) return;
    const node = netFindNode(graph, ui.linking.from);
    if (!node) return;
    const point = virtualPoint(event);
    const dx = point.x - node.x, dy = point.y - node.y;
    const start = edgeAnchor(node, dx, dy);
    linkPreview.setAttribute('d', 'M' + start.x + ',' + start.y + ' L' + point.x + ',' + point.y);
    linkPreview.setAttribute('opacity', '0.9');
  };
  const cancelLink = () => {
    ui.linking = null;
    wrap.classList.remove('net-linking');
    if (linkPreview) linkPreview.setAttribute('opacity', '0');
  };

  const openNoteDialog = (node, done) => {
    const title = h('input', { type: 'text', maxlength: 120, value: node ? node.title || '' : '',
      placeholder: i18n.t('net.note_title'), 'aria-label': i18n.t('net.note_title') });
    const text = h('textarea', { rows: 6, maxlength: 4000, placeholder: i18n.t('net.note_placeholder'),
      'aria-label': i18n.t('net.note_text') });
    text.value = node ? node.text || '' : '';
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const value = title.value.trim();
      if (!value) { toast(i18n.t('net.note_title_required'), 'err'); title.focus(); return; }
      dialog.close();
      done({ title: value, text: text.value.trim() });
    } });
    const dialog = modal(i18n.t(node ? 'net.note_edit' : 'net.note_new'), h('div', { class: 'net-note-form' },
      h('div', { class: 'field' }, h('label', { text: i18n.t('net.note_title') }), title),
      h('div', { class: 'field' }, h('label', { text: i18n.t('net.note_text') }), text)),
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    title.focus();
  };

  const pickRecord = () => {
    const catalog = netCatalog();
    const existing = new Set((graph.nodes || []).filter(node => node.kind !== 'text')
      .map(node => netRefKey({ collection: node.collection, id: node.recordId })));
    const options = [];
    catalog.forEach((node, key) => { if (!existing.has(key)) options.push({ value: key, label: node.name, meta: node.label }); });
    if (!options.length) { toast(i18n.t('net.pick_empty'), 'err'); return; }
    const list = h('div', { class: 'list scroll net-picker-list' });
    const query = h('input', { type: 'search', placeholder: i18n.t('net.pick_search'),
      'aria-label': i18n.t('net.pick_search') });
    const drawList = () => {
      clear(list);
      const term = query.value.trim().toLocaleLowerCase();
      const hits = options.filter(item => !term || (item.label + ' ' + item.meta).toLocaleLowerCase().includes(term));
      hits.forEach(item => list.appendChild(h('div', { class: 'list-item net-pick-item', role: 'button', tabindex: '0',
        onclick: () => { dialog.close(); addRecord(item.value); },
        onkeydown: event => { if (event.key === 'Enter') { event.preventDefault(); dialog.close(); addRecord(item.value); } } },
        h('div', { class: 'name', text: item.label }), h('div', { class: 'meta', text: item.meta }))));
      if (!hits.length) list.appendChild(h('div', { class: 'net-pick-empty small muted', text: i18n.t('net.pick_empty') }));
    };
    query.addEventListener('input', drawList);
    const addRecord = key => {
      const node = catalog.get(key);
      if (!node) return;
      const created = netAddRecordNode(graph, { collection: node.collection, id: node.id });
      if (!created) { toast(i18n.t('net.already_in_graph', { name: node.name }), 'err'); return; }
      ui.selected = created.id;
      netTouch(); onChange(); draw();
    };
    drawList();
    const dialog = modal(i18n.t('net.pick_record'), h('div', { class: 'net-pick' }, query, list),
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() })]);
    query.focus();
  };

  const openGraphFromNode = node => {
    if (!onGraphCreated) return;
    askDialog(i18n.t('net.new_graph'), i18n.t('net.graph_name'),
      i18n.t('net.centered_default', { name: netNodeMeta(node, netCatalog()).title }), value => {
        const name = String(value || '').trim();
        if (!name) { toast(i18n.t('net.graph_name_required'), 'err'); return; }
        const spot = { x: NET_WIDTH / 2, y: NET_HEIGHT / 2 };
        const copy = { ...node, id: newId('mn'), x: spot.x, y: spot.y };
        const created = netCreateGraph({ name, node: copy });
        netTouch();
        onGraphCreated(created);
      });
  };

  const deleteNode = node => {
    const meta = netNodeMeta(node, netCatalog());
    const count = (graph.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    confirmDialog(i18n.t('net.delete_node'), i18n.t('net.delete_node_confirm', { name: meta.title, count }), () => {
      cancelLink();
      netRemoveNode(graph, node.id);
      if (ui.selected === node.id) ui.selected = null;
      netTouch(); onChange(); draw();
      toast(i18n.t('net.node_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: meta.title }), danger: true });
  };

  const openEdgeDialog = (value, existing) => {
    const a = netFindNode(graph, value.from), b = netFindNode(graph, value.to);
    if (!a || !b) { toast(i18n.t('net.edge_missing'), 'err'); return; }
    const metaA = netNodeMeta(a, netCatalog()), metaB = netNodeMeta(b, netCatalog());
    const kind = h('input', { type: 'text', maxlength: 80, value: existing ? existing.type || '' : i18n.t(NET_LINK_DEFAULT),
      list: 'net-edge-types', 'aria-label': i18n.t('net.edge_type') });
    const direction = h('select', { 'aria-label': i18n.t('net.edge_direction') },
      [['out', i18n.t('net.edge_out')], ['in', i18n.t('net.edge_in')], ['both', i18n.t('net.edge_both')]]
        .map(([value2, text]) => h('option', { value: value2, text, selected: value2 === 'out' })));
    const note = h('textarea', { rows: 3, maxlength: 1000, 'aria-label': i18n.t('net.edge_note') });
    note.value = existing ? existing.note || '' : '';
    const arrow = h('span', { class: 'relation-arrow-glyph', 'aria-hidden': 'true' });
    const pairArrow = h('div', { class: 'relation-pair-arrow' }, arrow);
    const syncArrow = () => { arrow.textContent = direction.value === 'in' ? '←' : direction.value === 'both' ? '↔' : '→'; };
    direction.addEventListener('change', syncArrow);
    syncArrow();
    const body = h('div', { class: 'relation-editor net-edge-dialog' },
      h('div', { class: 'relation-pair' },
        h('section', { class: 'relation-endpoint current' },
          h('span', { class: 'relation-endpoint-role', text: i18n.t('net.edge_from') }),
          h('strong', { class: 'relation-endpoint-name', text: metaA.title }),
          h('span', { class: 'relation-endpoint-meta', text: metaA.label })),
        pairArrow,
        h('section', { class: 'relation-endpoint target' },
          h('span', { class: 'relation-endpoint-role', text: i18n.t('net.edge_to') }),
          h('strong', { class: 'relation-endpoint-name', text: metaB.title }),
          h('span', { class: 'relation-endpoint-meta', text: metaB.label }))),
      h('div', { class: 'relation-fields' },
        h('div', { class: 'field' }, h('label', { text: i18n.t('net.edge_type') }), kind),
        h('div', { class: 'field' }, h('label', { text: i18n.t('net.edge_direction') }), direction),
        h('div', { class: 'field relation-note-field' }, h('label', { text: i18n.t('net.edge_note') }), note)),
      h('datalist', { id: 'net-edge-types' },
        i18n.t('net.suggestions').split('|').map(item => h('option', { value: item }))));
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const type = kind.value.trim();
      if (!type) { toast(i18n.t('net.edge_required'), 'err'); kind.focus(); return; }
      const directed = direction.value !== 'both';
      const from = direction.value === 'in' ? value.to : value.from;
      const to = direction.value === 'in' ? value.from : value.to;
      const duplicate = netFindEdge(graph, from, to, type, directed);
      if (duplicate && duplicate.id !== existing?.id) { toast(i18n.t('net.edge_duplicate'), 'err'); return; }
      dialog.close();
      const edge = netSaveEdge(graph, { from, to, type, directed, note: note.value }, existing);
      ui.selected = null;
      netTouch(); onChange(); draw();
      toast(i18n.t(existing ? 'net.edge_updated' : 'net.edge_added'), 'ok');
      return edge;
    } });
    const dialog = modal(i18n.t(existing ? 'net.edge_edit' : 'net.edge_create'), body,
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    kind.focus(); kind.select?.();
  };

  const linkTo = node => {
    if (!ui.linking) return false;
    const from = ui.linking.from;
    if (!from) {
      ui.linking.from = node.id;
      ui.selected = node.id;
      draw();
      return true;
    }
    if (from === node.id) return true;
    ui.linking = null;
    wrap.classList.remove('net-linking');
    openEdgeDialog({ from, to: node.id }, null);
    draw();
    return true;
  };

  const detail = () => {
    clear(info);
    svg?.querySelectorAll('.net-node').forEach(item => {
      item.classList.toggle('selected', item.dataset.node === ui.selected);
    });
    svg?.querySelectorAll('.net-edge').forEach(edge => {
      const on = !!ui.selected && (edge.dataset.from === ui.selected || edge.dataset.to === ui.selected);
      edge.classList.toggle('highlighted', on);
    });
    const node = ui.selected ? netFindNode(graph, ui.selected) : null;
    if (!node) {
      info.appendChild(h('span', { class: 'small muted', text: i18n.t(compact ? 'net.record_focus_hint' : 'net.pick_node_hint') }));
      return;
    }
    const meta = netNodeMeta(node, netCatalog());
    const direct = (graph.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    const actions = h('div', { class: 'inline net-info-actions' });
    actions.appendChild(h('span', { class: 'net-info-name', text: meta.title }));
    actions.appendChild(h('span', { class: 'small muted', text: meta.label + (direct ? ' · ' + i18n.t('net.direct_count', { count: direct }) : '') }));
    if (!compact) {
      if (node.kind === 'text') {
        actions.appendChild(h('button', { class: 'mini', text: i18n.t('net.edit_note'), onclick: () => openNoteDialog(node, value => {
          node.title = value.title; node.text = value.text;
          netTouch(); onChange(); draw();
        }) }));
      } else {
        actions.appendChild(h('button', { class: 'mini', text: i18n.t('net.open_setting'), onclick: () => netOpenRecord(node) }));
      }
      actions.appendChild(h('button', { class: 'mini', text: i18n.t('net.from_here_link'), onclick: () => beginLink(node.id) }));
      actions.appendChild(h('button', { class: 'mini', text: i18n.t('net.from_here_graph'), onclick: () => openGraphFromNode(node) }));
      actions.appendChild(h('button', { class: 'mini danger', text: i18n.t('net.delete_node'), onclick: () => deleteNode(node) }));
    }
    info.appendChild(actions);
  };

  const beginLink = fromId => {
    cancelLink();
    ui.linking = { from: fromId || null };
    wrap.classList.toggle('net-linking', true);
    if (fromId) ui.selected = fromId;
    draw();
  };

  const draw = () => {
    clear(canvas);
    svg = null; layer = null; linkPreview = null;
    countEl.textContent = i18n.t('net.nodes_edges', {
      nodes: (graph.nodes || []).length, edges: (graph.edges || []).length
    });
    const view = visible();
    const catalog = netCatalog();
    const nodes = view.nodes, edges = view.edges;
    const viewNode = focusNode();
    if (!nodes.length) {
      clear(info);
      canvas.appendChild(h('div', { class: 'net-empty-stage' },
        h('strong', { text: i18n.t('net.stage_empty_title') }),
        h('p', { class: 'small muted', text: i18n.t(compact ? 'net.record_empty' : 'net.stage_empty_desc') }),
        compact ? null : h('div', { class: 'inline' },
          h('button', { class: 'primary', text: i18n.t('net.add_record'), onclick: () => pickRecord() }),
          h('button', { text: i18n.t('net.add_note'), onclick: () => openNoteDialog(null, value => {
            const node = netAddNoteNode(graph, value.title, value.text);
            ui.selected = node.id;
            netTouch(); onChange(); draw();
          }) }))));
      return;
    }
    if (!ui.pan) ui.pan = netFitPan(nodes, viewNode ? viewNode.id : null, ui.zoom || 1);
    svg = svgNode('svg', {
      viewBox: '0 0 ' + NET_WIDTH + ' ' + NET_HEIGHT,
      class: 'net-svg', role: 'group', 'aria-label': i18n.t('net.canvas_label')
    });
    const defs = svgNode('defs', {}, svgNode('marker', {
      id: markerId, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse'
    }, svgNode('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'net-arrow' })));
    layer = svgNode('g', { class: 'net-layer' });
    svg.appendChild(defs); svg.appendChild(layer);
    applyTransform();

    const nodeById = new Map(nodes.map(node => [node.id, node]));
    const pairCounts = new Map(), edgeUpdates = new Map(), edgeIndex = new Map();
    edges.forEach(edge => {
      const pair = [edge.from, edge.to].sort().join('|');
      const index = pairCounts.get(pair) || 0;
      pairCounts.set(pair, index + 1);
      edgeIndex.set(edge.id, index);
    });
    const edgeGeometry = edge => {
      const a = nodeById.get(edge.from), b = nodeById.get(edge.to);
      if (!a || !b) return null;
      const dx = b.x - a.x, dy = b.y - a.y, length = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / length, uy = dy / length;
      const start = edgeAnchor(a, dx, dy), end = edgeAnchor(b, -dx, -dy);
      const back = edge.directed === false ? 0 : 8;
      const ex = end.x - ux * back, ey = end.y - uy * back;
      const index = edgeIndex.get(edge.id) || 0;
      const bend = index ? 40 * Math.ceil(index / 2) * (index % 2 ? 1 : -1) : 0;
      const cx = (start.x + ex) / 2 - uy * bend, cy = (start.y + ey) / 2 + ux * bend;
      return {
        path: 'M' + start.x + ',' + start.y + ' Q' + cx + ',' + cy + ' ' + ex + ',' + ey,
        lx: (start.x + 2 * cx + ex) / 4, ly: (start.y + 2 * cy + ey) / 4 - 6
      };
    };
    const lines = svgNode('g', { class: 'net-edges' });
    layer.appendChild(lines);
    edges.forEach(edge => {
      const a = nodeById.get(edge.from), b = nodeById.get(edge.to);
      if (!a || !b) return;
      const geometry = edgeGeometry(edge);
      if (!geometry) return;
      const path = geometry.path;
      const group = svgNode('g', {
        class: 'net-edge' + (ui.selected && (edge.from === ui.selected || edge.to === ui.selected) ? ' highlighted' : ''),
        'data-edge': edge.id, 'data-from': edge.from, 'data-to': edge.to, role: 'button', tabindex: '0',
        onclick: event => { if (event) event.stopPropagation(); cancelLink(); openEdgeDialog({ from: edge.from, to: edge.to }, edge); },
        oncontextmenu: event => {
          event.preventDefault(); event.stopPropagation(); cancelLink();
          contextMenu([
            { label: i18n.t('net.edge_edit'), run: () => openEdgeDialog({ from: edge.from, to: edge.to }, edge) },
            { label: i18n.t('net.unlink'), danger: true, run: () => confirmDialog(i18n.t('net.unlink'), i18n.t('net.unlink_confirm'), () => {
              graph.edges = graph.edges.filter(item => item.id !== edge.id);
              netTouch(); onChange(); draw();
            }) }
          ], event);
        },
        onkeydown: event => { if (event.key === 'Enter') { event.preventDefault(); cancelLink(); openEdgeDialog({ from: edge.from, to: edge.to }, edge); } }
      });
      const line = svgNode('path', {
        d: path, fill: 'none', class: 'net-edge-line',
        ...(edge.directed === false ? {} : { 'marker-end': 'url(#' + markerId + ')' })
      });
      const hit = svgNode('path', {
        d: path, fill: 'none', stroke: '#000', 'stroke-opacity': 0, class: 'net-edge-hit',
        'stroke-width': 16, 'pointer-events': 'stroke'
      });
      const label = svgNode('text', {
        x: geometry.lx, y: geometry.ly, 'text-anchor': 'middle', class: 'net-edge-label'
      }, edge.type || '');
      const update = () => {
        const next = edgeGeometry(edge);
        if (!next) return;
        line.setAttribute('d', next.path);
        hit.setAttribute('d', next.path);
        label.setAttribute('x', next.lx);
        label.setAttribute('y', next.ly);
      };
      const meta = netNodeMeta(a, catalog), metaB = netNodeMeta(b, catalog);
      group.appendChild(hit); group.appendChild(line);
      group.appendChild(svgNode('title', {}, meta.title + ' ' + (edge.directed === false ? '↔' : '→') + ' ' + metaB.title + ' · ' + (edge.type || '')));
      group.appendChild(label);
      [edge.from, edge.to].forEach(key => {
        if (!edgeUpdates.has(key)) edgeUpdates.set(key, []);
        edgeUpdates.get(key).push(update);
      });
      lines.appendChild(group);
    });

    const recordColors = { characters: '#d9e9ff', factions: '#dbefe8', worldmap: '#f1e4d7',
      items: '#ffedcb', equipment: '#e6e2fa', other: '#e9e5f7' };
    const drawNode = node => {
      const meta = netNodeMeta(node, catalog);
      const isNote = node.kind === 'text';
      const isFocus = viewNode && viewNode.id === node.id;
      const group = svgNode('g', {
        class: 'net-node ' + (isNote ? 'is-note' : 'is-record coll-' + (node.collection || 'section'))
          + (ui.selected === node.id ? ' selected' : '') + (isFocus ? ' is-focus' : ''),
        'data-node': node.id, transform: 'translate(' + (node.x || 0) + ' ' + (node.y || 0) + ')',
        role: 'button', tabindex: '0', 'aria-label': meta.title + ' · ' + meta.label,
        onclick: event => {
          if (dragged) return;
          if (ui.linking) {
            event?.stopPropagation();
            linkTo(node);
            return;
          }
          ui.selected = node.id;
          if (event) event.stopPropagation();
          detail();
        },
        ondblclick: event => {
          event?.stopPropagation();
          if (dragged) return;
          if (compact) return;
          if (isNote) openNoteDialog(node, value => { node.title = value.title; node.text = value.text; netTouch(); onChange(); draw(); });
          else netOpenRecord(node);
        },
        oncontextmenu: event => {
          if (compact) return;
          event.preventDefault(); event.stopPropagation(); cancelLink();
          const items = [
            isNote
              ? { label: i18n.t('net.edit_note'), run: () => openNoteDialog(node, value => {
                  node.title = value.title; node.text = value.text; netTouch(); onChange(); draw();
                }) }
              : { label: i18n.t('net.open_setting'), run: () => netOpenRecord(node) },
            { label: i18n.t('net.from_here_link'), run: () => beginLink(node.id) },
            { label: i18n.t('net.from_here_graph'), run: () => openGraphFromNode(node) },
            { label: i18n.t('net.delete_node'), danger: true, run: () => deleteNode(node) }
          ];
          contextMenu(items, event);
        },
        onkeydown: event => {
          if (event.key === 'Enter') { event.preventDefault(); ui.selected = node.id; detail(); }
          if (event.key === ' ') {
            event.preventDefault();
            if (compact) return;
            if (isNote) openNoteDialog(node, value => { node.title = value.title; node.text = value.text; netTouch(); onChange(); draw(); });
            else netOpenRecord(node);
          }
        }
      });
      if (isNote) {
        group.appendChild(svgNode('rect', {
          class: 'net-node-shape', x: -NET_NOTE_W / 2, y: -NET_NOTE_H / 2,
          width: NET_NOTE_W, height: NET_NOTE_H, rx: 14, ry: 14
        }));
        const lines = netTextLines(meta.title, 7, 2);
        lines.forEach((line, index) => group.appendChild(svgNode('text', {
          x: 0, y: lines.length > 1 ? (index === 0 ? -4 : 10) : 4,
          'text-anchor': 'middle', class: 'net-node-name'
        }, line)));
        group.appendChild(svgNode('text', { x: 0, y: NET_NOTE_H / 2 + 14, 'text-anchor': 'middle', class: 'net-node-category' },
          i18n.t('net.note_label')));
      } else {
        group.appendChild(svgNode('circle', {
          class: 'net-node-shape', r: NET_RECORD_RADIUS,
          fill: recordColors[node.collection] || '#e3e8fb', stroke: '#b9cce1', 'stroke-width': 1.5
        }));
        const lines = netTextLines(meta.title, 7, 2);
        lines.forEach((line, index) => group.appendChild(svgNode('text', {
          x: 0, y: lines.length > 1 ? (index === 0 ? -9 : 5) : -3,
          'text-anchor': 'middle', class: 'net-node-name'
        }, line)));
        group.appendChild(svgNode('text', { x: 0, y: 21, 'text-anchor': 'middle', class: 'net-node-category' }, meta.label));
      }
      group.appendChild(svgNode('title', {}, meta.title + ' · ' + meta.label + (meta.missing ? ' · ' + i18n.t('net.missing_record') : '')));

      let dragged = false, start = null;
      const move = event => {
        if (!start || event.pointerId !== start.pointerId) return;
        if (!dragged && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < 3) return;
        const point = virtualPoint(event);
        dragged = true;
        node.x = Math.round((start.x + point.x - start.point.x) * 100) / 100;
        node.y = Math.round((start.y + point.y - start.point.y) * 100) / 100;
        group.setAttribute('transform', 'translate(' + node.x + ' ' + node.y + ')');
        (edgeUpdates.get(node.id) || []).forEach(update => update());
      };
      group.addEventListener('pointerdown', event => {
        if (ui.linking) { event.stopPropagation(); return; }
        if (event.button !== 0 || compact) return;
        event.stopPropagation(); dragged = false;
        start = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
          point: virtualPoint(event), x: node.x || 0, y: node.y || 0 };
        group.setPointerCapture(event.pointerId);
      });
      group.addEventListener('pointermove', move);
      group.addEventListener('pointerup', event => {
        if (!start || event.pointerId !== start.pointerId) return;
        move(event); start = null;
        if (dragged) { netTouch(); onChange(); }
        if (typeof group.releasePointerCapture === 'function' && group.hasPointerCapture?.(event.pointerId)) {
          group.releasePointerCapture(event.pointerId);
        }
        setTimeout(() => { dragged = false; }, 0);
      });
      group.addEventListener('pointercancel', () => { start = null; dragged = false; });
      group.addEventListener('lostpointercapture', () => { start = null; dragged = false; });
      layer.appendChild(group);
    };
    nodes.forEach(drawNode);

    linkPreview = svgNode('path', { class: 'net-link-preview', fill: 'none', 'stroke-width': 2,
      'stroke-dasharray': '7 5', 'marker-end': 'url(#' + markerId + ')', opacity: 0 });
    layer.appendChild(linkPreview);

    let panStart = null;
    svg.addEventListener('pointerdown', event => {
      if (event.target?.closest?.('.net-node') || event.target?.closest?.('.net-edge')) return;
      if (ui.linking) { cancelLink(); draw(); return; }
      const point = svgPoint(event);
      panStart = { x: point.x, y: point.y, panX: ui.pan.x, panY: ui.pan.y, moved: false, pointerId: event.pointerId };
      svg.setPointerCapture?.(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (ui.linking) previewLink(event);
      if (!panStart) return;
      const point = svgPoint(event);
      if (Math.hypot(point.x - panStart.x, point.y - panStart.y) > 3) panStart.moved = true;
      ui.pan = { x: panStart.panX + point.x - panStart.x, y: panStart.panY + point.y - panStart.y };
      applyTransform();
    });
    svg.addEventListener('pointerup', event => {
      const wasPan = panStart; panStart = null;
      if (svg.hasPointerCapture?.(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (wasPan && !wasPan.moved) {
        ui.selected = null;
        detail();
      }
    });
    svg.addEventListener('pointercancel', () => { panStart = null; });
    svg.addEventListener('wheel', event => {
      event.preventDefault();
      zoomTo((ui.zoom || 1) * (event.deltaY > 0 ? 0.9 : 1.1));
    }, { passive: false });

    canvas.appendChild(svg);
    wrap.classList.toggle('net-linking', !!ui.linking);
    detail();
  };

  const countEl = h('span', { class: 'small muted net-count' });
  const head = compact ? null : h('div', { class: 'net-graph-head' },
    h('div', { class: 'net-graph-title' },
      h('strong', { text: graph.name || i18n.t('net.untitled_graph') }),
      countEl),
    h('div', { class: 'inline net-tools' },
      h('button', { class: 'mini', text: i18n.t('net.add_node'), onclick: event => {
        const rect = event.currentTarget.getBoundingClientRect();
        contextMenu([
          { label: i18n.t('net.add_record'), run: () => pickRecord() },
          { label: i18n.t('net.add_note'), run: () => openNoteDialog(null, value => {
            const node = netAddNoteNode(graph, value.title, value.text);
            ui.selected = node.id;
            netTouch(); onChange(); draw();
          }) }
        ], { clientX: rect.left, clientY: rect.bottom });
      } }),
      h('button', {
        class: 'mini net-link-btn' + (ui.linking ? ' active' : ''), text: i18n.t('net.link'),
        title: i18n.t('net.link_hint'), 'aria-pressed': String(!!ui.linking),
        onclick: () => { if (ui.linking) { cancelLink(); draw(); } else beginLink(null); }
      }),
      h('div', { class: 'inline net-zoom' },
        h('button', { class: 'mini', text: '−', title: i18n.t('net.zoom_out'), 'aria-label': i18n.t('net.zoom_out'), onclick: () => {
          zoomTo((ui.zoom || 1) - 0.2);
        } }),
        h('button', { class: 'mini', text: '+', title: i18n.t('net.zoom_in'), 'aria-label': i18n.t('net.zoom_in'), onclick: () => {
          zoomTo((ui.zoom || 1) + 0.2);
        } }),
        h('button', { class: 'mini', text: i18n.t('net.reset_view'), onclick: () => {
          ui.zoom = 1; ui.pan = null; draw();
        } }))));

  if (head) wrap.appendChild(head);
  wrap.append(canvas, info);
  if (!compact) wrap.appendChild(h('div', { class: 'small muted net-hint', text: i18n.t('net.hint') }));
  draw();
  return wrap;
}

function netOpenRecord(node) {
  if (!node || node.kind === 'text') return;
  const ref = { collection: node.collection, id: node.recordId };
  if (node.collection === 'worldmap') {
    state.ui.world = { ...(state.ui.world || {}), sel: ref.id };
    go('world');
    return;
  }
  state.ui[ref.collection] = { ...(state.ui[ref.collection] || {}), sel: ref.id, q: '', category: null, tag: '' };
  state.ui.recordTabs = state.ui.recordTabs || {};
  state.ui.recordTabs[netRefKey(ref)] = 'content';
  go(ref.collection);
}

// ═══════════════════════════════════════════
// 页面：关系网（多张命名关系网，取代旧版单图关系网）
// ═══════════════════════════════════════════
function netRailItem(options) {
  const { active, onClick, onContextMenu, name, meta, id } = options;
  return h('button', {
    class: 'net-graph-item' + (active ? ' on' : ''),
    'data-graph': id,
    'aria-current': active ? 'true' : null,
    onclick: onClick,
    oncontextmenu: onContextMenu
  },
    h('span', { class: 'net-graph-name', text: name }),
    h('span', { class: 'small muted net-graph-meta', text: meta }));
}

function viewNetworks(main) {
  let ui = state.ui.networks;
  if (!ui || ui.novel !== state.activeNovelId) {
    ui = state.ui.networks = { novel: state.activeNovelId, railCollapsed: false };
  }
  const store = netStore();
  if (!netGraph(store.active)) store.active = store.graphs.length ? store.graphs[0].id : '';

  main.appendChild(pageHead(i18n.t('net.title'), i18n.t('net.desc'),
    h('button', { class: 'primary', text: i18n.t('net.new_graph'), onclick: () => netNewGraphDialog() })));

  const page = h('div', { class: 'net-page' + (ui.railCollapsed ? ' rail-collapsed' : '') });
  const rail = h('aside', { class: 'net-rail', 'aria-label': i18n.t('net.networks') });
  const stage = h('section', { class: 'net-main' });
  const handle = h('button', {
    type: 'button',
    class: 'edge-handle net-rail-handle' + (ui.railCollapsed ? ' is-collapsed' : ''),
    title: i18n.t(ui.railCollapsed ? 'net.rail_expand' : 'net.rail_collapse'),
    'aria-label': i18n.t(ui.railCollapsed ? 'net.rail_expand' : 'net.rail_collapse'),
    'aria-expanded': String(!ui.railCollapsed),
    onclick: () => { ui.railCollapsed = !ui.railCollapsed; renderMain(); }
  }, edgeHandleIcon());
  page.append(rail, handle, stage);
  main.appendChild(page);

  const drawRail = () => {
    clear(rail);
    rail.appendChild(h('div', { class: 'rail-head net-rail-head' },
      h('span', { class: 'rail-title', text: i18n.t('net.networks') }),
      h('span', { class: 'small muted rail-count', text: String(store.graphs.length) }),
      h('button', { class: 'rail-add', type: 'button', text: '+', title: i18n.t('net.new_graph'),
        'aria-label': i18n.t('net.new_graph'), onclick: () => netNewGraphDialog() })));
    if (ui.railCollapsed) return;
    const list = h('div', { class: 'rail-list net-rail-list' });
    store.graphs.forEach(graph => {
      list.appendChild(netRailItem({
        id: graph.id, active: store.active === graph.id, name: graph.name || i18n.t('net.untitled_graph'),
        meta: i18n.t('net.nodes_edges', { nodes: (graph.nodes || []).length, edges: (graph.edges || []).length }),
        onClick: () => { store.active = graph.id; netTouch(); drawRail(); drawStage(); },
        onContextMenu: event => {
          event.preventDefault();
          contextMenu([
            { label: i18n.t('net.rename_graph'), run: () => netRenameDialog(graph) },
            { label: i18n.t('net.duplicate_graph'), run: () => {
              const copy = netDuplicateGraph(graph.id);
              if (copy) { netTouch(); drawRail(); drawStage(); toast(i18n.t('net.graph_duplicated'), 'ok'); }
            } },
            { label: i18n.t('net.delete_graph'), danger: true, run: () => netDeleteDialog(graph) }
          ], event);
        }
      }));
    });
    if (!store.graphs.length) list.appendChild(h('p', { class: 'small muted net-rail-empty', text: i18n.t('net.rail_empty') }));
    rail.appendChild(list);
  };

  const drawStage = () => {
    clear(stage);
    const graph = netGraph(store.active);
    if (!graph) {
      stage.appendChild(h('div', { class: 'net-empty' },
        h('strong', { text: i18n.t('net.empty_title') }),
        h('p', { class: 'small muted', text: i18n.t('net.empty_desc') }),
        h('button', { class: 'primary', text: i18n.t('net.new_graph'), onclick: () => netNewGraphDialog() })));
      return;
    }
    stage.appendChild(netCanvas(graph, {
      onChange: () => { drawRail(); },
      onGraphCreated: created => { store.active = created.id; netTouch(); drawRail(); drawStage(); }
    }));
  };

  const netNewGraphDialog = () => {
    askDialog(i18n.t('net.new_graph'), i18n.t('net.graph_name'), i18n.t('net.graph_name_default'), value => {
      const name = String(value || '').trim();
      if (!name) { toast(i18n.t('net.graph_name_required'), 'err'); return; }
      const graph = netCreateGraph({ name });
      netTouch(); drawRail(); drawStage();
      toast(i18n.t('net.graph_created', { name: graph.name }), 'ok');
    });
  };
  const netRenameDialog = graph => {
    askDialog(i18n.t('net.rename_graph'), i18n.t('net.graph_name'), graph.name || '', value => {
      if (!netRenameGraph(graph.id, value)) { toast(i18n.t('net.graph_name_required'), 'err'); return; }
      netTouch(); drawRail(); drawStage();
    });
  };
  const netDeleteDialog = graph => {
    confirmDialog(i18n.t('net.delete_graph'), i18n.t('net.delete_graph_confirm', { name: graph.name || i18n.t('net.untitled_graph') }), () => {
      netDeleteGraph(graph.id);
      netTouch(); drawRail(); drawStage();
      toast(i18n.t('net.graph_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: graph.name || i18n.t('net.untitled_graph') }), danger: true });
  };

  drawRail();
  drawStage();
  // 离开页面时把防抖中的修改立刻落盘。
  state.ui.leave = { view: 'networks', fn: () => flushPendingSaves() };
}

function netRecordSection(ref, changed) {
  const box = h('div', { class: 'record-networks' });
  const draw = () => {
    clear(box);
    const store = netStore();
    const graphs = netGraphsOfRecord(ref);
    box.appendChild(h('div', { class: 'record-section-head' },
      h('h3', { text: i18n.t('net.record_heading', { count: graphs.length }) }),
      h('button', { class: 'mini', text: i18n.t('net.record_create'), onclick: () => netCreateCentered(ref) })));
    if (!graphs.length) {
      box.appendChild(h('p', { class: 'small muted', text: i18n.t('net.record_empty') }));
      return;
    }
    const picks = state.ui.netPicks = state.ui.netPicks || {};
    const pickKey = [state.activeNovelId || '', netRefKey(ref)].join('|');
    let current = graphs.find(graph => graph.id === picks[pickKey]);
    if (!current) { current = graphs[0]; picks[pickKey] = current.id; }
    const select = h('select', { 'aria-label': i18n.t('net.record_switch'), onchange: event => {
      picks[pickKey] = event.target.value; draw();
    } }, graphs.map(graph => h('option', {
      value: graph.id, selected: graph.id === current.id, text: graph.name || i18n.t('net.untitled_graph')
    })));
    const node = netRecordNode(current, ref);
    const direct = (current.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    box.appendChild(h('div', { class: 'inline net-record-tools' },
      select,
      h('button', { class: 'mini', text: i18n.t('net.record_open'), onclick: () => {
        store.active = current.id;
        netTouch();
        state.ui.networks = { novel: state.activeNovelId, railCollapsed: false };
        go('networks');
      } })));
    box.appendChild(h('p', { class: 'small muted', text: i18n.t('net.record_direct', {
      graph: current.name || i18n.t('net.untitled_graph'), count: direct
    }) }));
    box.appendChild(netCanvas(current, { focus: ref, compact: true, onChange: () => { netTouch(); } }));
  };
  draw();
  return box;
}

/** 「以此条目为中心新建关系网」：只是创建时把节点放在中心，图本身不绑定这个条目。 */
function netCreateCentered(ref) {
  const entry = netCatalog().get(netRefKey(ref));
  const name = entry ? entry.name : i18n.t('common.unnamed');
  askDialog(i18n.t('net.new_graph'), i18n.t('net.graph_name'), i18n.t('net.centered_default', { name }), value => {
    const title = String(value || '').trim();
    if (!title) { toast(i18n.t('net.graph_name_required'), 'err'); return; }
    const graph = netCreateGraph({ name: title });
    const node = { id: newId('mn'), kind: 'record', collection: ref.collection, recordId: ref.id,
      x: NET_WIDTH / 2, y: NET_HEIGHT / 2 };
    graph.nodes.push(node);
    netTouch();
    state.ui.networks = { novel: state.activeNovelId, railCollapsed: false };
    toast(i18n.t('net.graph_created', { name: graph.name }), 'ok');
    go('networks');
  });
}
