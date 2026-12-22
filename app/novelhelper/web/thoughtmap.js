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

/* NovelHelper —— 思维图谱：比关系网更宏观、更全局的故事级图谱。
 * 一个作品可以有多张命名图谱（例如「主线」「伏笔」）；节点是带详细正文的
 * 「约束 / 提示 / 补充」卡片，只写故事层面的想法，不引用设定条目。本模块与
 * 关系网（networks.js）是两套独立实现：数据在 thoughtmap 集合，节点与连线的
 * 读写、画布和样式都不共用关系网的代码。 */
'use strict';

const THOUGHT_WIDTH = 1000;
const THOUGHT_HEIGHT = 620;
const THOUGHT_CARD_W = 208;
const THOUGHT_CARD_H = 104;
const THOUGHT_KINDS = ['constraint', 'hint', 'note'];

let thoughtMarkerSeq = 0;

// ═══════════════════════════════════════════
// 数据（state.db.thoughtmap）
// ═══════════════════════════════════════════
function thoughtStore() {
  const db = state.db = state.db || {};
  let store = db.thoughtmap;
  if (!store || typeof store !== 'object') store = db.thoughtmap = { version: 1, active: '', graphs: [] };
  if (!Array.isArray(store.graphs)) store.graphs = [];
  store.graphs = store.graphs.filter(graph => graph && typeof graph === 'object');
  store.graphs.forEach(graph => {
    graph.id = graph.id || newId('tg');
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
      if (!THOUGHT_KINDS.includes(node.kind)) node.kind = 'note';
      node.title = typeof node.title === 'string' ? node.title : '';
      node.detail = typeof node.detail === 'string' ? node.detail : '';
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

function thoughtGraph(id) { return thoughtStore().graphs.find(graph => graph.id === id) || null; }
function thoughtActiveGraph() { return thoughtGraph(thoughtStore().active); }
function thoughtFindNode(graph, nodeId) { return (graph.nodes || []).find(node => node.id === nodeId) || null; }
function thoughtTouch() { touch('thoughtmap'); }

function thoughtNodeTitle(node) {
  return String(node?.title || '').trim() || i18n.t('thought.untitled_node');
}

function thoughtKindLabel(kind) { return i18n.t('thought.kind_' + (THOUGHT_KINDS.includes(kind) ? kind : 'note')); }

/** 新卡片放在已有卡片之外，别叠在一起。 */
function thoughtFreeSpot(graph, near) {
  const nodes = graph.nodes || [];
  const baseX = near ? near.x + 240 : THOUGHT_WIDTH / 2;
  const baseY = near ? near.y : THOUGHT_HEIGHT / 2;
  for (let i = 0; i < 60; i += 1) {
    const angle = i * 2.399963;
    const radius = i === 0 ? 0 : 150 + 70 * Math.sqrt(i);
    const x = Math.round(baseX + radius * Math.cos(angle));
    const y = Math.round(baseY + radius * Math.sin(angle));
    if (!nodes.some(node => Math.abs((node.x || 0) - x) < THOUGHT_CARD_W + 16
      && Math.abs((node.y || 0) - y) < THOUGHT_CARD_H + 16)) return { x, y };
  }
  return { x: baseX + 240, y: baseY + 80 };
}

function thoughtCreateGraph(options) {
  options = options || {};
  const store = thoughtStore();
  const graph = { id: newId('tg'), name: String(options.name || '').trim() || i18n.t('thought.untitled_graph'), nodes: [], edges: [] };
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
  const copy = { id: newId('tg'), name: source.name + i18n.t('thought.copy_suffix'), nodes: [], edges: [] };
  const nodeIds = new Map();
  (source.nodes || []).forEach(node => {
    const next = { ...node, id: newId('tn') };
    nodeIds.set(node.id, next.id);
    copy.nodes.push(next);
  });
  (source.edges || []).forEach(edge => copy.edges.push({ ...edge, id: newId('te'), from: nodeIds.get(edge.from), to: nodeIds.get(edge.to) }));
  copy.edges = copy.edges.filter(edge => edge.from && edge.to);
  thoughtStore().graphs.push(copy);
  thoughtStore().active = copy.id;
  return copy;
}

function thoughtAddNode(graph, value, position) {
  const spot = position || thoughtFreeSpot(graph);
  const node = {
    id: newId('tn'), kind: THOUGHT_KINDS.includes(value.kind) ? value.kind : 'note',
    title: String(value.title || '').trim() || i18n.t('thought.untitled_node'),
    detail: String(value.detail || ''),
    x: spot.x, y: spot.y
  };
  graph.nodes.push(node);
  return node;
}

function thoughtRemoveNode(graph, nodeId) {
  const before = graph.edges.length;
  graph.nodes = graph.nodes.filter(node => node.id !== nodeId);
  graph.edges = graph.edges.filter(edge => edge.from !== nodeId && edge.to !== nodeId);
  return before - graph.edges.length;
}

function thoughtFindEdge(graph, fromId, toId, type, directed) {
  return (graph.edges || []).find(edge => {
    if ((edge.directed !== false) !== directed) return false;
    if ((edge.type || '') !== type) return false;
    if (edge.from === fromId && edge.to === toId) return true;
    return !directed && edge.from === toId && edge.to === fromId;
  }) || null;
}

function thoughtSaveEdge(graph, value, existing) {
  const edge = existing || { id: newId('te') };
  edge.from = value.from;
  edge.to = value.to;
  edge.type = String(value.type || '').trim();
  edge.directed = value.directed !== false;
  edge.note = String(value.note || '').trim();
  if (!existing) graph.edges.push(edge);
  return edge;
}

// ═══════════════════════════════════════════
// 画布：详细卡片节点 + 连线
// ═══════════════════════════════════════════
function thoughtFitPan(nodes, zoom = 1) {
  if (!nodes.length) return { x: 0, y: 0 };
  const xs = nodes.map(node => node.x || 0), ys = nodes.map(node => node.y || 0);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return { x: THOUGHT_WIDTH / 2 - cx * zoom, y: THOUGHT_HEIGHT / 2 - cy * zoom };
}

/** 按显示宽度折行（中文按 1 个字宽、西文按 0.55 个字宽估算）。 */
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
  // 还有没画完的内容：最后一行末尾加省略号。
  const shown = lines.join('').length;
  if (shown < clean.length && lines.length) lines[lines.length - 1] = lines[lines.length - 1].slice(0, Math.max(1, perLine - 1)) + '…';
  return lines.length ? lines : [''];
}

function thoughtCanvas(graph, options) {
  options = options || {};
  const onChange = typeof options.onChange === 'function' ? options.onChange : () => {};
  graph.nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
  graph.edges = Array.isArray(graph.edges) ? graph.edges : [];

  const viewStore = state.ui.thoughtViews = state.ui.thoughtViews || {};
  const viewKey = [state.activeNovelId || '', graph.id].join('|');
  const ui = viewStore[viewKey] = viewStore[viewKey] || { zoom: 1, pan: null, selected: null, linking: null };

  const wrap = h('section', { class: 'thought-graph', 'aria-label': i18n.t('thought.canvas_label') });
  const canvas = h('div', { class: 'thought-canvas' });
  const info = h('div', { class: 'thought-info' });
  const countEl = h('span', { class: 'small muted thought-count' });
  const markerId = 'thought-arrow-' + (++thoughtMarkerSeq);
  let svg = null, layer = null, linkPreview = null;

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

  // 卡片边界上的连线起点：按卡片矩形裁出交点。
  const edgeAnchor = (node, dx, dy) => {
    const length = Math.max(1e-6, Math.hypot(dx, dy));
    const ux = dx / length, uy = dy / length;
    const scale = 1 / Math.max(1e-6, Math.hypot(ux / (THOUGHT_CARD_W / 2), uy / (THOUGHT_CARD_H / 2)));
    return { x: (node.x || 0) + ux * scale, y: (node.y || 0) + uy * scale };
  };

  const cancelLink = () => {
    ui.linking = null;
    wrap.classList.remove('thought-linking');
    if (linkPreview) linkPreview.setAttribute('opacity', '0');
  };
  const beginLink = fromId => {
    cancelLink();
    ui.linking = { from: fromId || null };
    wrap.classList.toggle('thought-linking', true);
    if (fromId) ui.selected = fromId;
    draw();
  };
  const previewLink = event => {
    if (!ui.linking || linkPreview === null) return;
    const node = thoughtFindNode(graph, ui.linking.from);
    if (!node) return;
    const point = virtualPoint(event);
    const start = edgeAnchor(node, point.x - node.x, point.y - node.y);
    linkPreview.setAttribute('d', 'M' + start.x + ',' + start.y + ' L' + point.x + ',' + point.y);
    linkPreview.setAttribute('opacity', '0.9');
  };

  const openNodeDialog = (node, done) => {
    const title = h('input', { type: 'text', maxlength: 160, value: node ? node.title || '' : '',
      placeholder: i18n.t('thought.title_placeholder'), 'aria-label': i18n.t('thought.node_title') });
    const kind = h('select', { 'aria-label': i18n.t('thought.node_kind') },
      THOUGHT_KINDS.map(value => h('option', {
        value, text: thoughtKindLabel(value), selected: (node ? node.kind : 'note') === value
      })));
    const detail = h('textarea', { rows: 9, maxlength: 8000, placeholder: i18n.t('thought.detail_placeholder'),
      'aria-label': i18n.t('thought.node_detail') });
    detail.value = node ? node.detail || '' : '';
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const value = title.value.trim();
      if (!value) { toast(i18n.t('thought.title_required'), 'err'); title.focus(); return; }
      dialog.close();
      done({ title: value, kind: kind.value, detail: detail.value.trim() });
    } });
    const dialog = modal(i18n.t(node ? 'thought.node_edit' : 'thought.node_new'), h('div', { class: 'thought-node-form' },
      h('div', { class: 'field' }, h('label', { text: i18n.t('thought.node_title') }), title),
      h('div', { class: 'field' }, h('label', { text: i18n.t('thought.node_kind') }), kind),
      h('div', { class: 'field' }, h('label', { text: i18n.t('thought.node_detail') }), detail)),
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    title.focus();
  };

  const openEdgeDialog = (value, existing) => {
    const a = thoughtFindNode(graph, value.from), b = thoughtFindNode(graph, value.to);
    if (!a || !b) { toast(i18n.t('thought.edge_missing'), 'err'); return; }
    const kind = h('input', { type: 'text', maxlength: 80, value: existing ? existing.type || '' : i18n.t('thought.default_type'),
      list: 'thought-edge-types', 'aria-label': i18n.t('thought.edge_type') });
    const direction = h('select', { 'aria-label': i18n.t('thought.edge_direction') },
      [['out', i18n.t('thought.edge_out')], ['in', i18n.t('thought.edge_in')], ['both', i18n.t('thought.edge_both')]]
        .map(([optionValue, text]) => h('option', { value: optionValue, text, selected: optionValue === 'out' })));
    const note = h('textarea', { rows: 3, maxlength: 2000, 'aria-label': i18n.t('thought.edge_note') });
    note.value = existing ? existing.note || '' : '';
    const arrow = h('span', { class: 'thought-arrow-glyph', 'aria-hidden': 'true' });
    const syncArrow = () => { arrow.textContent = direction.value === 'in' ? '←' : direction.value === 'both' ? '↔' : '→'; };
    direction.addEventListener('change', syncArrow);
    syncArrow();
    const body = h('div', { class: 'thought-edge-dialog' },
      h('div', { class: 'thought-pair' },
        h('section', { class: 'thought-endpoint current' },
          h('span', { class: 'thought-endpoint-role', text: i18n.t('thought.edge_from') }),
          h('strong', { class: 'thought-endpoint-name', text: thoughtNodeTitle(a) }),
          h('span', { class: 'thought-endpoint-meta', text: thoughtKindLabel(a.kind) })),
        h('div', { class: 'thought-pair-arrow' }, arrow),
        h('section', { class: 'thought-endpoint target' },
          h('span', { class: 'thought-endpoint-role', text: i18n.t('thought.edge_to') }),
          h('strong', { class: 'thought-endpoint-name', text: thoughtNodeTitle(b) }),
          h('span', { class: 'thought-endpoint-meta', text: thoughtKindLabel(b.kind) }))),
      h('div', { class: 'thought-fields' },
        h('div', { class: 'field' }, h('label', { text: i18n.t('thought.edge_type') }), kind),
        h('div', { class: 'field' }, h('label', { text: i18n.t('thought.edge_direction') }), direction),
        h('div', { class: 'field thought-note-field' }, h('label', { text: i18n.t('thought.edge_note') }), note)),
      h('datalist', { id: 'thought-edge-types' },
        i18n.t('thought.suggestions').split('|').map(item => h('option', { value: item }))));
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' }, onclick: () => {
      const type = kind.value.trim();
      if (!type) { toast(i18n.t('thought.edge_required'), 'err'); kind.focus(); return; }
      const directed = direction.value !== 'both';
      const from = direction.value === 'in' ? value.to : value.from;
      const to = direction.value === 'in' ? value.from : value.to;
      const duplicate = thoughtFindEdge(graph, from, to, type, directed);
      if (duplicate && duplicate.id !== existing?.id) { toast(i18n.t('thought.edge_duplicate'), 'err'); return; }
      dialog.close();
      thoughtSaveEdge(graph, { from, to, type, directed, note: note.value }, existing);
      ui.selected = null;
      thoughtTouch(); onChange(); draw();
      toast(i18n.t(existing ? 'thought.edge_updated' : 'thought.edge_added'), 'ok');
    } });
    const dialog = modal(i18n.t(existing ? 'thought.edge_edit' : 'thought.edge_create'), body,
      [h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }), save]);
    kind.focus(); kind.select?.();
  };

  const deleteNode = node => {
    const count = (graph.edges || []).filter(edge => edge.from === node.id || edge.to === node.id).length;
    confirmDialog(i18n.t('thought.delete_node'), i18n.t('thought.delete_node_confirm', { name: thoughtNodeTitle(node), count }), () => {
      cancelLink();
      thoughtRemoveNode(graph, node.id);
      if (ui.selected === node.id) ui.selected = null;
      thoughtTouch(); onChange(); draw();
      toast(i18n.t('thought.node_deleted'), 'ok');
    }, { confirmLabel: i18n.t('common.delete_named', { name: thoughtNodeTitle(node) }), danger: true });
  };

  const detail = () => {
    clear(info);
    svg?.querySelectorAll('.thought-node').forEach(item => {
      item.classList.toggle('selected', item.dataset.node === ui.selected);
    });
    svg?.querySelectorAll('.thought-edge').forEach(edge => {
      edge.classList.toggle('highlighted', !!ui.selected && (edge.dataset.from === ui.selected || edge.dataset.to === ui.selected));
    });
    const node = ui.selected ? thoughtFindNode(graph, ui.selected) : null;
    if (!node) {
      info.appendChild(h('span', { class: 'small muted', text: i18n.t('thought.pick_node_hint') }));
      return;
    }
    const text = h('div', { class: 'thought-info-detail', text: node.detail || i18n.t('thought.no_detail') });
    info.appendChild(h('div', { class: 'thought-info-head' },
      h('span', { class: 'thought-kind-badge kind-' + node.kind, text: thoughtKindLabel(node.kind) }),
      h('strong', { class: 'thought-info-title', text: thoughtNodeTitle(node) }),
      h('div', { class: 'inline thought-info-actions' },
        h('button', { class: 'mini', text: i18n.t('thought.node_edit'), onclick: () => openNodeDialog(node, value => {
          node.title = value.title; node.kind = value.kind; node.detail = value.detail;
          thoughtTouch(); onChange(); draw();
        }) }),
        h('button', { class: 'mini', text: i18n.t('thought.from_here_link'), onclick: () => beginLink(node.id) }),
        h('button', { class: 'mini danger', text: i18n.t('thought.delete_node'), onclick: () => deleteNode(node) }))));
    info.appendChild(text);
  };

  const draw = () => {
    clear(canvas);
    svg = null; layer = null; linkPreview = null;
    countEl.textContent = i18n.t('thought.nodes_edges', {
      nodes: (graph.nodes || []).length, edges: (graph.edges || []).length
    });
    const nodes = graph.nodes, edges = graph.edges;
    if (!nodes.length) {
      clear(info);
      canvas.appendChild(h('div', { class: 'thought-empty-stage' },
        h('strong', { text: i18n.t('thought.stage_empty_title') }),
        h('p', { class: 'small muted', text: i18n.t('thought.stage_empty_desc') }),
        h('button', { class: 'primary', text: i18n.t('thought.add_node'), onclick: () => openNodeDialog(null, value => {
          const node = thoughtAddNode(graph, value);
          ui.selected = node.id;
          thoughtTouch(); onChange(); draw();
        }) })));
      return;
    }
    if (!ui.pan) ui.pan = thoughtFitPan(nodes, ui.zoom || 1);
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

    const nodeById = new Map(nodes.map(node => [node.id, node]));
    const pairCounts = new Map(), edgeIndex = new Map(), edgeUpdates = new Map();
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

    const lines = svgNode('g', { class: 'thought-edges' });
    layer.appendChild(lines);
    edges.forEach(edge => {
      const a = nodeById.get(edge.from), b = nodeById.get(edge.to);
      if (!a || !b) return;
      const geometry = edgeGeometry(edge);
      if (!geometry) return;
      const group = svgNode('g', {
        class: 'thought-edge' + (ui.selected && (edge.from === ui.selected || edge.to === ui.selected) ? ' highlighted' : ''),
        'data-edge': edge.id, 'data-from': edge.from, 'data-to': edge.to, role: 'button', tabindex: '0',
        onclick: event => { if (event) event.stopPropagation(); cancelLink(); openEdgeDialog({ from: edge.from, to: edge.to }, edge); },
        oncontextmenu: event => {
          event.preventDefault(); event.stopPropagation(); cancelLink();
          contextMenu([
            { label: i18n.t('thought.edge_edit'), run: () => openEdgeDialog({ from: edge.from, to: edge.to }, edge) },
            { label: i18n.t('thought.unlink'), danger: true, run: () => confirmDialog(i18n.t('thought.unlink'), i18n.t('thought.unlink_confirm'), () => {
              graph.edges = graph.edges.filter(item => item.id !== edge.id);
              thoughtTouch(); onChange(); draw();
            }) }
          ], event);
        },
        onkeydown: event => { if (event.key === 'Enter') { event.preventDefault(); cancelLink(); openEdgeDialog({ from: edge.from, to: edge.to }, edge); } }
      });
      const line = svgNode('path', {
        d: geometry.path, fill: 'none', class: 'thought-edge-line',
        ...(edge.directed === false ? {} : { 'marker-end': 'url(#' + markerId + ')' })
      });
      const hit = svgNode('path', {
        d: geometry.path, fill: 'none', stroke: '#000', 'stroke-opacity': 0, class: 'thought-edge-hit',
        'stroke-width': 16, 'pointer-events': 'stroke'
      });
      const label = svgNode('text', {
        x: geometry.lx, y: geometry.ly, 'text-anchor': 'middle', class: 'thought-edge-label'
      }, edge.type || '');
      const update = () => {
        const next = edgeGeometry(edge);
        if (!next) return;
        line.setAttribute('d', next.path);
        hit.setAttribute('d', next.path);
        label.setAttribute('x', next.lx);
        label.setAttribute('y', next.ly);
      };
      group.appendChild(svgNode('title', {}, thoughtNodeTitle(a) + ' ' + (edge.directed === false ? '↔' : '→') + ' '
        + thoughtNodeTitle(b) + ' · ' + (edge.type || '')));
      group.appendChild(hit); group.appendChild(line); group.appendChild(label);
      [edge.from, edge.to].forEach(key => {
        if (!edgeUpdates.has(key)) edgeUpdates.set(key, []);
        edgeUpdates.get(key).push(update);
      });
      lines.appendChild(group);
    });

    const drawNode = node => {
      const isSelected = ui.selected === node.id;
      const group = svgNode('g', {
        class: 'thought-node kind-' + node.kind + (isSelected ? ' selected' : ''),
        'data-node': node.id, transform: 'translate(' + (node.x || 0) + ' ' + (node.y || 0) + ')',
        role: 'button', tabindex: '0', 'aria-label': thoughtNodeTitle(node) + ' · ' + thoughtKindLabel(node.kind),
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
          openNodeDialog(node, value => { node.title = value.title; node.kind = value.kind; node.detail = value.detail; thoughtTouch(); onChange(); draw(); });
        },
        oncontextmenu: event => {
          event.preventDefault(); event.stopPropagation(); cancelLink();
          contextMenu([
            { label: i18n.t('thought.node_edit'), run: () => openNodeDialog(node, value => {
              node.title = value.title; node.kind = value.kind; node.detail = value.detail; thoughtTouch(); onChange(); draw();
            }) },
            { label: i18n.t('thought.from_here_link'), run: () => beginLink(node.id) },
            { label: i18n.t('thought.delete_node'), danger: true, run: () => deleteNode(node) }
          ], event);
        },
        onkeydown: event => {
          if (event.key === 'Enter') { event.preventDefault(); ui.selected = node.id; detail(); }
          if (event.key === ' ') {
            event.preventDefault();
            openNodeDialog(node, value => { node.title = value.title; node.kind = value.kind; node.detail = value.detail; thoughtTouch(); onChange(); draw(); });
          }
        }
      });
      group.appendChild(svgNode('rect', {
        class: 'thought-node-shape', x: -THOUGHT_CARD_W / 2, y: -THOUGHT_CARD_H / 2,
        width: THOUGHT_CARD_W, height: THOUGHT_CARD_H, rx: 14, ry: 14
      }));
      group.appendChild(svgNode('text', { x: 0, y: -36, 'text-anchor': 'middle', class: 'thought-node-kind' },
        thoughtKindLabel(node.kind)));
      const titleLines = thoughtWrap(thoughtNodeTitle(node), 12, 2);
      titleLines.forEach((line, index) => group.appendChild(svgNode('text', {
        x: 0, y: titleLines.length > 1 ? (index === 0 ? -17 : 0) : -6,
        'text-anchor': 'middle', class: 'thought-node-name'
      }, line)));
      const excerpt = String(node.detail || '').replace(/\s+/g, ' ').trim();
      const detailLines = thoughtWrap(excerpt || i18n.t('thought.no_detail'), 17, 2);
      detailLines.forEach((line, index) => group.appendChild(svgNode('text', {
        x: 0, y: index === 0 ? 24 : 39, 'text-anchor': 'middle', class: 'thought-node-detail'
      }, line)));
      group.appendChild(svgNode('title', {}, thoughtNodeTitle(node) + ' · ' + thoughtKindLabel(node.kind)
        + (node.detail ? '\n' + node.detail : '')));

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
        if (event.button !== 0) return;
        event.stopPropagation(); dragged = false;
        start = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
          point: virtualPoint(event), x: node.x || 0, y: node.y || 0 };
        group.setPointerCapture(event.pointerId);
      });
      group.addEventListener('pointermove', move);
      group.addEventListener('pointerup', event => {
        if (!start || event.pointerId !== start.pointerId) return;
        move(event); start = null;
        if (dragged) { thoughtTouch(); onChange(); }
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

    linkPreview = svgNode('path', {
      class: 'thought-link-preview', fill: 'none', 'stroke-width': 2,
      'stroke-dasharray': '7 5', 'marker-end': 'url(#' + markerId + ')', opacity: 0
    });
    layer.appendChild(linkPreview);

    let panStart = null;
    svg.addEventListener('pointerdown', event => {
      if (event.target?.closest?.('.thought-node') || event.target?.closest?.('.thought-edge')) return;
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
      if (wasPan && !wasPan.moved) { ui.selected = null; detail(); }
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
    wrap.classList.remove('thought-linking');
    openEdgeDialog({ from, to: node.id }, null);
    draw();
    return true;
  };

  const head = h('div', { class: 'thought-graph-head' },
    h('div', { class: 'thought-graph-title' },
      h('strong', { text: graph.name || i18n.t('thought.untitled_graph') }),
      countEl),
    h('div', { class: 'inline thought-tools' },
      h('button', { class: 'mini', text: i18n.t('thought.add_node'), onclick: () => openNodeDialog(null, value => {
        const node = thoughtAddNode(graph, value);
        ui.selected = node.id;
        thoughtTouch(); onChange(); draw();
      }) }),
      h('button', {
        class: 'mini thought-link-btn' + (ui.linking ? ' active' : ''), text: i18n.t('thought.link'),
        title: i18n.t('thought.link_hint'), 'aria-pressed': String(!!ui.linking),
        onclick: () => { if (ui.linking) { cancelLink(); draw(); } else beginLink(null); }
      }),
      h('div', { class: 'inline thought-zoom' },
        h('button', { class: 'mini', text: '−', title: i18n.t('thought.zoom_out'), 'aria-label': i18n.t('thought.zoom_out'), onclick: () => {
          zoomTo((ui.zoom || 1) - 0.2);
        } }),
        h('button', { class: 'mini', text: '+', title: i18n.t('thought.zoom_in'), 'aria-label': i18n.t('thought.zoom_in'), onclick: () => {
          zoomTo((ui.zoom || 1) + 0.2);
        } }),
        h('button', { class: 'mini', text: i18n.t('thought.reset_view'), onclick: () => {
          ui.zoom = 1; ui.pan = null; draw();
        } }))));

  wrap.append(head, canvas, info, h('div', { class: 'small muted thought-hint', text: i18n.t('thought.hint') }));
  draw();
  return wrap;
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
        meta: i18n.t('thought.nodes_edges', { nodes: (graph.nodes || []).length, edges: (graph.edges || []).length }),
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
