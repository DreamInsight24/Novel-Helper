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

/* NovelHelper —— 思维图谱：一个作品可以有多张关系网（思维导图）。
 * 一张图里既有「设定条目」节点（引用 characters / factions / items … 里的记录），
 * 也有「文字补充」节点（只属于这张图）。节点可以拖动、连线、断开；同一张图里的
 * 同一条设定只出现一次，同一本设定可以同时出现在多张图里，每张图各保存自己的
 * 节点位置、连线和文字补充。数据在 mindmap 集合里按作品保存。 */
'use strict';

const MIND_WIDTH = 1000;
const MIND_HEIGHT = 620;
const MIND_RECORD_RADIUS = 34;
const MIND_NOTE_W = 112;
const MIND_NOTE_H = 60;
const MIND_LINK_DEFAULT = 'relations.default_type';

let mindMarkerSeq = 0;

// ═══════════════════════════════════════════
// 数据（state.db.mindmap）
// ═══════════════════════════════════════════
function mindRecordNode(graph, ref) {
  if (!graph || !ref) return null;
  const target = relationKey(ref);
  return (graph.nodes || []).find(node =>
    node && node.kind !== 'text' && relationKey({ collection: node.collection, id: node.recordId }) === target) || null;
}

/** 某条设定出现在哪些关系网里。只按节点引用找，不给节点或关系网加「属于某人」的绑定。 */
function mindGraphsOfRecord(ref) {
  const target = relationKey(ref);
  return mindStore().graphs.filter(graph => (graph.nodes || []).some(node =>
    node && node.kind !== 'text' && relationKey({ collection: node.collection, id: node.recordId }) === target));
}

function mindStore() {
  const db = state.db = state.db || {};
  let store = db.mindmap;
  if (!store || typeof store !== 'object') store = db.mindmap = { version: 1, active: '', graphs: [] };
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

function mindGraph(id) { return mindStore().graphs.find(graph => graph.id === id) || null; }
function mindActiveGraph() { return mindGraph(mindStore().active); }

function mindRecordOf(node) {
  if (!node || node.kind === 'text' || !node.collection || !node.recordId) return null;
  if (!state.db) return null;
  if (node.collection === 'worldmap') return (state.db.worldmap?.regions || {})[node.recordId] || null;
  return findById(node.collection, node.recordId);
}

/** 节点标题与副标题：设定节点显示条目名与栏目名，找不到条目时显示「已删除的条目」。 */
function mindNodeMeta(node, catalog) {
  if (node.kind === 'text') {
    return { title: (node.title || '').trim() || i18n.t('mind.note_label'), label: i18n.t('mind.note_label'), missing: false };
  }
  const entry = catalog ? catalog.get(relationKey({ collection: node.collection, id: node.recordId })) : null;
  if (entry) return { title: entry.name || i18n.t('mind.missing_record'), label: entry.label || '', missing: false };
  const record = mindRecordOf(node);
  if (record) {
    const label = (settingEntries(true).find(item => item.coll === node.collection) || {}).label || i18n.t('mind.fallback_label');
    return { title: recordName(record), label, missing: false };
  }
  return { title: i18n.t('mind.missing_record'), label: i18n.t('mind.fallback_label'), missing: true };
}

function mindTouch() { touch('mindmap'); }

function mindFreeSpot(graph, near) {
  const nodes = graph.nodes || [];
  const baseX = near ? near.x + 160 : MIND_WIDTH / 2;
  const baseY = near ? near.y : MIND_HEIGHT / 2;
  for (let i = 0; i < 60; i += 1) {
    const angle = i * 2.399963;
    const radius = i === 0 ? 0 : 76 + 46 * Math.sqrt(i);
    const x = Math.round(baseX + radius * Math.cos(angle));
    const y = Math.round(baseY + radius * Math.sin(angle));
    if (!nodes.some(node => Math.hypot((node.x || 0) - x, (node.y || 0) - y) < 110)) return { x, y };
  }
  return { x: baseX + 160, y: baseY + 60 };
}

function mindCreateGraph(options) {
  options = options || {};
  const store = mindStore();
  const graph = { id: newId('mg'), name: String(options.name || '').trim() || i18n.t('mind.untitled_graph'), nodes: [], edges: [] };
  if (options.node) graph.nodes.push({ ...options.node, id: options.node.id || newId('mn') });
  store.graphs.push(graph);
  store.active = graph.id;
  return graph;
}

function mindDeleteGraph(id) {
  const store = mindStore();
  store.graphs = store.graphs.filter(graph => graph.id !== id);
  if (store.active === id) store.active = store.graphs.length ? store.graphs[0].id : '';
  return store;
}

function mindRenameGraph(id, name) {
  const graph = mindGraph(id);
  const value = String(name || '').trim();
  if (!graph || !value) return false;
  graph.name = value;
  return true;
}

function mindDuplicateGraph(id) {
  const source = mindGraph(id);
  if (!source) return null;
  const copy = { id: newId('mg'), name: source.name + i18n.t('mind.copy_suffix'), nodes: [], edges: [] };
  const nodeIds = new Map();
  (source.nodes || []).forEach(node => {
    const next = { ...node, id: newId('mn') };
    nodeIds.set(node.id, next.id);
    copy.nodes.push(next);
  });
  (source.edges || []).forEach(edge => copy.edges.push({ ...edge, id: newId('me'), from: nodeIds.get(edge.from), to: nodeIds.get(edge.to) }));
  copy.edges = copy.edges.filter(edge => edge.from && edge.to);
  mindStore().graphs.push(copy);
  mindStore().active = copy.id;
  return copy;
}

function mindAddRecordNode(graph, ref, position) {
  if (!graph || !ref) return null;
  if (mindRecordNode(graph, ref)) return null;
  const spot = position || mindFreeSpot(graph);
  const node = { id: newId('mn'), kind: 'record', collection: ref.collection, recordId: ref.id, x: spot.x, y: spot.y };
  graph.nodes.push(node);
  return node;
}

function mindAddNoteNode(graph, title, text, position) {
  const spot = position || mindFreeSpot(graph);
  const node = { id: newId('mn'), kind: 'text', title: String(title || '').trim() || i18n.t('mind.note_label'),
    text: String(text || ''), x: spot.x, y: spot.y };
  graph.nodes.push(node);
  return node;
}

function mindRemoveNode(graph, nodeId) {
  const before = graph.edges.length;
  graph.nodes = graph.nodes.filter(node => node.id !== nodeId);
  graph.edges = graph.edges.filter(edge => edge.from !== nodeId && edge.to !== nodeId);
  return before - graph.edges.length;
}

function mindFindEdge(graph, fromId, toId, type, directed) {
  return (graph.edges || []).find(edge => {
    if ((edge.directed !== false) !== directed) return false;
    if ((edge.type || '') !== type) return false;
    if (edge.from === fromId && edge.to === toId) return true;
    return !directed && edge.from === toId && edge.to === fromId;
  }) || null;
}

function mindSaveEdge(graph, value, existing) {
  const edge = existing || { id: newId('me') };
  edge.from = value.from;
  edge.to = value.to;
  edge.type = String(value.type || '').trim();
  edge.directed = value.directed !== false;
  edge.note = String(value.note || '').trim();
  if (!existing) graph.edges.push(edge);
  return edge;
}

function mindFindNode(graph, nodeId) {
  return (graph.nodes || []).find(node => node.id === nodeId) || null;
}

/** 画布上的节点分组（同一个节点被同一张图画一次）。 */
function mindVisible(graph, focus) {
  if (!focus) return { nodes: graph.nodes || [], edges: graph.edges || [] };
  const center = mindRecordNode(graph, focus);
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
function mindFitPan(nodes, focusId, zoom = 1) {
  if (!nodes.length) return { x: 0, y: 0 };
  const focusNode = focusId ? nodes.find(node => node.id === focusId) : null;
  const xs = nodes.map(node => node.x || 0), ys = nodes.map(node => node.y || 0);
  const cx = focusNode ? focusNode.x : (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = focusNode ? focusNode.y : (Math.min(...ys) + Math.max(...ys)) / 2;
  // 画布坐标先平移再缩放：pan + pos * zoom 要落在画布中心。
  return { x: MIND_WIDTH / 2 - cx * zoom, y: MIND_HEIGHT / 2 - cy * zoom };
}

function mindTextLines(text, perLine, lines) {
  const clean = String(text || '').replace(/^【示例】/, '');
  const out = [];
  for (let i = 0; i < lines; i += 1) {
    const chunk = clean.slice(i * perLine, (i + 1) * perLine);
    if (!chunk) break;
    out.push(i === lines - 1 && clean.length > (i + 1) * perLine ? chunk.slice(0, perLine - 1) + '…' : chunk);
  }
  return out.length ? out : [''];
}

function mindCanvas(graph, options) {
  options = options || {};
  const focus = options.focus || null;
  const compact = options.compact === true;
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  const onGraphCreated = typeof options.onGraphCreated === 'function' ? options.onGraphCreated : null;
  graph.nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  graph.edges = Array.isArray(graph.edges) ? graph.edges : [];

  const viewStore = state.ui.mindViews = state.ui.mindViews || {};
  const viewKey = [state.activeNovelId || '', graph.id, focus ? 'f:' + relationKey(focus) : 'all'].join('|');
  const ui = viewStore[viewKey] = viewStore[viewKey] || {
    zoom: focus ? 1.35 : 1, pan: null, selected: null, linking: null
  };

  const wrap = h('section', {
    class: 'mind-graph' + (compact ? ' mind-graph-compact' : ''),
    'aria-label': i18n.t('mind.canvas_label')
  });
  const canvas = h('div', { class: 'mind-canvas' });
  const info = h('div', { class: 'mind-info' });
  const markerId = 'mind-arrow-' + (++mindMarkerSeq);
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

  const visible = () => mindVisible(graph, focus);
  const focusNode = () => (focus ? mindRecordNode(graph, focus) : null);

  const applyTransform = () => {
    if (!layer || !ui.pan) return;
    layer.setAttribute('transform', 'translate(' + ui.pan.x + ' ' + ui.pan.y + ') scale(' + ui.zoom + ')');
  };
  /** 以画布中心为锚点缩放：屏幕位置 = pan + 画布坐标 * zoom。 */
  const zoomTo = nextZoom => {
    const old = ui.zoom || 1;
    const next = Math.max(0.35, Math.min(2.6, nextZoom));
    if (next === old) return;
    const cx = MIND_WIDTH / 2, cy = MIND_HEIGHT / 2;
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
      ? svg.getBoundingClientRect() : { left: 0, top: 0, width: MIND_WIDTH, height: MIND_HEIGHT };
    return {
      x: (event.clientX - rect.left) * MIND_WIDTH / (rect.width || MIND_WIDTH),
      y: (event.clientY - rect.top) * MIND_HEIGHT / (rect.height || MIND_HEIGHT)
    };
  };
  const virtualPoint = event => {
    const point = svgPoint(event);
    return { x: (point.x - (ui.pan?.x || 0)) / (ui.zoom || 1), y: (point.y - (ui.pan?.y || 0)) / (ui.zoom || 1) };
  };

  const nodeBox = node => (node.kind === 'text'
    ? { rx: MIND_NOTE_W / 2, ry: MIND_NOTE_H / 2 } : { r: MIND_RECORD_RADIUS });

  const edgeAnchor = (node, dx, dy) => {
    const length = Math.max(1e-6, Math.hypot(dx, dy));
    const ux = dx / length, uy = dy / length;
    if (node.kind === 'text') {
      const t = 1 / Math.max(1e-6, Math.hypot(ux / (MIND_NOTE_W / 2), uy / (MIND_NOTE_H / 2)));
      return { x: (node.x || 0) + ux * t, y: (node.y || 0) + uy * t };
    }
    return { x: (node.x || 0) + ux * MIND_RECORD_RADIUS, y: (node.y || 0) + uy * MIND_RECORD_RADIUS };
  };

  const previewLink = event => {
    if (!ui.linking || linkPreview === null) return;
    const node = mindFindNode(graph, ui.linking.from);
    if (!node) return;
    const point = virtualPoint(event);
    const dx = point.x - node.x, dy = point.y - node.y;
    const start = edgeAnchor(node, dx, dy);
    linkPreview.setAttribute('d', 'M' + start.x + ',' + start.y + ' L' + point.x + ',' + point.y);
    linkPreview.setAttribute('opacity', '0.9');
  };
  const cancelLink = () => {
    ui.linking = null;
    wrap.classList.remove('mind-linking');
    if (linkPreview) linkPreview.setAttribute('opacity', '0');
  };

  const openNoteDialog = (node, done) => {
    const title = h('input', { type: 'text', maxlength: 120, value: node ? node.title || '' : '',
      placeholder: i18n.t('mind.note_title'), 'aria-label': i18n.t('mind.note_title') });
    const text = h('textarea', { rows: 6, maxlength: 4000, placeholder: i18n.t('mind.note_placeholder'),
      'aria-label': i18n.t('mind.note_text') });
    text.value = node ? node.text || '' : '';
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const value = title.value.trim();
      if (!value) { toast(i18n.t('mind.note_title_required'), 'err'); title.focus(); return; }
      dialog.close();
      done({ title: value, text: text.value.trim() });
    } });
    const dialog = modal(i18n.t(node ? 'mind.note_edit' : 'mind.note_new'), h('div', { class: 'mind-note-form' },
      h('div', { class: 'field' }, h('label', { text: i18n.t('mind.note_title') }), title),
      h('div', { class: 'field' }, h('label', { text: i18n.t('mind.note_text') }), text)),
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    title.focus();
  };

  const pickRecord = () => {
    const catalog = relationCatalog();
    const existing = new Set((graph.nodes || []).filter(node => node.kind !== 'text')
      .map(node => relationKey({ collection: node.collection, id: node.recordId })));
    const options = [];
    catalog.forEach((node, key) => { if (!existing.has(key)) options.push({ value: key, label: node.name, meta: node.label }); });
    if (!options.length) { toast(i18n.t('mind.pick_empty'), 'err'); return; }
    const list = h('div', { class: 'list scroll mind-picker-list' });
    const query = h('input', { type: 'search', placeholder: i18n.t('mind.pick_search'),
      'aria-label': i18n.t('mind.pick_search') });
    const drawList = () => {
      clear(list);
      const term = query.value.trim().toLocaleLowerCase();
      const hits = options.filter(item => !term || (item.label + ' ' + item.meta).toLocaleLowerCase().includes(term));
      hits.forEach(item => list.appendChild(h('div', { class: 'list-item mind-pick-item', role: 'button', tabindex: '0',
        onclick: () => { dialog.close(); addRecord(item.value); },
        onkeydown: event => { if (event.key === 'Enter') { event.preventDefault(); dialog.close(); addRecord(item.value); } } },
        h('div', { class: 'name', text: item.label }), h('div', { class: 'meta', text: item.meta }))));
      if (!hits.length) list.appendChild(h('div', { class: 'mind-pick-empty small muted', text: i18n.t('mind.pick_empty') }));
    };
    query.addEventListener('input', drawList);
    const addRecord = key => {
      const node = catalog.get(key);
      if (!node) return;
      const created = mindAddRecordNode(graph, { collection: node.collection, id: node.id });
      if (!created) { toast(i18n.t('mind.already_in_graph', { name: node.name }), 'err'); return; }
      ui.selected = created.id;
      mindTouch(); onChange(); draw();
    };
    drawList();
    const dialog = modal(i18n.t('mind.pick_record'), h('div', { class: 'mind-pick' }, query, list),
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() })]);
    query.focus();
  };

  const openGraphFromNode = node => {
    if (!onGraphCreated) return;
    askDialog(i18n.t('mind.new_graph'), i18n.t('mind.graph_name'),
      i18n.t('mind.centered_default', { name: mindNodeMeta(node, relationCatalog()).title }), value => {
        const name = String(value || '').trim();
        if (!name) { toast(i18n.t('mind.graph_name_required'), 'err'); return; }
        const spot = { x: MIND_WIDTH / 2, y: MIND_HEIGHT / 2 };
        const copy = { ...node, id: newId('mn'), x: spot.x, y: spot.y };
        const created = mindCreateGraph({ name, node: copy });
        mindTouch();
        onGraphCreated(created);
      });
  };

  const deleteNode = node => {
    const meta = mindNodeMeta(node, relationCatalog());
    const count = (graph.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    confirmDialog(i18n.t('mind.delete_node'), i18n.t('mind.delete_node_confirm', { name: meta.title, count }), () => {
      cancelLink();
      mindRemoveNode(graph, node.id);
      if (ui.selected === node.id) ui.selected = null;
      mindTouch(); onChange(); draw();
      toast(i18n.t('mind.node_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: meta.title }), danger: true });
  };

  const openEdgeDialog = (value, existing) => {
    const a = mindFindNode(graph, value.from), b = mindFindNode(graph, value.to);
    if (!a || !b) { toast(i18n.t('mind.edge_missing'), 'err'); return; }
    const metaA = mindNodeMeta(a, relationCatalog()), metaB = mindNodeMeta(b, relationCatalog());
    const kind = h('input', { type: 'text', maxlength: 80, value: existing ? existing.type || '' : i18n.t(MIND_LINK_DEFAULT),
      list: 'mind-edge-types', 'aria-label': i18n.t('mind.edge_type') });
    const direction = h('select', { 'aria-label': i18n.t('mind.edge_direction') },
      [['out', i18n.t('mind.edge_out')], ['in', i18n.t('mind.edge_in')], ['both', i18n.t('mind.edge_both')]]
        .map(([value2, text]) => h('option', { value: value2, text, selected: value2 === 'out' })));
    const note = h('textarea', { rows: 3, maxlength: 1000, 'aria-label': i18n.t('mind.edge_note') });
    note.value = existing ? existing.note || '' : '';
    const arrow = h('span', { class: 'relation-arrow-glyph', 'aria-hidden': 'true' });
    const pairArrow = h('div', { class: 'relation-pair-arrow' }, arrow);
    const syncArrow = () => { arrow.textContent = direction.value === 'in' ? '←' : direction.value === 'both' ? '↔' : '→'; };
    direction.addEventListener('change', syncArrow);
    syncArrow();
    const body = h('div', { class: 'relation-editor mind-edge-dialog' },
      h('div', { class: 'relation-pair' },
        h('section', { class: 'relation-endpoint current' },
          h('span', { class: 'relation-endpoint-role', text: i18n.t('mind.edge_from') }),
          h('strong', { class: 'relation-endpoint-name', text: metaA.title }),
          h('span', { class: 'relation-endpoint-meta', text: metaA.label })),
        pairArrow,
        h('section', { class: 'relation-endpoint target' },
          h('span', { class: 'relation-endpoint-role', text: i18n.t('mind.edge_to') }),
          h('strong', { class: 'relation-endpoint-name', text: metaB.title }),
          h('span', { class: 'relation-endpoint-meta', text: metaB.label }))),
      h('div', { class: 'relation-fields' },
        h('div', { class: 'field' }, h('label', { text: i18n.t('mind.edge_type') }), kind),
        h('div', { class: 'field' }, h('label', { text: i18n.t('mind.edge_direction') }), direction),
        h('div', { class: 'field relation-note-field' }, h('label', { text: i18n.t('mind.edge_note') }), note)),
      h('datalist', { id: 'mind-edge-types' },
        i18n.t('relations.suggestions').split('|').map(item => h('option', { value: item }))));
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const type = kind.value.trim();
      if (!type) { toast(i18n.t('mind.edge_required'), 'err'); kind.focus(); return; }
      const directed = direction.value !== 'both';
      const from = direction.value === 'in' ? value.to : value.from;
      const to = direction.value === 'in' ? value.from : value.to;
      const duplicate = mindFindEdge(graph, from, to, type, directed);
      if (duplicate && duplicate.id !== existing?.id) { toast(i18n.t('mind.edge_duplicate'), 'err'); return; }
      dialog.close();
      const edge = mindSaveEdge(graph, { from, to, type, directed, note: note.value }, existing);
      ui.selected = null;
      mindTouch(); onChange(); draw();
      toast(i18n.t(existing ? 'mind.edge_updated' : 'mind.edge_added'), 'ok');
      return edge;
    } });
    const dialog = modal(i18n.t(existing ? 'mind.edge_edit' : 'mind.edge_create'), body,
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
    wrap.classList.remove('mind-linking');
    openEdgeDialog({ from, to: node.id }, null);
    draw();
    return true;
  };

  const detail = () => {
    clear(info);
    svg?.querySelectorAll('.mind-node').forEach(item => {
      item.classList.toggle('selected', item.dataset.node === ui.selected);
    });
    svg?.querySelectorAll('.mind-edge').forEach(edge => {
      const on = !!ui.selected && (edge.dataset.from === ui.selected || edge.dataset.to === ui.selected);
      edge.classList.toggle('highlighted', on);
    });
    const node = ui.selected ? mindFindNode(graph, ui.selected) : null;
    if (!node) {
      info.appendChild(h('span', { class: 'small muted', text: i18n.t(compact ? 'mind.record_focus_hint' : 'mind.pick_node_hint') }));
      return;
    }
    const meta = mindNodeMeta(node, relationCatalog());
    const direct = (graph.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    const actions = h('div', { class: 'inline mind-info-actions' });
    actions.appendChild(h('span', { class: 'mind-info-name', text: meta.title }));
    actions.appendChild(h('span', { class: 'small muted', text: meta.label + (direct ? ' · ' + i18n.t('mind.direct_count', { count: direct }) : '') }));
    if (!compact) {
      if (node.kind === 'text') {
        actions.appendChild(h('button', { class: 'mini', text: i18n.t('mind.edit_note'), onclick: () => openNoteDialog(node, value => {
          node.title = value.title; node.text = value.text;
          mindTouch(); onChange(); draw();
        }) }));
      } else {
        actions.appendChild(h('button', { class: 'mini', text: i18n.t('mind.open_setting'), onclick: () => mindOpenRecord(node) }));
      }
      actions.appendChild(h('button', { class: 'mini', text: i18n.t('mind.from_here_link'), onclick: () => beginLink(node.id) }));
      actions.appendChild(h('button', { class: 'mini', text: i18n.t('mind.from_here_graph'), onclick: () => openGraphFromNode(node) }));
      actions.appendChild(h('button', { class: 'mini danger', text: i18n.t('mind.delete_node'), onclick: () => deleteNode(node) }));
    }
    info.appendChild(actions);
  };

  const beginLink = fromId => {
    cancelLink();
    ui.linking = { from: fromId || null };
    wrap.classList.toggle('mind-linking', true);
    if (fromId) ui.selected = fromId;
    draw();
  };

  const draw = () => {
    clear(canvas);
    svg = null; layer = null; linkPreview = null;
    countEl.textContent = i18n.t('mind.nodes_edges', {
      nodes: (graph.nodes || []).length, edges: (graph.edges || []).length
    });
    const view = visible();
    const catalog = relationCatalog();
    const nodes = view.nodes, edges = view.edges;
    const viewNode = focusNode();
    if (!nodes.length) {
      clear(info);
      canvas.appendChild(h('div', { class: 'mind-empty-stage' },
        h('strong', { text: i18n.t('mind.stage_empty_title') }),
        h('p', { class: 'small muted', text: i18n.t(compact ? 'mind.record_empty' : 'mind.stage_empty_desc') }),
        compact ? null : h('div', { class: 'inline' },
          h('button', { class: 'primary', text: i18n.t('mind.add_record'), onclick: () => pickRecord() }),
          h('button', { text: i18n.t('mind.add_note'), onclick: () => openNoteDialog(null, value => {
            const node = mindAddNoteNode(graph, value.title, value.text);
            ui.selected = node.id;
            mindTouch(); onChange(); draw();
          }) }))));
      return;
    }
    if (!ui.pan) ui.pan = mindFitPan(nodes, viewNode ? viewNode.id : null, ui.zoom || 1);
    svg = svgNode('svg', {
      viewBox: '0 0 ' + MIND_WIDTH + ' ' + MIND_HEIGHT,
      class: 'mind-svg', role: 'group', 'aria-label': i18n.t('mind.canvas_label')
    });
    const defs = svgNode('defs', {}, svgNode('marker', {
      id: markerId, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse'
    }, svgNode('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'mind-arrow' })));
    layer = svgNode('g', { class: 'mind-layer' });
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
    const lines = svgNode('g', { class: 'mind-edges' });
    layer.appendChild(lines);
    edges.forEach(edge => {
      const a = nodeById.get(edge.from), b = nodeById.get(edge.to);
      if (!a || !b) return;
      const geometry = edgeGeometry(edge);
      if (!geometry) return;
      const path = geometry.path;
      const group = svgNode('g', {
        class: 'mind-edge' + (ui.selected && (edge.from === ui.selected || edge.to === ui.selected) ? ' highlighted' : ''),
        'data-edge': edge.id, 'data-from': edge.from, 'data-to': edge.to, role: 'button', tabindex: '0',
        onclick: event => { if (event) event.stopPropagation(); cancelLink(); openEdgeDialog({ from: edge.from, to: edge.to }, edge); },
        oncontextmenu: event => {
          event.preventDefault(); event.stopPropagation(); cancelLink();
          contextMenu([
            { label: i18n.t('mind.edge_edit'), run: () => openEdgeDialog({ from: edge.from, to: edge.to }, edge) },
            { label: i18n.t('mind.unlink'), danger: true, run: () => confirmDialog(i18n.t('mind.unlink'), i18n.t('mind.unlink_confirm'), () => {
              graph.edges = graph.edges.filter(item => item.id !== edge.id);
              mindTouch(); onChange(); draw();
            }) }
          ], event);
        },
        onkeydown: event => { if (event.key === 'Enter') { event.preventDefault(); cancelLink(); openEdgeDialog({ from: edge.from, to: edge.to }, edge); } }
      });
      const line = svgNode('path', {
        d: path, fill: 'none', class: 'mind-edge-line',
        ...(edge.directed === false ? {} : { 'marker-end': 'url(#' + markerId + ')' })
      });
      const hit = svgNode('path', {
        d: path, fill: 'none', stroke: '#000', 'stroke-opacity': 0, class: 'mind-edge-hit',
        'stroke-width': 16, 'pointer-events': 'stroke'
      });
      const label = svgNode('text', {
        x: geometry.lx, y: geometry.ly, 'text-anchor': 'middle', class: 'mind-edge-label'
      }, edge.type || '');
      const update = () => {
        const next = edgeGeometry(edge);
        if (!next) return;
        line.setAttribute('d', next.path);
        hit.setAttribute('d', next.path);
        label.setAttribute('x', next.lx);
        label.setAttribute('y', next.ly);
      };
      const meta = mindNodeMeta(a, catalog), metaB = mindNodeMeta(b, catalog);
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
      const meta = mindNodeMeta(node, catalog);
      const isNote = node.kind === 'text';
      const isFocus = viewNode && viewNode.id === node.id;
      const group = svgNode('g', {
        class: 'mind-node ' + (isNote ? 'is-note' : 'is-record coll-' + (node.collection || 'section'))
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
          if (isNote) openNoteDialog(node, value => { node.title = value.title; node.text = value.text; mindTouch(); onChange(); draw(); });
          else mindOpenRecord(node);
        },
        oncontextmenu: event => {
          if (compact) return;
          event.preventDefault(); event.stopPropagation(); cancelLink();
          const items = [
            isNote
              ? { label: i18n.t('mind.edit_note'), run: () => openNoteDialog(node, value => {
                  node.title = value.title; node.text = value.text; mindTouch(); onChange(); draw();
                }) }
              : { label: i18n.t('mind.open_setting'), run: () => mindOpenRecord(node) },
            { label: i18n.t('mind.from_here_link'), run: () => beginLink(node.id) },
            { label: i18n.t('mind.from_here_graph'), run: () => openGraphFromNode(node) },
            { label: i18n.t('mind.delete_node'), danger: true, run: () => deleteNode(node) }
          ];
          contextMenu(items, event);
        },
        onkeydown: event => {
          if (event.key === 'Enter') { event.preventDefault(); ui.selected = node.id; detail(); }
          if (event.key === ' ') {
            event.preventDefault();
            if (compact) return;
            if (isNote) openNoteDialog(node, value => { node.title = value.title; node.text = value.text; mindTouch(); onChange(); draw(); });
            else mindOpenRecord(node);
          }
        }
      });
      if (isNote) {
        group.appendChild(svgNode('rect', {
          class: 'mind-node-shape', x: -MIND_NOTE_W / 2, y: -MIND_NOTE_H / 2,
          width: MIND_NOTE_W, height: MIND_NOTE_H, rx: 14, ry: 14
        }));
        const lines = mindTextLines(meta.title, 7, 2);
        lines.forEach((line, index) => group.appendChild(svgNode('text', {
          x: 0, y: lines.length > 1 ? (index === 0 ? -4 : 10) : 4,
          'text-anchor': 'middle', class: 'mind-node-name'
        }, line)));
        group.appendChild(svgNode('text', { x: 0, y: MIND_NOTE_H / 2 + 14, 'text-anchor': 'middle', class: 'mind-node-category' },
          i18n.t('mind.note_label')));
      } else {
        group.appendChild(svgNode('circle', {
          class: 'mind-node-shape', r: MIND_RECORD_RADIUS,
          fill: recordColors[node.collection] || '#e3e8fb', stroke: '#b9cce1', 'stroke-width': 1.5
        }));
        const lines = mindTextLines(meta.title, 7, 2);
        lines.forEach((line, index) => group.appendChild(svgNode('text', {
          x: 0, y: lines.length > 1 ? (index === 0 ? -9 : 5) : -3,
          'text-anchor': 'middle', class: 'mind-node-name'
        }, line)));
        group.appendChild(svgNode('text', { x: 0, y: 21, 'text-anchor': 'middle', class: 'mind-node-category' }, meta.label));
      }
      group.appendChild(svgNode('title', {}, meta.title + ' · ' + meta.label + (meta.missing ? ' · ' + i18n.t('mind.missing_record') : '')));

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
        if (dragged) { mindTouch(); onChange(); }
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

    linkPreview = svgNode('path', { class: 'mind-link-preview', fill: 'none', 'stroke-width': 2,
      'stroke-dasharray': '7 5', 'marker-end': 'url(#' + markerId + ')', opacity: 0 });
    layer.appendChild(linkPreview);

    let panStart = null;
    svg.addEventListener('pointerdown', event => {
      if (event.target?.closest?.('.mind-node') || event.target?.closest?.('.mind-edge')) return;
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
    wrap.classList.toggle('mind-linking', !!ui.linking);
    detail();
  };

  const countEl = h('span', { class: 'small muted mind-count' });
  const head = compact ? null : h('div', { class: 'mind-graph-head' },
    h('div', { class: 'mind-graph-title' },
      h('strong', { text: graph.name || i18n.t('mind.untitled_graph') }),
      countEl),
    h('div', { class: 'inline mind-tools' },
      h('button', { class: 'mini', text: i18n.t('mind.add_node'), onclick: event => {
        const rect = event.currentTarget.getBoundingClientRect();
        contextMenu([
          { label: i18n.t('mind.add_record'), run: () => pickRecord() },
          { label: i18n.t('mind.add_note'), run: () => openNoteDialog(null, value => {
            const node = mindAddNoteNode(graph, value.title, value.text);
            ui.selected = node.id;
            mindTouch(); onChange(); draw();
          }) }
        ], { clientX: rect.left, clientY: rect.bottom });
      } }),
      h('button', {
        class: 'mini mind-link-btn' + (ui.linking ? ' active' : ''), text: i18n.t('mind.link'),
        title: i18n.t('mind.link_hint'), 'aria-pressed': String(!!ui.linking),
        onclick: () => { if (ui.linking) { cancelLink(); draw(); } else beginLink(null); }
      }),
      h('div', { class: 'inline mind-zoom' },
        h('button', { class: 'mini', text: '−', title: i18n.t('mind.zoom_out'), 'aria-label': i18n.t('mind.zoom_out'), onclick: () => {
          zoomTo((ui.zoom || 1) - 0.2);
        } }),
        h('button', { class: 'mini', text: '+', title: i18n.t('mind.zoom_in'), 'aria-label': i18n.t('mind.zoom_in'), onclick: () => {
          zoomTo((ui.zoom || 1) + 0.2);
        } }),
        h('button', { class: 'mini', text: i18n.t('mind.reset_view'), onclick: () => {
          ui.zoom = 1; ui.pan = null; draw();
        } }))));

  if (head) wrap.appendChild(head);
  wrap.append(canvas, info);
  if (!compact) wrap.appendChild(h('div', { class: 'small muted mind-hint', text: i18n.t('mind.hint') }));
  draw();
  return wrap;
}

function mindOpenRecord(node) {
  if (!node || node.kind === 'text') return;
  const ref = { collection: node.collection, id: node.recordId };
  if (node.collection === 'worldmap') { openRelationRecord(ref); return; }
  state.ui[ref.collection] = { ...(state.ui[ref.collection] || {}), sel: ref.id, q: '', category: null, tag: '' };
  state.ui.recordTabs = state.ui.recordTabs || {};
  state.ui.recordTabs[relationKey(ref)] = 'content';
  go(ref.collection);
}

// ═══════════════════════════════════════════
// 页面：思维图谱
// ═══════════════════════════════════════════
function mindRailItem(options) {
  const { active, onClick, onContextMenu, name, meta, legacy, id } = options;
  return h('button', {
    class: 'mind-graph-item' + (active ? ' on' : '') + (legacy ? ' is-legacy' : ''),
    'data-graph': legacy ? '' : id, 'data-legacy': legacy ? '1' : null,
    'aria-current': active ? 'true' : null,
    onclick: onClick,
    oncontextmenu: onContextMenu
  },
    h('span', { class: 'mind-graph-name', text: name }),
    legacy ? h('span', { class: 'mind-graph-badge', text: i18n.t('mind.builtin') }) : null,
    h('span', { class: 'small muted mind-graph-meta', text: meta }));
}

function viewMindmap(main) {
  let ui = state.ui.mindmap;
  if (!ui || ui.novel !== state.activeNovelId) {
    ui = state.ui.mindmap = { novel: state.activeNovelId, railCollapsed: false, legacy: false };
  }
  const store = mindStore();
  if (!mindGraph(store.active)) store.active = store.graphs.length ? store.graphs[0].id : '';

  main.appendChild(pageHead(i18n.t('mind.title'), i18n.t('mind.desc'),
    h('button', { class: 'primary', text: i18n.t('mind.new_graph'), onclick: () => mindNewGraphDialog() })));

  const page = h('div', { class: 'mind-page' + (ui.railCollapsed ? ' rail-collapsed' : '') });
  const rail = h('aside', { class: 'mind-rail', 'aria-label': i18n.t('mind.networks') });
  const stage = h('section', { class: 'mind-main' });
  const handle = h('button', {
    type: 'button',
    class: 'edge-handle mind-rail-handle' + (ui.railCollapsed ? ' is-collapsed' : ''),
    title: i18n.t(ui.railCollapsed ? 'mind.rail_expand' : 'mind.rail_collapse'),
    'aria-label': i18n.t(ui.railCollapsed ? 'mind.rail_expand' : 'mind.rail_collapse'),
    'aria-expanded': String(!ui.railCollapsed),
    onclick: () => { ui.railCollapsed = !ui.railCollapsed; renderMain(); }
  }, edgeHandleIcon());
  page.append(rail, handle, stage);
  main.appendChild(page);

  const drawRail = () => {
    clear(rail);
    rail.appendChild(h('div', { class: 'rail-head mind-rail-head' },
      h('span', { class: 'rail-title', text: i18n.t('mind.networks') }),
      h('span', { class: 'small muted rail-count', text: String(store.graphs.length) }),
      h('button', { class: 'rail-add', type: 'button', text: '+', title: i18n.t('mind.new_graph'),
        'aria-label': i18n.t('mind.new_graph'), onclick: () => mindNewGraphDialog() })));
    if (ui.railCollapsed) return;
    const list = h('div', { class: 'rail-list mind-rail-list' });
    list.appendChild(mindRailItem({
      legacy: true, active: ui.legacy, name: i18n.t('mind.legacy'), meta: i18n.t('mind.legacy_desc'),
      onClick: () => { ui.legacy = true; drawRail(); drawStage(); },
      onContextMenu: event => { event.preventDefault(); }
    }));
    store.graphs.forEach(graph => {
      list.appendChild(mindRailItem({
        id: graph.id, active: !ui.legacy && store.active === graph.id, name: graph.name || i18n.t('mind.untitled_graph'),
        meta: i18n.t('mind.nodes_edges', { nodes: (graph.nodes || []).length, edges: (graph.edges || []).length }),
        onClick: () => { ui.legacy = false; store.active = graph.id; mindTouch(); drawRail(); drawStage(); },
        onContextMenu: event => {
          event.preventDefault();
          contextMenu([
            { label: i18n.t('mind.rename_graph'), run: () => mindRenameDialog(graph) },
            { label: i18n.t('mind.duplicate_graph'), run: () => {
              const copy = mindDuplicateGraph(graph.id);
              if (copy) { ui.legacy = false; mindTouch(); drawRail(); drawStage(); toast(i18n.t('mind.graph_duplicated'), 'ok'); }
            } },
            { label: i18n.t('mind.delete_graph'), danger: true, run: () => mindDeleteDialog(graph) }
          ], event);
        }
      }));
    });
    if (!store.graphs.length) {
      list.appendChild(h('p', { class: 'small muted mind-rail-empty', text: i18n.t('mind.rail_empty') }));
    }
    rail.appendChild(list);
  };

  const drawStage = () => {
    clear(stage);
    if (ui.legacy) {
      const legacy = h('div', { class: 'mind-legacy' },
        h('div', { class: 'mind-graph-head mind-legacy-head' },
          h('div', { class: 'mind-graph-title' },
            h('strong', { text: i18n.t('mind.legacy') }),
            h('span', { class: 'small muted', text: i18n.t('mind.legacy_note') })),
          h('div', { class: 'inline' },
            h('button', { class: 'mini', text: i18n.t('mind.legacy_open'), onclick: () => go('relations') }))),
        h('div', { class: 'mind-legacy-body' },
          relationGraph({ collection: 'network', id: 'all' }, relationCatalog(), false,
            { network: true, changed: () => drawStage() })));
      stage.appendChild(legacy);
      return;
    }
    const graph = mindGraph(store.active);
    if (!graph) {
      stage.appendChild(h('div', { class: 'mind-empty' },
        h('strong', { text: i18n.t('mind.empty_title') }),
        h('p', { class: 'small muted', text: i18n.t('mind.empty_desc') }),
        h('button', { class: 'primary', text: i18n.t('mind.new_graph'), onclick: () => mindNewGraphDialog() })));
      return;
    }
    stage.appendChild(mindCanvas(graph, {
      onChange: () => { drawRail(); },
      onGraphCreated: created => { ui.legacy = false; store.active = created.id; mindTouch(); drawRail(); drawStage(); }
    }));
  };

  const mindNewGraphDialog = () => {
    askDialog(i18n.t('mind.new_graph'), i18n.t('mind.graph_name'), i18n.t('mind.graph_name_default'), value => {
      const name = String(value || '').trim();
      if (!name) { toast(i18n.t('mind.graph_name_required'), 'err'); return; }
      const graph = mindCreateGraph({ name });
      ui.legacy = false;
      mindTouch(); drawRail(); drawStage();
      toast(i18n.t('mind.graph_created', { name: graph.name }), 'ok');
    });
  };
  const mindRenameDialog = graph => {
    askDialog(i18n.t('mind.rename_graph'), i18n.t('mind.graph_name'), graph.name || '', value => {
      if (!mindRenameGraph(graph.id, value)) { toast(i18n.t('mind.graph_name_required'), 'err'); return; }
      mindTouch(); drawRail(); drawStage();
    });
  };
  const mindDeleteDialog = graph => {
    confirmDialog(i18n.t('mind.delete_graph'), i18n.t('mind.delete_graph_confirm', { name: graph.name || i18n.t('mind.untitled_graph') }), () => {
      mindDeleteGraph(graph.id);
      if (!mindGraph(store.active) && !store.graphs.length) ui.legacy = false;
      mindTouch(); drawRail(); drawStage();
      toast(i18n.t('mind.graph_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: graph.name || i18n.t('mind.untitled_graph') }), danger: true });
  };

  drawRail();
  drawStage();
  // 离开页面时把防抖中的修改立刻落盘。
  state.ui.leave = { view: 'mindmap', fn: () => flushPendingSaves() };
}

/** 在条目编辑器的「关联」页里：列出这个条目所在的关系网，切换查看与新建。 */
function mindRecordSection(ref, changed) {
  const box = h('div', { class: 'record-mind' });
  const draw = () => {
    clear(box);
    const store = mindStore();
    const graphs = mindGraphsOfRecord(ref);
    box.appendChild(h('div', { class: 'record-section-head' },
      h('h3', { text: i18n.t('mind.record_heading', { count: graphs.length }) }),
      h('button', { class: 'mini', text: i18n.t('mind.record_create'), onclick: () => mindCreateCentered(ref) })));
    if (!graphs.length) {
      box.appendChild(h('p', { class: 'small muted', text: i18n.t('mind.record_empty') }));
      return;
    }
    const picks = state.ui.mindPicks = state.ui.mindPicks || {};
    const pickKey = [state.activeNovelId || '', relationKey(ref)].join('|');
    let current = graphs.find(graph => graph.id === picks[pickKey]);
    if (!current) { current = graphs[0]; picks[pickKey] = current.id; }
    const select = h('select', { 'aria-label': i18n.t('mind.record_switch'), onchange: event => {
      picks[pickKey] = event.target.value; draw();
    } }, graphs.map(graph => h('option', {
      value: graph.id, selected: graph.id === current.id, text: graph.name || i18n.t('mind.untitled_graph')
    })));
    const node = mindRecordNode(current, ref);
    const direct = (current.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    box.appendChild(h('div', { class: 'inline mind-record-tools' },
      select,
      h('button', { class: 'mini', text: i18n.t('mind.record_open'), onclick: () => {
        store.active = current.id;
        mindTouch();
        state.ui.mindmap = { novel: state.activeNovelId, railCollapsed: false, legacy: false };
        go('mindmap');
      } })));
    box.appendChild(h('p', { class: 'small muted', text: i18n.t('mind.record_direct', {
      graph: current.name || i18n.t('mind.untitled_graph'), count: direct
    }) }));
    box.appendChild(mindCanvas(current, { focus: ref, compact: true, onChange: () => { mindTouch(); } }));
  };
  draw();
  return box;
}

/** 「以此条目为中心新建关系网」：只是创建时把节点放在中心，图本身不绑定这个条目。 */
function mindCreateCentered(ref) {
  const entry = relationCatalog().get(relationKey(ref));
  const name = entry ? entry.name : i18n.t('common.unnamed');
  askDialog(i18n.t('mind.new_graph'), i18n.t('mind.graph_name'), i18n.t('mind.centered_default', { name }), value => {
    const title = String(value || '').trim();
    if (!title) { toast(i18n.t('mind.graph_name_required'), 'err'); return; }
    const graph = mindCreateGraph({ name: title });
    const node = { id: newId('mn'), kind: 'record', collection: ref.collection, recordId: ref.id,
      x: MIND_WIDTH / 2, y: MIND_HEIGHT / 2 };
    graph.nodes.push(node);
    mindTouch();
    state.ui.mindmap = { novel: state.activeNovelId, railCollapsed: false, legacy: false };
    toast(i18n.t('mind.graph_created', { name: graph.name }), 'ok');
    go('mindmap');
  });
}
