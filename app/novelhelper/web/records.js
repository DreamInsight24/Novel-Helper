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

/* NovelHelper —— 元素树 / 记录编辑 / 导入导出 / 搬运 */
'use strict';

// ═══════════════════════════════════════════
// 元素树工具
// ═══════════════════════════════════════════
function getNode(nodes, path) {
  let current = nodes, item = null;
  for (const idx of path) {
    if (!Array.isArray(current) || idx >= current.length) return null;
    item = current[idx];
    current = item.children || [];
  }
  return item;
}

function walkElements(nodes, fn) {
  (nodes || []).forEach(item => {
    fn(item);
    if (item.children) walkElements(item.children, fn);
  });
}

function renderElementsMd(nodes, indent) {
  indent = indent || 0;
  const pad = '  '.repeat(indent);
  const lines = [];
  (nodes || []).forEach(item => {
    if (item.on === false) return;
    const key = item.key || '';
    if (item.children) {
      const sub = renderElementsMd(item.children, indent + 1);
      if (sub.length) { lines.push(pad + '- ' + key + '：'); lines.push(...sub); }
    } else {
      const value = String(item.value || '').trim();
      if (!value) return;
      if (value.includes('\n')) {
        lines.push(pad + '- ' + key + '：');
        value.split('\n').forEach(sub => lines.push(pad + '  ' + sub.trim()));
      } else {
        lines.push(pad + '- ' + key + '：' + value);
      }
    }
  });
  return lines;
}

/** 元素树 → 嵌套对象：{"外貌": {"整体": {"身高": "170cm"}}}（只算开启且有内容的）。 */
function elementToNested(nodes) {
  const out = {};
  (nodes || []).forEach(item => {
    if (item.on === false) return;
    const key = item.key || '';
    if (item.children) {
      const sub = elementToNested(item.children);
      if (Object.keys(sub).length) out[key] = sub;
    } else {
      const value = String(item.value || '').trim();
      if (value) out[key] = value;
    }
  });
  return out;
}

/** 估算一个值要占几行（避免渲染出来是个带滚动条的小框）。 */
function valueRows(value) {
  const lines = String(value || '').split('\n');
  const est = lines.reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 20)), 0);
  return Math.min(10, Math.max(1, est));
}

function countFilled(nodes) {
  let n = 0;
  walkElements(nodes, item => {
    if (item.on === false) return;
    if (!item.children && String(item.value || '').trim()) n += 1;
  });
  return n;
}

function countAll(nodes) {
  let n = 0;
  walkElements(nodes, () => { n += 1; });
  return n;
}

function applyPreset(nodes, preset) {
  let added = 0;
  (preset || []).forEach(want => {
    const key = (want.key || '').trim();
    if (!key) return;
    const existing = (nodes || []).find(n => (n.key || '').trim() === key);
    if (!existing) {
      const copy = JSON.parse(JSON.stringify(want));
      delete copy.on;
      nodes.push(copy);
      added += 1;
    } else if (want.children) {
      delete existing.value;
      existing.children = existing.children || [];
      added += applyPreset(existing.children, want.children);
    }
  });
  return added;
}

// ═══════════════════════════════════════════
// 元素树编辑器
// ═══════════════════════════════════════════
// 展开状态只存在内存里（WeakSet，跟节点对象绑定），不会写进 JSON。
// 默认是收起的：先看到结构，需要哪一个再展开。
const expandedNodes = new WeakSet();

function elementTree(nodes, coll, opts) {
  opts = opts || {};
  if (!Array.isArray(nodes)) nodes = [];
  const box = h('div', { class: 'tree' });

  const addNode = (path, prefix) => {
    const message=i18n.t(prefix ? 'elements.new_group_prompt' : 'elements.new_prompt', {group:prefix});
    askDialog(message,message,'',input=>{
    const isGroup = /[\/／]\s*$/.test(input);
    const key = input.replace(/[\/／]\s*$/, '').trim();
    if (!key) return;
    const item = isGroup ? { key, children: [] } : { key, value: '' };
    if (path.length) {
      const target = getNode(nodes, path);
      if (!target) return;
      delete target.value;
      target.children = target.children || [];
      expandedNodes.add(target);
      target.children.push(item);
    } else {
      nodes.push(item);
    }
    if (isGroup) expandedNodes.add(item);
    touch(coll);
    draw();
    if (opts.onChange) opts.onChange();
    });
  };

  const drawNodes = (list, path, depth) => {
    list.forEach((item, idx) => {
      const p = path.concat([idx]);
      const off = item.on === false;
      const isGroup = !!item.children;
      const open = isGroup && expandedNodes.has(item);
      const row = h('div', {
        class: 'tree-row' + (off ? ' off' : '') + (isGroup ? ' group' : ''),
        style: { marginLeft: (depth * 20) + 'px' }
      });
      if (isGroup) {
        row.appendChild(h('button', {
          class: 'ghost mini caret', text: open ? '▾' : '▸', title: i18n.t('elements.toggle_group'),
          onclick: () => {
            if (expandedNodes.has(item)) expandedNodes.delete(item);
            else expandedNodes.add(item);
            draw();
          }
        }));
      } else {
        row.appendChild(h('span', { class: 'caret-space' }));
      }
      row.appendChild(h('input', {
        type: 'checkbox', class: 'tree-toggle', checked: !off,
        title: i18n.t('elements.need_hint'),
        onchange: e => {
          if (e.target.checked) delete item.on; else item.on = false;
          touch(coll);
          draw();
          if (opts.onChange) opts.onChange();
        }
      }));
      row.appendChild(h('input', {
        type: 'text', class: 'key', value: item.key || '',
        oninput: e => { item.key = e.target.value; touch(coll); }
      }));
      if (isGroup && !open) {
        row.appendChild(h('span', { class: 'tag', text: subtreeStat(item) }));
      }
      if (!isGroup && !opts.hideValues) {
        // 值编辑器放在同一行：比另起一行省掉一半高度
        const area = h('textarea', {
          class: 'tree-value', rows: valueRows(item.value),
          placeholder: i18n.t('elements.value_placeholder'),
          oninput: e => { item.value = e.target.value; touch(coll); autoGrow(e.target); }
        });
        area.value = item.value || '';
        row.appendChild(area);
      }
      row.appendChild(h('span', { style: { flex: '1' } }));
      row.appendChild(h('button', {
        class: 'ghost mini', title: i18n.t('elements.add_child'), text: '＋',
        onclick: () => addNode(p, item.key)
      }));
      row.appendChild(h('button', {
        class: 'ghost mini', title: i18n.t('common.move_up'), text: '↑',
        onclick: () => swap(nodes, p, -1)
      }));
      row.appendChild(h('button', {
        class: 'ghost mini', title: i18n.t('common.move_down'), text: '↓',
        onclick: () => swap(nodes, p, 1)
      }));
      row.appendChild(h('button', {
        class: 'ghost mini', title: i18n.t('elements.delete_title'), text: '✕',
        onclick: () => {
          confirmDialog(i18n.t('common.delete'),i18n.t('elements.delete_confirm',{key:item.key || ''}),()=>{
          const container = containerOf(nodes, p);
          if (container) container.splice(p[p.length - 1], 1);
          touch(coll);
          draw();
          if (opts.onChange) opts.onChange();
          },{confirmLabel:i18n.t('common.delete_named',{name:item.key || ''}),danger:true});
        }
      }));
      box.appendChild(row);

      if (isGroup) {
        if (!open) {
          // 收起：什么都不渲染，只留上面那一行的摘要
        } else if (!item.children.length) {
          box.appendChild(h('div', {
            class: 'muted small', style: { marginLeft: ((depth + 1) * 20) + 'px' }
          }, i18n.t('elements.empty_group')));
        }
        if (open) drawNodes(item.children, p, depth + 1);
      }
    });
  };

  const draw = () => {
    clear(box);
    const mode = state.ui.elemMode || 'doc';
    box.appendChild(h('div', { class: 'tree-toolbar' },
      h('span', { class: 'seg' },
        h('button', {
          class: 'mini' + (mode === 'doc' ? ' seg-on' : ''), text: i18n.t('elements.doc_mode'),
          title: i18n.t('elements.doc_mode_title'),
          onclick: () => { state.ui.elemMode = 'doc'; draw(); }
        }),
        h('button', {
          class: 'mini' + (mode === 'tree' ? ' seg-on' : ''), text: i18n.t('elements.tree_mode'),
          title: i18n.t('elements.tree_mode_title'),
          onclick: () => { state.ui.elemMode = 'tree'; draw(); }
        })),
      h('button', { class: 'mini', text: i18n.t('elements.add_top'), onclick: () => addNode([], '') }),
      mode === 'tree' ? h('button', { class: 'mini', text: i18n.t('elements.expand_all'), onclick: () => { setAll(nodes, true); draw(); } }) : null,
      mode === 'tree' ? h('button', { class: 'mini', text: i18n.t('elements.collapse_all'), onclick: () => { setAll(nodes, false); draw(); } }) : null,
      opts.compact ? null : h('span', { class: 'small muted', style: { marginLeft: '4px' } },
        mode === 'tree' ? i18n.t('elements.tree_hint') : i18n.t('elements.doc_hint'))));
    if (!nodes.length) box.appendChild(h('div', { class: 'muted small', text: i18n.t('elements.empty') }));
    if (mode === 'doc') drawDoc(nodes, [], 0); else drawNodes(nodes, [], 0);
  };

  // 总览（文档）模式：不画树，按「预览输出」的样子一次铺开，只改要改的地方。
  const drawDoc = (list, path, depth) => {
    list.forEach((item, idx) => {
      const p = path.concat([idx]);
      const off = item.on === false;
      const isGroup = !!item.children;
      const line = h('div', {
        class: 'doc-line' + (off ? ' off' : '') + (isGroup ? ' doc-group' : ''),
        style: { marginLeft: (depth * 18) + 'px' }
      });
      line.appendChild(h('input', {
        type: 'checkbox', class: 'tree-toggle', checked: !off,
        title: i18n.t('elements.need_hint'),
        onchange: e => {
          if (e.target.checked) delete item.on; else item.on = false;
          touch(coll); draw(); if (opts.onChange) opts.onChange();
        }
      }));
      line.appendChild(h('span', { class: 'doc-mark', text: isGroup ? '▾' : '–' }));
      line.appendChild(h('span', { class: 'doc-key', text: (item.key || i18n.t('common.unnamed_paren')) + (isGroup ? '' : '：') }));
      if (isGroup) {
        if (!item.children.length) line.appendChild(h('span', { class: 'small muted', text: i18n.t('elements.empty_group') }));
      } else if (!opts.hideValues) {
        const area = h('textarea', {
          class: 'doc-value', rows: valueRows(item.value), placeholder: i18n.t('common.empty_paren'),
          oninput: e => { item.value = e.target.value; touch(coll); autoGrow(e.target); }
        });
        area.value = item.value || '';
        line.appendChild(area);
      }
      const tools = h('span', { class: 'doc-tools' });
      tools.appendChild(h('button', {
        class: 'ghost mini', title: i18n.t('elements.add_child'), text: '＋',
        onclick: () => addNode(p, item.key)
      }));
      tools.appendChild(h('button', {
        class: 'ghost mini', title: i18n.t('elements.delete_title'), text: '✕',
        onclick: () => {
          confirmDialog(i18n.t('common.delete'),i18n.t('elements.delete_confirm',{key:item.key || ''}),()=>{
          const container = containerOf(nodes, p);
          if (container) container.splice(p[p.length - 1], 1);
          touch(coll); draw(); if (opts.onChange) opts.onChange();
          },{confirmLabel:i18n.t('common.delete_named',{name:item.key || ''}),danger:true});
        }
      }));
      line.appendChild(tools);
      box.appendChild(line);
      if (isGroup) drawDoc(item.children, p, depth + 1);
    });
  };

  const swap = (all, p, delta) => {
    const container = containerOf(all, p);
    const i = p[p.length - 1];
    const t = i + delta;
    if (!container || t < 0 || t >= container.length) return;
    const tmp = container[i];
    container[i] = container[t];
    container[t] = tmp;
    touch(coll);
    draw();
    if (opts.onChange) opts.onChange();
  };

  draw();
  return box;
}

function containerOf(nodes, path) {
  return path.length === 1 ? nodes : ((getNode(nodes, path.slice(0, -1)) || {}).children || null);
}

function setAll(nodes, open) {
  (nodes || []).forEach(item => {
    if (!item.children) return;
    if (open) expandedNodes.add(item);
    else expandedNodes.delete(item);
    setAll(item.children, open);
  });
}

function subtreeStat(item) {
  let total = 0, filled = 0;
  const walk = list => (list || []).forEach(node => {
    if (node.on === false) return;
    if (node.children) walk(node.children);
    else {
      total += 1;
      if (String(node.value || '').trim()) filled += 1;
    }
  });
  walk(item.children || []);
  return i18n.t(filled ? 'elements.stat_line' : 'elements.stat_empty', {total, filled});
}

// ═══════════════════════════════════════════
// 记录列表 + 编辑器
// ═══════════════════════════════════════════
function recordCategoryNames(bucket) {
  return [...new Set([...(bucket.categories || []), ...(bucket.items || []).map(rec => rec.category)]
    .filter(value => typeof value === 'string' && value.trim()))];
}

/** Rename/delete a category without changing record IDs or any content. */
function renameRecordCategory(bucket, from, to) {
  to = to.trim();
  if (to !== from && to && recordCategoryNames(bucket).includes(to)) return false;
  bucket.categories = recordCategoryNames(bucket).map(name => name === from ? to : name).filter(Boolean);
  (bucket.items || []).forEach(rec => { if (rec.category === from) rec.category = to; });
  return true;
}

function recordTags(rec) {
  const values = Array.isArray(rec?.tags) ? rec.tags : [];
  return [...new Set(values.map(value => String(value || '').trim()).filter(Boolean))];
}

/** Rename or remove a tag across this collection, merging duplicates. */
function renameRecordTag(bucket, from, to) {
  (bucket.items || []).forEach(rec => {
    rec.tags = [...new Set(recordTags(rec).map(tag => tag === from ? to.trim() : tag).filter(Boolean))];
  });
}

function manageRecordTags(coll, onChange) {
  const bucket=state.db[coll], body=h('div');
  const draw=() => {
    clear(body);
    const tags=[...new Set(bucket.items.flatMap(recordTags))].sort((a,b)=>a.localeCompare(b));
    if(!tags.length) body.appendChild(h('p',{class:'muted',text:i18n.t('common.empty_paren')}));
    tags.forEach(tag => {
      const input=h('input',{type:'text',value:tag,'aria-label':i18n.t('records.tags_label')});
      body.appendChild(h('div',{class:'inline category-manage-row'},input,
        h('button',{text:i18n.t('common.save'),onclick:()=>{
          if(!input.value.trim())return;
          renameRecordTag(bucket,tag,input.value); touch(coll);onChange();draw();
        }}),h('button',{class:'danger',text:i18n.t('common.delete'),onclick:()=>confirmDialog(
          i18n.t('common.delete'),i18n.t('records.tag_delete_confirm',{name:tag}),()=>{
            renameRecordTag(bucket,tag,'');touch(coll);onChange();manageRecordTags(coll,onChange);
          },{confirmLabel:i18n.t('common.delete_named',{name:tag}),danger:true})})));
    });
    i18n.apply(body);
  };
  draw();modal(i18n.t('records.manage_tags'),body,[h('button',{text:i18n.t('common.close')})]);
}

function recordTagEditor(rec, coll, onChange) {
  const box=h('div',{class:'field record-tag-editor'}), chips=h('div',{class:'inline'});
  const input=h('input',{type:'text',placeholder:i18n.t('records.tags_placeholder'),'aria-label':i18n.t('records.tags_label')});
  const draw=()=>{
    clear(chips);
    recordTags(rec).forEach(tag=>chips.appendChild(h('span',{class:'tag'},tag,
      h('button',{class:'ghost mini',text:'×','aria-label':i18n.t('records.remove_tag',{name:tag}),onclick:()=>{
        rec.tags=recordTags(rec).filter(value=>value!==tag);touch(coll);onChange();draw();
      }}))));
    i18n.apply(chips);
  };
  const add=()=>{
    rec.tags=[...new Set([...recordTags(rec),...input.value.split(/[,，、]/).map(value=>value.trim()).filter(Boolean)])];
    input.value='';touch(coll);onChange();draw();input.focus();
  };
  input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();add();}});
  box.append(h('label',{text:i18n.t('records.tags_label')}),chips,h('div',{class:'inline'},input,
    h('button',{text:i18n.t('records.add_tag'),onclick:add})));
  draw();return box;
}

function matchesRecordFilter(rec, query, category, tag) {
  return (category == null || (rec.category || '') === category)
    && (!tag || recordTags(rec).includes(tag))
    && (!query || JSON.stringify(rec).toLowerCase().includes(query.toLowerCase()));
}

function manageRecordCategories(coll, onChange) {
  const bucket = state.db[coll];
  const body = h('div');
  const draw = () => {
    clear(body);
    body.appendChild(h('p', { class: 'small muted', text: i18n.t('records.category_help') }));
    recordCategoryNames(bucket).forEach(name => {
      const input = h('input', { type: 'text', value: name, 'aria-label': i18n.t('common.category') });
      body.appendChild(h('div', { class: 'inline category-manage-row' }, input,
        h('button', { text: i18n.t('common.save'), onclick: () => {
          const value = input.value.trim();
          if (!value) { toast(i18n.t('records.category_name_required'), 'err'); return; }
          if (!renameRecordCategory(bucket, name, value)) { toast(i18n.t('records.category_exists'), 'err'); return; }
          touch(coll); onChange(); draw();
        }}),
        h('button', { class: 'danger', text: i18n.t('common.delete'), onclick: () => {
          confirmDialog(i18n.t('common.delete'), i18n.t('records.category_delete_confirm', { name }), () => {
            renameRecordCategory(bucket, name, ''); touch(coll); onChange();
            manageRecordCategories(coll, onChange);
          }, { confirmLabel: i18n.t('common.delete_named', { name }), danger: true });
        }})));
    });
    const input = h('input', { type: 'text', placeholder: i18n.t('records.new_category_prompt'),
      'aria-label': i18n.t('records.new_category_prompt') });
    const add = () => {
      const name = input.value.trim();
      if (!name) { toast(i18n.t('records.category_name_required'), 'err'); return; }
      if (recordCategoryNames(bucket).includes(name)) { toast(i18n.t('records.category_exists'), 'err'); return; }
      bucket.categories = recordCategoryNames(bucket).concat(name);
      touch(coll); onChange(); draw();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    body.appendChild(h('div', { class: 'inline category-manage-row' }, input,
      h('button', { text: i18n.t('records.add_category'), onclick: add })));
  };
  draw();
  modal(i18n.t('records.manage_categories'), body, [h('button', { text: i18n.t('common.close') })]);
}

function newRecord(def) {
  const stamp = nowStr();
  const rec = { id: newId(def.idPrefix), name: i18n.t('defaults.record.unnamed'), created: stamp, updated: stamp };
  if (def.tagLabel) rec.tag = '';
  if (def.notesLabel) rec.notes = '';
  if (def.hasCategory) rec.category = def.defaultCategoryKey
    ? (recordCategoryNames(state.db[def.coll] || {}).find(name => name === i18n.t(def.defaultCategoryKey)) || recordCategoryNames(state.db[def.coll] || {})[0] || i18n.t(def.defaultCategoryKey)) : '';
  if (def.hasInventory) { rec.inventory = []; rec.equipment = []; }
  if (def.hasMembers) rec.members = [];
  rec.content = '';
  rec.summary = '';
  rec.tags = [];
  rec.images = [];
  return rec;
}

/** 人物基础信息：新建人物窗口、角色卡预设与 Markdown 正文共用这一份结构。 */
const CHARACTER_PROFILE_FIELDS = ['name', 'gender', 'role', 'personality', 'age', 'birthday'];

/** 把一张角色卡（或空对象）读成基础信息结构；缺的字段一律给空串。 */
function characterProfile(card) {
  const source = card || {};
  const profile = {};
  CHARACTER_PROFILE_FIELDS.forEach(key => { profile[key] = String(source[key] || ''); });
  profile.summary = String(source.summary || '');
  profile.avatar = String(source.image || '');
  profile.scene = String(source.scene || '');
  return profile;
}

/** 基础信息 → Markdown 正文。字段树已经废弃，这里生成的就是唯一一份设定内容。 */
function characterMarkdown(profile) {
  const rows = [
    [i18n.t('records.profile_gender'), profile.gender],
    [i18n.t('records.profile_role'), profile.role],
    [i18n.t('records.profile_age'), profile.age],
    [i18n.t('records.profile_birthday'), profile.birthday]
  ].filter(([, value]) => String(value || '').trim());
  const blocks = [];
  if (rows.length) {
    blocks.push('## ' + i18n.t('records.profile_basic') + '\n'
      + rows.map(([label, value]) => '- ' + label + '：' + String(value).trim()).join('\n'));
  }
  const personality = String(profile.personality || '').trim();
  if (personality) blocks.push('## ' + i18n.t('records.profile_personality') + '\n' + personality);
  const summary = String(profile.summary || '').trim();
  if (summary) blocks.push('## ' + i18n.t('records.profile_summary') + '\n' + summary);
  return blocks.join('\n\n');
}

/** 基础信息 → 一条人物档案记录；头像和设定图都进入带名称的设定图图库。 */
function recordFromProfile(profile, def, category) {
  const rec = newRecord(def);
  rec.name = String(profile.name || '').trim() || i18n.t('records.profile_unnamed');
  rec.content = characterMarkdown(profile);
  const images = [];
  if (profile.avatar) images.push({ name: i18n.t('records.profile_avatar'), file: profile.avatar });
  if (profile.scene) images.push({ name: i18n.t('records.profile_scene'), file: profile.scene });
  rec.images = images;
  if (category != null) rec.category = category;
  return rec;
}

/**
 * 设定图列表：每张为 `{name, file}`。旧人物的单张 avatar / scene 会迁入
 * 图库；上一版只存文件名的数组也转成对象，之后统一由图库管理。
 */
function recordImageList(rec) {
  const list = [], seen = new Set();
  (Array.isArray(rec.images) ? rec.images : []).forEach(item => {
    const entry = typeof item === 'string'
      ? { name: '', file: item }
      : (item && typeof item === 'object' && typeof item.file === 'string'
        ? { name: String(item.name || '').slice(0, 80), file: item.file } : null);
    if (!entry || !entry.file || seen.has(entry.file)) return;
    seen.add(entry.file);
    list.push(entry);
  });
  const legacy = (file, name) => {
    if (typeof file !== 'string' || !file) return;
    const existing = list.find(item => item.file === file);
    if (existing) { if (!existing.name) existing.name = name; return; }
    list.unshift({ name, file });
  };
  legacy(rec.scene, i18n.t('records.profile_scene'));
  legacy(rec.avatar, i18n.t('records.profile_avatar'));
  if (rec.scene) delete rec.scene;
  if (rec.avatar) delete rec.avatar;
  rec.images = list;
  return list;
}

/** 旧调用点：把角色卡直接落成人物档案（等价于用卡片当预设、立刻确认）。 */
function recordFromCard(card, def) {
  return recordFromProfile(characterProfile(card), def);
}

/** Temporary undo is scoped to the current novel and settings page, never serialized. */
function recordEditSession() {
  const view=state.view, novel=state.activeNovelId || '';
  let session=state.ui.recordEditSession;
  if(!session || session.view!==view || session.novel!==novel)
    session=state.ui.recordEditSession={view,novel,trash:[],openGroups:new WeakMap()};
  return session;
}
function removedRecordGroups(coll, rec) {
  return recordEditSession().trash.filter(entry=>entry.coll===coll && entry.recordId===rec.id);
}
function removeRecordGroup(coll, rec, node, open=false) {
  const index=rec.elements.indexOf(node);if(index<0)return false;
  recordEditSession().trash.push({coll,recordId:rec.id,index,node:JSON.parse(JSON.stringify(node)),open});
  rec.elements.splice(index,1);touch(coll);return true;
}
function restoreRecordGroup(coll, rec) {
  const session=recordEditSession();
  let index=session.trash.length-1;
  while(index>=0 && (session.trash[index].coll!==coll || session.trash[index].recordId!==rec.id))index--;
  if(index<0)return false;
  const entry=session.trash[index];
  if(rec.elements.some(node=>String(node.key || '').trim()===String(entry.node.key || '').trim()))return false;
  rec.elements.splice(Math.min(entry.index,rec.elements.length),0,entry.node);
  session.openGroups.set(entry.node,entry.open);session.trash.splice(index,1);touch(coll);return true;
}
function moveRecordGroup(rec, node, target, after=false) {
  if(node===target)return false;
  const from=rec.elements.indexOf(node),to=rec.elements.indexOf(target);
  if(from<0 || to<0)return false;
  rec.elements.splice(from,1);
  rec.elements.splice(rec.elements.indexOf(target)+(after?1:0),0,node);return true;
}
function recordGroupsEditor(coll, rec, onListChange, onEditorChange) {
  const session=recordEditSession(),box=h('div',{class:'record-groups-editor'});
  const changed=()=>{onListChange();onEditorChange();};
  const removed=removedRecordGroups(coll,rec);
  if(removed.length){
    const restore=all=>{
      do{
        if(!restoreRecordGroup(coll,rec)){toast(i18n.t('records.restore_group_conflict'),'err');break;}
      }while(all && removedRecordGroups(coll,rec).length);
      changed();
    };
    box.appendChild(h('div',{class:'record-group-recovery',role:'status'},
      h('span',{text:i18n.t('records.removed_groups',{count:removed.length})}),
      h('div',{class:'inline'},h('button',{class:'mini',text:i18n.t('records.restore_group'),onclick:()=>restore(false)}),
        h('button',{class:'mini',text:i18n.t('records.restore_groups'),onclick:()=>restore(true)}))));
  }
  let dragging=null;
  const clearMarks=()=>box.querySelectorAll('.group-drop-before,.group-drop-after,.group-dragging').forEach(el=>el.classList.remove('group-drop-before','group-drop-after','group-dragging'));
  const renderFields=(nodes,parent='')=>h('div',{class:'record-fields'},nodes.filter(node=>node.on!==false).map(node=>{
    const label=parent?parent+' · '+node.key:node.key;
    if(node.children)return renderFields(node.children,label);
    return h('div',{class:'field'},h('label',{text:label}),h('textarea',{rows:Math.min(5,valueRows(node.value)),value:node.value || '',
      'aria-label':label,oninput:event=>{node.value=event.target.value;touch(coll);autoGrow(event.target);}}));
  }));
  rec.elements.filter(node=>node.on!==false).forEach(node=>{
    const defaultOpen=!node.children || state.ui.recordNewRecord===coll+':'+rec.id || countFilled(node.children)>0 || state.ui.recordNewGroup===coll+':'+rec.id+':'+node.key;
    const group=h('details',{class:'record-field-group record-element-group',
      open:session.openGroups.has(node)?session.openGroups.get(node):defaultOpen,
      'data-group-key':node.key,ontoggle:event=>session.openGroups.set(node,event.currentTarget.open),
      ondragover:event=>{
        if(!dragging || dragging===node)return;
        event.preventDefault();clearMarks();
        const header=group.querySelector('summary').getBoundingClientRect();
        group.classList.add(event.clientY>header.top+header.height/2?'group-drop-after':'group-drop-before');
      },
      ondrop:event=>{
        if(!dragging)return;
        event.preventDefault();event.stopPropagation();
        const header=group.querySelector('summary').getBoundingClientRect();
        if(moveRecordGroup(rec,dragging,node,event.clientY>header.top+header.height/2)){touch(coll);dragging=null;changed();}
        clearMarks();
      }});
    const drag=h('button',{type:'button',class:'record-group-drag',draggable:'true',text:'⠿',
      title:i18n.t('records.reorder_group_hint'),'aria-label':i18n.t('records.reorder_group',{name:node.key}),
      onclick:event=>{event.preventDefault();event.stopPropagation();},
      ondragstart:event=>{
        dragging=node;event.stopPropagation();group.classList.add('group-dragging');
        event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('application/x-novelhelper-setting-group',node.key);
      },ondragend:()=>{dragging=null;clearMarks();},
      onkeydown:event=>{
        if(!event.altKey || !['ArrowUp','ArrowDown'].includes(event.key))return;
        event.preventDefault();event.stopPropagation();
        const visible=rec.elements.filter(item=>item.on!==false),index=visible.indexOf(node),target=visible[index+(event.key==='ArrowUp'?-1:1)];
        if(target && moveRecordGroup(rec,node,target,event.key==='ArrowDown')){
          touch(coll);changed();
          const editor=document.querySelector('.record-groups-editor');
          Array.from(editor?.querySelectorAll('.record-element-group') || []).find(el=>el.dataset.groupKey===node.key)?.querySelector('.record-group-drag')?.focus({preventScroll:true});
        }
      }});
    group.appendChild(h('summary',{class:'record-group-header'},drag,h('span',{class:'record-group-title',text:node.key}),
      h('button',{type:'button',class:'ghost mini danger record-group-delete',text:i18n.t('common.delete'),
        'aria-label':i18n.t('records.delete_group',{name:node.key}),onclick:event=>{
          event.preventDefault();event.stopPropagation();
          if(removeRecordGroup(coll,rec,node,group.open))changed();
        }})));
    if(node.children)group.appendChild(renderFields(node.children));
    else group.appendChild(h('div',{class:'field'},h('textarea',{rows:Math.min(5,valueRows(node.value)),value:node.value || '',
      'aria-label':node.key,oninput:event=>{node.value=event.target.value;touch(coll);autoGrow(event.target);}})));
    box.appendChild(group);
  });
  i18n.apply(box);return box;
}
function recordStripButton(rec, selected, choose, opts={}) {
  return h('button',{type:'button',class:'record-strip-option'+(selected?' active':''),'aria-pressed':String(selected),'data-record-id':rec.id,
    'aria-label':recordName(rec),title:opts.title || null,draggable:opts.draggable?'true':null,
    oncontextmenu:opts.oncontextmenu,ondragstart:opts.ondragstart,ondragover:opts.ondragover,
    ondragleave:opts.ondragleave,ondrop:opts.ondrop,ondragend:opts.ondragend,
    onclick:()=>choose(rec),onkeydown:event=>{
      if(event.altKey && ['ArrowLeft','ArrowRight'].includes(event.key) && opts.onreorder){
        event.preventDefault();event.stopPropagation();
        opts.onreorder(event.key==='ArrowLeft'?-1:1);return;
      }
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();
      const workspace=event.currentTarget.closest('.record-workspace');
      const buttons=Array.from(event.currentTarget.closest('.record-strip').querySelectorAll('.record-strip-option'));
      const index=buttons.indexOf(event.currentTarget),next=event.key==='Home'?0:event.key==='End'?buttons.length-1:index+(event.key==='ArrowLeft'?-1:1);
      if(buttons[next]){
        const id=buttons[next].dataset.recordId;buttons[next].click();
        const target=Array.from(workspace?.querySelectorAll('.record-strip-option') || []).find(el=>el.dataset.recordId===id);
        target?.focus({preventScroll:true});target?.scrollIntoView({block:'nearest',inline:'nearest'});
      }
    }},h('span',{class:'name',text:recordBaseName(rec)}));
}
function revealRecordStripSelection(strip, id) {
  const button=Array.from(strip.querySelectorAll('.record-strip-option, .record-tab')).find(el=>el.dataset.recordId===id);
  if(!button)return;
  const viewport=strip.getBoundingClientRect(),bounds=button.getBoundingClientRect();
  if(bounds.left<viewport.left)strip.scrollLeft+=bounds.left-viewport.left;
  else if(bounds.right>viewport.right)strip.scrollLeft+=bounds.right-viewport.right;
}
function recordStrip(props={}) {
  const strip=h('div',{class:'record-strip','aria-label':i18n.t('records.entry_strip'),...props});
  strip.addEventListener('wheel',event=>{
    if(event.ctrlKey || Math.abs(event.deltaX)>=Math.abs(event.deltaY) || strip.scrollWidth<=strip.clientWidth)return;
    const previous=strip.scrollLeft;strip.scrollLeft+=event.deltaY;
    if(strip.scrollLeft!==previous)event.preventDefault();
  },{passive:false});
  return strip;
}

// 一次性的窗口尺寸监听：横栏箭头显隐跟着可见宽度走，避免每次渲染重复绑定。
if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
  window.addEventListener('resize', () => { if (typeof state !== 'undefined') state.ui?.stripChrome?.(); });
}

/** 删除设定时同时关闭它的选项卡；若正是当前页签，就选中相邻页签。 */
function closeRecordTab(coll, id) {
  const ui = state.ui && state.ui[coll];
  if (!ui || !Array.isArray(ui.openTabs)) return false;
  const index = ui.openTabs.indexOf(id);
  if (index < 0) return false;
  ui.openTabs.splice(index, 1);
  if (ui.sel === id) ui.sel = ui.openTabs[index] || ui.openTabs[index - 1] || null;
  return true;
}

function newCharacterPortrait(card) {
  const source = card.image ? '/api/cards/images/' + encodeURIComponent(card.image) : '/card-default.svg';
  const img = h('img', {src: source, alt: '', loading: 'lazy'});
  img.addEventListener('error', () => { if (!img.src.endsWith('/card-default.svg')) img.src = '/card-default.svg'; });
  return img;
}

/** 人物头像 / 设定图的地址：文件名由服务端生成，保存在当前小说的 media 目录。 */
function recordImageUrl(name) {
  return name ? '/api/media/' + encodeURIComponent(name) : '';
}

/** 设定图图库：上传前在浏览器里等比缩小并转成 JPEG，避免超过服务端的 2MB 限制。 */
const RECORD_GALLERY_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const RECORD_GALLERY_DATA_LIMIT = 2700000;

function settingImageFileDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !RECORD_GALLERY_TYPES.includes(file.type)) {
      reject(new Error(i18n.t('records.gallery_invalid')));
      return;
    }
    let url = '';
    try { url = URL.createObjectURL(file); }
    catch (error) { reject(new Error(i18n.t('records.gallery_invalid'))); return; }
    const failed = error => {
      try { URL.revokeObjectURL(url); } catch (releaseError) { /* 已释放 */ }
      reject(error);
    };
    const image = new Image();
    image.onerror = () => failed(new Error(i18n.t('records.gallery_invalid')));
    image.onload = () => {
      const width = image.naturalWidth || 0, height = image.naturalHeight || 0;
      if (!width || !height) { failed(new Error(i18n.t('records.gallery_invalid'))); return; }
      const encode = maxEdge => {
        const scale = Math.min(1, maxEdge / Math.max(width, height));
        const w = Math.max(1, Math.round(width * scale));
        const h = Math.max(1, Math.round(height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
        if (!ctx) throw new Error(i18n.t('records.gallery_invalid'));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, 0, 0, w, h);
        let quality = 0.9;
        let data = canvas.toDataURL('image/jpeg', quality);
        while (data.length > RECORD_GALLERY_DATA_LIMIT && quality > 0.5) {
          quality -= 0.1;
          data = canvas.toDataURL('image/jpeg', quality);
        }
        return data;
      };
      try {
        let maxEdge = 1800;
        let data = encode(maxEdge);
        while (data.length > RECORD_GALLERY_DATA_LIMIT && maxEdge > 800) {
          maxEdge = Math.round(maxEdge * 0.75);
          data = encode(maxEdge);
        }
        if (!data || data.length > RECORD_GALLERY_DATA_LIMIT) {
          throw new Error(i18n.t('records.gallery_too_large'));
        }
        try { URL.revokeObjectURL(url); } catch (releaseError) { /* 已释放 */ }
        resolve(data);
      } catch (error) {
        failed(error);
      }
    };
    image.src = url;
  });
}

/** 设定图页签：图库可以自由添加 / 移除；只写入本条设定的 images，不改设定正文。 */
function recordGallery(rec, coll) {
  const box = h('div', { class: 'record-gallery' });
  const grid = h('div', { class: 'record-gallery-grid' });
  const status = h('p', { class: 'small muted record-gallery-status' });
  const input = h('input', {
    type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, hidden: true,
    'aria-label': i18n.t('records.gallery_add')
  });
  const addButton = h('button', {
    type: 'button', class: 'mini', text: i18n.t('records.gallery_add'),
    onclick: () => input.click()
  });
  let uploading = false;

  const removeAt = index => {
    const images = recordImageList(rec);
    const removed = images.splice(index, 1)[0];
    if (!removed) return;
    touch(coll);
    toast(i18n.t('records.gallery_removed'), 'ok', { duration: 7000, action: {
      label: i18n.t('common.undo'),
      onClick: () => {
        const next = recordImageList(rec);
        if (!next.some(item => item.file === removed.file)) next.splice(Math.min(index, next.length), 0, removed);
        touch(coll);
        draw();
      }
    } });
    draw();
  };

  function draw() {
    clear(grid);
    const images = recordImageList(rec);
    if (!images.length) {
      grid.appendChild(h('div', { class: 'record-gallery-empty' },
        h('strong', { text: i18n.t('records.gallery_empty') }),
        h('p', { class: 'small muted', text: i18n.t('records.gallery_empty_hint') })));
    }
    images.forEach((image, index) => {
      const img = h('img', {
        src: recordImageUrl(image.file),
        alt: image.name || i18n.t('records.gallery_alt', { n: index + 1 }), loading: 'lazy'
      });
      const name = h('input', {
        type: 'text', class: 'record-gallery-name', value: image.name || '', maxlength: 80,
        placeholder: i18n.t('records.gallery_name_placeholder'),
        'aria-label': i18n.t('records.gallery_name_label'),
        oninput: event => {
          image.name = event.target.value;
          img.alt = image.name || i18n.t('records.gallery_alt', { n: index + 1 });
          touch(coll);
        }
      });
      const remove = h('button', {
        type: 'button', class: 'mini record-gallery-remove', text: i18n.t('records.gallery_remove'),
        title: i18n.t('records.gallery_remove'), 'aria-label': i18n.t('records.gallery_remove'),
        onclick: () => removeAt(index)
      });
      grid.appendChild(h('figure', { class: 'record-gallery-item' }, img, remove, name));
    });
    if (!uploading) {
      status.textContent = images.length ? i18n.t('records.gallery_count', { count: images.length }) : '';
    }
  }

  input.addEventListener('change', async event => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length || uploading) return;
    uploading = true;
    addButton.disabled = true;
    let added = 0;
    for (let index = 0; index < files.length; index += 1) {
      status.textContent = i18n.t('records.gallery_uploading', { current: index + 1, total: files.length });
      try {
        const dataUrl = await settingImageFileDataUrl(files[index]);
        const result = await api('/api/media/upload', { method: 'POST', body: { data_url: dataUrl, kind: 'setting' } });
        const name = result && result.name;
        if (!name) throw new Error(i18n.t('records.gallery_invalid'));
        const images = recordImageList(rec);
        if (!images.some(item => item.file === name)) images.push({ name: '', file: name });
        added += 1;
      } catch (error) {
        toast(i18n.t('records.gallery_upload_failed', { reason: (error && error.message) || String(error) }), 'err');
      }
    }
    uploading = false;
    addButton.disabled = false;
    if (added) touch(coll);
    draw();
    if (added) toast(i18n.t('records.gallery_added', { count: added }), 'ok');
  });

  box.append(
    h('div', { class: 'record-gallery-head' },
      h('p', { class: 'small muted', text: i18n.t('records.gallery_hint') }), addButton),
    grid, status, input);
  draw();
  return box;
}

/** 头像 / 设定图各一张：选图后先取景（拖动 / 缩放），确认即上传，填写区只保留文件名。 */
function profileImageField(labelKey, key, profile, onChange) {
  const box = h('div', { class: 'profile-image' });
  const preview = h('img', { class: 'profile-image-preview', alt: '' });
  const hint = h('span', { class: 'small muted profile-image-hint' });
  const file = h('input', {
    type: 'file', accept: 'image/*', class: 'profile-image-input',
    'aria-label': i18n.t(labelKey),
    onchange: async event => {
      const picked = event.target.files && event.target.files[0];
      if (!picked) return;
      hint.textContent = i18n.t('records.profile_cropping');
      try {
        // 和小说封面同一套取景：拖动、滚轮 / 滑杆缩放，确认后裁成 3:4 再上传。
        // 返回 null 表示在取景框里取消了，什么都不做（原来的图保持不变）。
        const dataUrl = await cropPortraitImage(picked);
        if (!dataUrl) { hint.textContent = profile[key] || i18n.t('records.profile_no_image'); return; }
        hint.textContent = i18n.t('records.profile_uploading');
        const res = await api('/api/media/upload', { method: 'POST', body: { data_url: dataUrl, kind: key } });
        profile[key] = res.name || '';
        onChange();
      } catch (error) {
        hint.textContent = i18n.t('records.profile_upload_failed', { reason: error.message });
      } finally {
        // 允许再选同一张图重来：不清空的话 change 不会触发。
        event.target.value = '';
      }
    }
  });
  const clear = h('button', { type: 'button', class: 'mini', text: i18n.t('records.profile_remove_image'),
    onclick: () => { profile[key] = ''; onChange(); } });
  const draw = () => {
    const name = profile[key];
    if (name) { preview.src = recordImageUrl(name); preview.hidden = false; clear.hidden = false; }
    else { preview.hidden = true; clear.hidden = true; if (preview.removeAttribute) preview.removeAttribute('src'); }
    hint.textContent = name ? name : i18n.t('records.profile_no_image');
  };
  box.append(h('span', { class: 'profile-label', text: i18n.t(labelKey) }), preview,
    h('div', { class: 'profile-image-actions' }, file, clear), hint);
  draw();
  box.refresh = draw;
  return box;
}

/**
 * 「新建人物」就是一次初始化：先挑一张角色卡当预设（可不选），再填基础信息。
 * 确认后按基础信息生成 Markdown 正文，不再逐项填写字段树。
 */
function newCharacterDialog(createBlank) {
  const profile = characterProfile(null);
  const body = h('div', { class: 'profile-dialog' });
  const left = h('div', { class: 'profile-presets' });
  const right = h('div', { class: 'profile-fields' });
  body.append(left, right);

  // ── 左侧：角色卡预设 ─────────────────────
  const search = h('input', { type: 'search', placeholder: i18n.t('records.card_pick_search'),
    'aria-label': i18n.t('records.card_pick_search'), oninput: () => drawCards() });
  const cardList = h('div', { class: 'new-character-list' });
  left.append(h('h3', { class: 'profile-head', text: i18n.t('records.profile_preset') }),
    h('p', { class: 'small muted', text: i18n.t('records.profile_preset_hint') }), search, cardList);
  let cards = [], loading = true, failed = '';

  const applyCard = card => {
    Object.assign(profile, characterProfile(card));
    refreshFields();
    body.dataset.preset = card.id || '';
    if (cardList.querySelectorAll) {
      cardList.querySelectorAll('.new-character-item').forEach(node => {
        node.classList.toggle('on', node.dataset.card === (card.id || ''));
      });
    }
  };
  const drawCards = () => {
    if (!cardList.isConnected) return;
    clear(cardList);
    if (loading) { cardList.appendChild(h('p', { class: 'muted new-character-status', text: i18n.t('records.card_pick_loading') })); return; }
    if (failed) { cardList.appendChild(h('p', { class: 'muted new-character-status', text: i18n.t('records.card_pick_failed', { reason: failed }) })); return; }
    const query = search.value.trim().toLocaleLowerCase();
    const shown = cards.filter(card => [card.name, card.gender, card.role, card.age, card.summary]
      .join(' ').toLocaleLowerCase().includes(query));
    if (!shown.length) {
      cardList.appendChild(h('div', { class: 'new-character-empty' },
        h('p', { class: 'muted', text: i18n.t('records.card_pick_empty') }),
        h('button', { text: i18n.t('records.card_pick_go'), onclick: () => { dialog.close(); if (typeof go === 'function') go('cards'); } })));
      return;
    }
    shown.forEach(card => cardList.appendChild(h('button', { type: 'button',
      class: 'new-character-item', dataset: { card: card.id || '' },
      onclick: () => applyCard(card) },
      h('span', { class: 'new-character-portrait' }, newCharacterPortrait(card)),
      h('span', { class: 'new-character-info' },
        h('strong', { text: card.name || i18n.t('common.unnamed') }),
        h('span', { class: 'small muted', text: [card.gender, card.role, card.age].filter(Boolean).join(' · ') }),
        card.summary ? h('span', { class: 'small muted new-character-summary', text: card.summary }) : null))));
  };

  // ── 右侧：基础信息 ───────────────────────
  const inputs = {};
  const field = (key, labelKey, opts = {}) => {
    const value = profile[key] || '';
    const input = opts.multiline
      ? h('textarea', { rows: opts.rows || 3, value, 'aria-label': i18n.t(labelKey),
          placeholder: opts.placeholder || '',
          oninput: e => { profile[key] = e.target.value; } })
      : h('input', { type: 'text', value, 'aria-label': i18n.t(labelKey),
          placeholder: opts.placeholder || '',
          oninput: e => { profile[key] = e.target.value; } });
    inputs[key] = input;
    return h('label', { class: 'profile-field' },
      h('span', { class: 'profile-label', text: i18n.t(labelKey) }), input);
  };
  const avatarField = profileImageField('records.profile_avatar', 'avatar', profile, () => avatarField.refresh());
  const sceneField = profileImageField('records.profile_scene', 'scene', profile, () => sceneField.refresh());
  right.append(
    h('h3', { class: 'profile-head', text: i18n.t('records.new_character') }),
    h('p', { class: 'small muted', text: i18n.t('records.profile_hint') }),
    h('div', { class: 'profile-images' }, avatarField, sceneField),
    field('name', 'records.profile_name'),
    h('div', { class: 'profile-row' },
      field('gender', 'records.profile_gender'),
      field('age', 'records.profile_age')),
    h('div', { class: 'profile-row' },
      field('role', 'records.profile_role'),
      field('birthday', 'records.profile_birthday')),
    field('personality', 'records.profile_personality', { multiline: true, rows: 2 }),
    field('summary', 'records.profile_summary', { multiline: true, rows: 4 }),
    h('p', { class: 'small muted profile-preview-note', text: i18n.t('records.profile_markdown_hint') })
  );

  const refreshFields = () => {
    Object.keys(inputs).forEach(key => { inputs[key].value = profile[key] || ''; });
    if (avatarField.refresh) avatarField.refresh();
    if (sceneField.refresh) sceneField.refresh();
  };

  // ── 底部按钮 ────────────────────────────
  const needName = () => {
    if (String(profile.name || '').trim()) return false;
    toast(i18n.t('records.profile_need_name'), 'err');
    inputs.name.focus();
    return true;
  };
  const saveAsCard = async () => {
    if (needName()) return;
    try {
      const res = await api('/api/cards', { method: 'POST', body: {
        name: profile.name.trim(), gender: profile.gender, role: profile.role,
        age: profile.age, birthday: profile.birthday,
        personality: profile.personality, summary: profile.summary, tags: []
      } });
      cards = (res && res.items) || cards;
      toast(i18n.t('records.profile_card_saved', { name: profile.name.trim() }), 'ok');
      drawCards();
    } catch (error) {
      toast(i18n.t('records.profile_card_failed', { reason: error.message }), 'err');
    }
  };
  const confirm = () => {
    if (needName()) return;
    dialog.close();
    createBlank(profile);
  };
  const dialog = modal(i18n.t('records.new_character'), body, [
    h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }),
    h('button', { text: i18n.t('records.profile_save_card'), onclick: saveAsCard }),
    h('button', { class: 'primary', text: i18n.t('records.profile_create'), onclick: confirm })
  ], null, { size: 'wide' });
  search.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    cardList.querySelector('.new-character-item')?.click();
  });
  requestAnimationFrame(() => inputs.name.focus({ preventScroll: true }));
  drawCards();
  api('/api/cards').then(result => { cards = (result && result.items) || []; })
    .catch(error => { failed = error.message; })
    .finally(() => { loading = false; drawCards(); });
  return dialog;
}

function viewRecords(main, key) {
  const def = defFor(key);
  if (!def) { main.appendChild(h('div', { class: 'card muted', text: i18n.t('errors.unknown_collection', { name: key }) })); return; }
  if (!state.db[def.coll]) state.db[def.coll] = { items: [], categories: [] };
  const bucket = state.db[def.coll];
  bucket.items = bucket.items || [];
  state.ui[key] = state.ui[key] || { sel: null, q: '' };
  const ui = state.ui[key];
  ui.q = typeof ui.q === 'string' ? ui.q : '';
  ui.tag = typeof ui.tag === 'string' ? ui.tag : '';
  const validRecord = id => bucket.items.some(rec => rec.id === id);

  // 每栏维护一组「已打开的设定」：tabs 只显示这些条目，目录窗口负责打开 / 关闭。
  // openNovel 防止切作品后把上一部作品的记录当成当前页签。
  if (ui.openNovel !== state.activeNovelId) {
    ui.openNovel = state.activeNovelId;
    ui.openTabs = null;
    ui.sel = null;
    ui.q = '';
    ui.category = null;
    ui.tag = '';
    ui.stripScroll = 0;
  }
  if (!Array.isArray(ui.openTabs)) {
    if (!validRecord(ui.sel)) ui.sel = bucket.items.length ? bucket.items[0].id : null;
    ui.openTabs = ui.sel ? [ui.sel] : [];
  }
  function normalizeTabs() {
    const seen = new Set();
    const next = [];
    (Array.isArray(ui.openTabs) ? ui.openTabs : []).forEach(id => {
      if (!seen.has(id) && validRecord(id)) { seen.add(id); next.push(id); }
    });
    ui.openTabs = next;
    // 其它入口（关系网节点、命令面板、撤销删除）只设置 ui.sel；确保它也能打开。
    if (validRecord(ui.sel) && !seen.has(ui.sel)) ui.openTabs.push(ui.sel);
    if (!ui.openTabs.includes(ui.sel)) ui.sel = ui.openTabs[0] || null;
  }
  normalizeTabs();
  state.sel[key] = state.sel[key] || new Set();

  // 新建流程抽成一个函数：页头、筛选空态复用同一套逻辑。
  const insertRecord = rec => {
    bucket.items.unshift(rec); ui.sel=rec.id; ui.q=''; ui.tag='';
    if (!Array.isArray(ui.openTabs)) ui.openTabs = [];
    if (!ui.openTabs.includes(rec.id)) ui.openTabs.push(rec.id);
    state.ui.recordTabs = state.ui.recordTabs || {}; state.ui.recordTabs[def.coll+':'+rec.id]='content';
    state.ui.recordNewRecord=def.coll+':'+rec.id;
    touch(def.coll); renderNav(); renderMain();
  };
  const blankCategory = () => (def.hasCategory && ui.category != null ? ui.category : null);
  const createBlank = profile => {
    const rec = profile ? recordFromProfile(profile, def, blankCategory()) : newRecord(def);
    if (!profile && def.hasCategory && ui.category != null) rec.category = ui.category;
    insertRecord(rec);
    requestAnimationFrame(() => { const input=main.querySelector('.record-name-input'); input?.focus(); input?.select(); });
  };
  // 人物档案：先做一次基础信息初始化（可套用角色卡），再生成一条 Markdown 设定。
  const createRecord = () => {
    if (def.coll !== 'characters') { createBlank(); return; }
    newCharacterDialog(profile => {
      insertRecord(recordFromProfile(profile, def, blankCategory()));
      toast(i18n.t('records.profile_created', {name: profile.name}), 'ok');
      // 键盘用户建好后仍停在人物名字上，方便立刻改名或继续补充。
      requestAnimationFrame(() => main.querySelector('.record-name-input')?.focus({preventScroll: true}));
    });
  };
  main.appendChild(pageHead(settingLabel(key, def.label), '',
    h('div', { class: 'inline' },
      guidanceButton(i18n.t('records.help_title'), i18n.t('records.edit_guidance')),
      exportButtons(def.coll),
      aiSettingGenButton(def),
      def.hasCategory ? h('button', {text:i18n.t('records.manage_categories'), onclick:() => manageRecordCategories(def.coll, renderMain)}) : null,
      h('button', {class:'primary', text:i18n.t('records.new', {singular:def.singular}), onclick: createRecord}))));
  if (key === 'other') main.appendChild(moveBar(def.coll, key));

  const row = h('div', { class: 'card record-workspace' });
  const tabsBox = h('div', { class: 'record-picker record-tabs-shell' });
  const editBox = h('div', { class: 'record-editor-column' });
  row.appendChild(tabsBox); row.appendChild(editBox);
  main.appendChild(row);

  // 原来的横向滚动条目区改为「打开的设定」选项卡；全部设定改由目录窗口管理。
  const listScroll = recordStrip({
    class: 'record-strip record-tabbar', role: 'tablist',
    'aria-label': i18n.t('records.tabbar_label'),
    onscroll: event => { ui.stripScroll = event.target.scrollLeft; updateStripChrome(); }
  });
  const countLine = h('div', { class: 'small muted record-tab-count' });
  const directoryButton = h('button', {
    type: 'button', class: 'mini record-directory-button',
    title: i18n.t('records.directory_open'), 'aria-label': i18n.t('records.directory_open'),
    'aria-haspopup': 'dialog',
    onclick: () => openDirectory()
  }, i18n.t('records.directory'));
  const tools = h('div', { class: 'record-tabs-tools' }, directoryButton, countLine);
  const stripWrap = h('div', { class: 'record-strip-wrap' });
  const stripArrow = dir => h('button', {
    class: 'record-strip-arrow ' + (dir < 0 ? 'prev' : 'next'),
    text: dir < 0 ? '‹' : '›', tabindex: '-1',
    'aria-label': i18n.t(dir < 0 ? 'records.strip_prev' : 'records.strip_next'),
    onclick: () => listScroll.scrollBy({
      left: dir * Math.max(180, Math.round(listScroll.clientWidth * 0.8)),
      behavior: 'smooth'
    })
  });
  function updateStripChrome() {
    const max = listScroll.scrollWidth - listScroll.clientWidth;
    const scrollable = max > 4;
    stripWrap.classList.toggle('scrollable', scrollable);
    stripWrap.classList.toggle('more-start', scrollable && listScroll.scrollLeft > 4);
    stripWrap.classList.toggle('more-end', scrollable && listScroll.scrollLeft < max - 4);
    const prev = stripWrap.querySelector('.record-strip-arrow.prev');
    const next = stripWrap.querySelector('.record-strip-arrow.next');
    if (prev) prev.disabled = listScroll.scrollLeft <= 4;
    if (next) next.disabled = listScroll.scrollLeft >= max - 4;
  }
  stripWrap.append(stripArrow(-1), listScroll, stripArrow(1));
  tabsBox.append(tools, stripWrap);
  state.ui.stripChrome = updateStripChrome;

  const tabEls = new Map();
  let directoryDialog = null;

  function updateCount() {
    countLine.textContent = key === 'other' && state.sel[key] && state.sel[key].size
      ? i18n.t('records.count_selected', {total: bucket.items.length, selected: state.sel[key].size})
      : i18n.t('records.total', {count: bucket.items.length});
  }

  function setActiveTab(id) {
    tabEls.forEach((tab, rid) => {
      const active = rid === id;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', String(active));
      tab.setAttribute('tabindex', active ? '0' : '-1');
      const close = tab.querySelector('.record-tab-close');
      if (close) close.setAttribute('tabindex', active ? '0' : '-1');
    });
  }

  function makeTab(rec) {
    const active = ui.sel === rec.id;
    const label = recordBaseName(rec);
    return h('div', {
      class: 'record-tab' + (active ? ' active' : ''),
      role: 'tab', tabindex: active ? '0' : '-1',
      'aria-selected': String(active), 'aria-label': recordName(rec),
      'data-record-id': rec.id, title: recordName(rec),
      onclick: () => selectTab(rec),
      onkeydown: event => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault(); selectTab(rec); return;
        }
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault(); closeTab(rec.id); return;
        }
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const ids = ui.openTabs;
        const current = ids.indexOf(rec.id);
        const index = event.key === 'Home' ? 0 : event.key === 'End' ? ids.length - 1
          : Math.min(ids.length - 1, Math.max(0, current + (event.key === 'ArrowRight' ? 1 : -1)));
        const nextId = ids[index];
        if (!nextId) return;
        if (nextId !== rec.id) {
          const nextRec = bucket.items.find(item => item.id === nextId);
          if (nextRec) selectTab(nextRec);
        }
        tabEls.get(nextId)?.focus({preventScroll: true});
      }
    },
      h('span', { class: 'record-tab-name', text: label }),
      h('button', {
        type: 'button', class: 'record-tab-close',
        tabindex: active ? '0' : '-1',
        title: i18n.t('records.tab_close', {name: label}),
        'aria-label': i18n.t('records.tab_close', {name: label}),
        onclick: event => { event.stopPropagation(); closeTab(rec.id); }
      }, '×'));
  }

  function drawTabs() {
    normalizeTabs();
    const keepLeft = ui.stripScroll || listScroll.scrollLeft;
    const hadFocus = listScroll.contains(document.activeElement);
    clear(listScroll);
    tabEls.clear();
    ui.openTabs.forEach(id => {
      const rec = bucket.items.find(item => item.id === id);
      if (!rec) return;
      const tab = makeTab(rec);
      listScroll.appendChild(tab);
      tabEls.set(id, tab);
    });
    if (!ui.openTabs.length) {
      listScroll.appendChild(h('div', { class: 'record-strip-empty record-tabs-empty' },
        h('div', { class: 'muted small', text: bucket.items.length
          ? i18n.t('records.tabs_empty')
          : i18n.t('records.directory_empty') })));
    }
    updateCount();
    listScroll.scrollLeft = keepLeft;
    updateStripChrome();
    revealRecordStripSelection(listScroll, ui.sel);
    if (hadFocus) tabEls.get(ui.sel)?.focus({preventScroll: true});
  }

  function drawEditor() {
    clear(editBox);
    const rec = bucket.items.find(item => item.id === ui.sel);
    if (!rec) {
      editBox.appendChild(h('div', { class: 'card muted record-pick-empty' },
        h('p', { text: i18n.t('records.pick_hint') }),
        bucket.items.length
          ? h('button', { class: 'mini', text: i18n.t('records.directory'), onclick: () => openDirectory() })
          : null));
      return;
    }
    editBox.appendChild(recordEditor(def, rec, drawTabs, drawEditor));
  }

  function selectTab(rec) {
    if (!rec) return;
    ui.sel = rec.id;
    setActiveTab(ui.sel);
    fadeSwap(editBox, drawEditor);
    revealRecordStripSelection(listScroll, ui.sel);
  }

  function closeTab(id) {
    const index = ui.openTabs.indexOf(id);
    if (index < 0) return;
    const wasActive = ui.sel === id;
    ui.openTabs.splice(index, 1);
    if (wasActive) ui.sel = ui.openTabs[index] || ui.openTabs[index - 1] || null;
    drawTabs();
    if (wasActive) drawEditor();
    const target = ui.sel ? tabEls.get(ui.sel) : null;
    (target || directoryButton).focus({preventScroll: true});
  }

  function openDirectory() {
    const categories = def.hasCategory ? recordCategoryNames(bucket) : [];
    if (!def.hasCategory || !categories.length) ui.category = null;
    else if (ui.category != null && ui.category !== '' && !categories.includes(ui.category)) ui.category = null;

    const visible = () => bucket.items.filter(rec => matchesRecordFilter(rec, ui.q, ui.category, ''));
    const search = h('input', {
      type: 'search', placeholder: i18n.t('records.search_placeholder'),
      'aria-label': i18n.t('records.search_label'), value: ui.q,
      oninput: event => { ui.q = event.target.value; redraw(); }
    });
    const countEl = h('span', { class: 'small muted record-dir-count' });
    const index = def.hasCategory && categories.length
      ? h('nav', { class: 'record-dir-index', 'aria-label': i18n.t('common.category') })
      : null;
    const list = h('div', { class: 'record-dir-list' });

    function drawIndex() {
      if (!index) return;
      clear(index);
      const q = ui.q;
      const matches = bucket.items.filter(rec => matchesRecordFilter(rec, q, null, ''));
      const countFor = value => matches.filter(rec => (rec.category || '') === value).length;
      const current = ui.category ?? null;
      const add = (value, label, count) => {
        const selected = current === value;
        index.appendChild(h('button', {
          type: 'button', class: 'record-dir-index-item' + (selected ? ' active' : ''),
          'aria-pressed': String(selected),
          onclick: () => { ui.category = value; redraw(); }
        }, h('span', { class: 'record-dir-index-label', text: label }),
          h('span', { class: 'record-dir-index-count', text: String(count) })));
      };
      add(null, i18n.t('records.directory_all'), matches.length);
      categories.forEach(name => add(name, name, countFor(name)));
      add('', i18n.t('records.uncategorized'), countFor(''));
    }

    let dragId = null;
    const clearDropMarks = () => list.querySelectorAll('.record-drop-before,.record-drop-after,.record-dragging')
      .forEach(node => node.classList.remove('record-drop-before', 'record-drop-after', 'record-dragging'));
    const moveRecord = (sourceId, targetId, after) => {
      if (sourceId === targetId) return;
      const from = bucket.items.findIndex(rec => rec.id === sourceId);
      const target = bucket.items.find(rec => rec.id === targetId);
      if (from < 0 || !target) return;
      const moved = bucket.items.splice(from, 1)[0];
      const to = bucket.items.indexOf(target);
      bucket.items.splice(to + (after ? 1 : 0), 0, moved);
      touch(def.coll);
      drawList();
    };

    function drawList() {
      clear(list);
      const records = visible();
      const searchCount = records.length;
      const total = bucket.items.length;
      countEl.textContent = ui.q || ui.category != null
        ? i18n.t('records.count_filtered', { shown: searchCount, total })
        : i18n.t('records.total', { count: total });
      if (!records.length) {
        const filtered = !!(ui.q || ui.category != null);
        list.appendChild(h('div', { class: 'record-dir-empty' },
          h('p', { text: filtered ? i18n.t('records.no_match') : i18n.t('records.directory_empty') }),
          filtered
            ? h('button', {
              class: 'mini', text: i18n.t('records.clear_filters'),
              onclick: () => { ui.q = ''; ui.category = null; search.value = ''; redraw(); }
            })
            : h('button', {
              class: 'mini', text: i18n.t('records.new', { singular: def.singular }),
              onclick: () => { directoryDialog?.close(); directoryDialog = null; createRecord(); }
            })));
        return;
      }
      records.forEach(rec => {
        const tag = recordTagText(rec);
        const row = h('div', {
          class: 'record-dir-row' + (ui.openTabs.includes(rec.id) ? ' is-open' : '') + (ui.sel === rec.id ? ' is-current' : ''),
          dataset: { recordId: rec.id },
          ondragover: event => {
            if (!dragId || dragId === rec.id) return;
            event.preventDefault();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
            const bounds = event.currentTarget.getBoundingClientRect();
            const after = event.clientY >= bounds.top + bounds.height / 2;
            clearDropMarks();
            event.currentTarget.classList.add(after ? 'record-drop-after' : 'record-drop-before');
          },
          ondragleave: event => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              event.currentTarget.classList.remove('record-drop-before', 'record-drop-after');
            }
          },
          ondrop: event => {
            if (!dragId) return;
            event.preventDefault(); event.stopPropagation();
            const source = dragId;
            const after = event.currentTarget.classList.contains('record-drop-after');
            dragId = null;
            clearDropMarks();
            moveRecord(source, rec.id, after);
          }
        });
        if (key === 'other') {
          row.appendChild(h('input', {
            type: 'checkbox', checked: state.sel[key].has(rec.id),
            'aria-label': i18n.t('records.select_for_move', {name: recordName(rec)}),
            onchange: event => {
              if (event.target.checked) state.sel[key].add(rec.id); else state.sel[key].delete(rec.id);
              updateCount();
            }
          }));
        }
        row.appendChild(h('span', {
          class: 'record-dir-drag', text: '⠿',
          title: i18n.t('records.directory_reorder'), 'aria-hidden': 'true', draggable: 'true',
          ondragstart: event => {
            dragId = rec.id;
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', rec.id);
            }
            row.classList.add('record-dragging');
          },
          ondragend: () => { dragId = null; clearDropMarks(); }
        }));
        const meta = [rec.category].filter(Boolean).join(' · ');
        row.appendChild(h('button', {
          type: 'button', class: 'record-dir-open',
          onclick: () => openFromDirectory(rec)
        },
          h('span', { class: 'record-dir-title' },
            h('span', { class: 'record-dir-name', text: recordBaseName(rec) }),
            tag ? h('span', { class: 'record-title-tag', text: tag }) : null),
          meta ? h('span', { class: 'record-dir-meta', text: meta }) : null));
        list.appendChild(row);
      });
    }

    function redraw() { drawIndex(); drawList(); }

    const toolsRow = h('div', { class: 'record-dir-tools' }, search, countEl,
      key === 'other' ? h('div', { class: 'record-dir-bulk' },
        h('button', { class: 'mini', text: i18n.t('records.select_all'), onclick: () => {
          visible().forEach(rec => state.sel[key].add(rec.id)); drawList(); updateCount();
        } }),
        h('button', { class: 'mini', text: i18n.t('records.clear_selection'), onclick: () => {
          state.sel[key].clear(); drawList(); updateCount();
        } })) : null);
    const body = h('div', { class: 'record-directory' + (index ? '' : ' no-index') },
      index || null,
      h('div', { class: 'record-dir-main' }, toolsRow, list));
    directoryDialog = modal(i18n.t('records.directory_title', {label: def.label}), body,
      [h('button', { text: i18n.t('common.close') })], () => { directoryDialog = null; }, { size: 'wide' });
    drawIndex();
    drawList();
    requestAnimationFrame(() => search.focus({ preventScroll: true }));
  }

  function openFromDirectory(rec) {
    if (!ui.openTabs.includes(rec.id)) ui.openTabs.push(rec.id);
    ui.sel = rec.id;
    directoryDialog?.close();
    directoryDialog = null;
    drawTabs();
    drawEditor();
    requestAnimationFrame(() => tabEls.get(ui.sel)?.focus({preventScroll: true}));
  }

  drawTabs();
  drawEditor();
}

// The faction owns membership. Characters display the reverse lookup without a second list.
function factionMemberLinks(faction) {
  const roles = faction.member_roles || {};
  const links = new Map();
  (faction.members || []).forEach(member => {
    const id = typeof member === 'string' ? member : member?.id;
    if (id && !links.has(id)) links.set(id, {id, note:roles[id] || (typeof member === 'object' && member.note) || ''});
  });
  return Array.from(links.values());
}

function updateFactionMembership(faction, characterId, note = '', remove = false) {
  const links = factionMemberLinks(faction).filter(link => !remove || link.id !== characterId);
  if (!remove) {
    const found = links.find(link => link.id === characterId);
    if (found) found.note = note; else links.push({id:characterId, note});
  }
  faction.members = links.map(link => link.id);
  faction.member_roles = Object.fromEntries(links.filter(link => link.note).map(link => [link.id,link.note]));
}

function recordRelations(def, rec, onEditorChange) {
  const wrap = h('div', { class: 'record-relations-wrap' });
  // 关系网已取代旧的单图关系网：这里只显示这个条目所在的关系网（可切换、可新建）。
  if (typeof netRecordSection === 'function') wrap.appendChild(netRecordSection({collection:def.coll,id:rec.id}, onEditorChange));
  return wrap;
}

// ═══════════════════════════════════════════
// 正文编辑器：Markdown 即时渲染（Typora 风格）
// ═══════════════════════════════════════════
// 数据仍然是 Markdown：一条设定就是一篇文章。编辑时按块渲染——
// 在空行输入「## 」立刻变成二级标题，输入「- 」变成列表，回车自动开新块；
// 正在编辑的块显示 Markdown 原文，失焦后把 **加粗**、*斜体*、`代码` 渲染出来。

const MD_HEADING = /^(#{1,6})\s+(.*)$/;
const MD_ITEM = /^\s*[-*+]\s+(.*)$/;
const MD_QUOTE = /^>\s?(.*)$/;

function mdEscape(text) {
  return String(text || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 行内 Markdown：只处理加粗、斜体与行内代码，不碰块级结构。 */
function mdInline(text) {
  return mdEscape(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

/** Markdown 文本 → 块数组；空文本给一个空段落，保证总有一个可编辑块。 */
function parseMdBlocks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) {
      blocks.push({ type: 'p', text: paragraph.join('\n') });
      paragraph = [];
    }
  };
  lines.forEach(line => {
    if (/^\s*-{3,}\s*$/.test(line)) { flush(); blocks.push({type: 'hr', text: ''}); return; }
    const heading = MD_HEADING.exec(line);
    if (heading) { flush(); blocks.push({type: 'h' + heading[1].length, text: heading[2]}); return; }
    const item = MD_ITEM.exec(line);
    if (item) { flush(); blocks.push({type: 'li', text: item[1]}); return; }
    const quote = MD_QUOTE.exec(line);
    if (quote) { flush(); blocks.push({type: 'quote', text: quote[1]}); return; }
    if (!line.trim()) { flush(); return; }
    paragraph.push(line);
  });
  flush();
  if (!blocks.length) blocks.push({type: 'p', text: ''});
  return blocks;
}

/** 块数组 → Markdown 文本；相邻列表项之间不留空行，其余块之间空一行。 */
function mdBlocksToText(blocks) {
  const rows = [];
  (blocks || []).forEach(block => {
    const type = String((block && block.type) || 'p');
    // 软换行会在块尾留下换行符；序列化时去掉，块之间才不会被撑出多余空行。
    const text = String((block && block.text) || '').replace(/\s+$/, '');
    if (type === 'hr') { rows.push({type, text: '---'}); return; }
    if (type === 'li') { rows.push({type, text: '- ' + text}); return; }
    if (type === 'quote') { rows.push({type, text: '> ' + text}); return; }
    if (type === 'p') { rows.push({type, text}); return; }
    const level = Math.min(6, Math.max(1, Number(type.slice(1)) || 1));
    rows.push({type, text: '#'.repeat(level) + ' ' + text});
  });
  let out = '';
  rows.forEach((row, index) => {
    if (index === 0) { out = row.text; return; }
    const tight = rows[index - 1].type === 'li' && row.type === 'li';
    out += (tight ? '\n' : '\n\n') + row.text;
  });
  return out.trim() ? out.replace(/\s+$/, '') : '';
}

/** 正在输入时判断该不该把这一块换成别的类型：`## `、`- `、`> `。 */
function mdPrefixType(raw) {
  const text = String(raw || '');
  const heading = /^(#{1,6})\s$/.exec(text);
  if (heading) return 'h' + heading[1].length;
  if (/^[-*+]\s$/.test(text)) return 'li';
  if (/^>\s$/.test(text)) return 'quote';
  if (/^-{3,}$/.test(text)) return 'hr';
  return '';
}

/** 回车时整行转换：`## 标题` → 二级标题，`- 一条` → 列表，`> 引用` → 引用，`---` → 分隔线。 */
function mdLineType(raw) {
  const text = String(raw || '');
  const heading = MD_HEADING.exec(text);
  if (heading) return { type: 'h' + heading[1].length, text: heading[2] };
  const item = MD_ITEM.exec(text);
  if (item) return { type: 'li', text: item[1] };
  const quote = MD_QUOTE.exec(text);
  if (quote) return { type: 'quote', text: quote[1] };
  if (/^\s*-{3,}\s*$/.test(text)) return { type: 'hr', text: '' };
  return null;
}

/** 空行退格的计划：删掉这一行（连同它正上方紧邻的分隔线），光标落到上一行的末尾。
 *  `focus` 是原数组里要落光标的下标，-1 表示前面已经没有文字可落（只剩分隔线）。
 *  返回 null 表示第一行没有可退的地方，交给浏览器默认行为。
 *  只决定「删哪几行、落到哪行」，不碰块类型：列表项 / 标题 / 引用退格后仍是它自己。 */
function mdBackspacePlan(types, index) {
  const list = (types || []).map(type => String(type || 'p'));
  if (!Number.isInteger(index) || index <= 0 || index >= list.length) return null;
  const remove = [];
  let above = index - 1;
  while (above >= 0 && list[above] === 'hr') { remove.push(above); above -= 1; }
  remove.push(index);
  return { remove, focus: above };
}

/** 行内命令（加粗 / 斜体 / 行内代码）该作用在哪一段：
 *  手上还有选中的一段就用它；选区被右键菜单弄没了（或只剩光标）才用菜单打开前记下的那一段；
 *  两样都没有就落在末尾。返回 {start, end}，都是块内字符偏移。 */
function mdInlineSpan(live, marked, length) {
  const total = Math.max(0, Number(length) || 0);
  const usable = pos => pos && Number.isFinite(pos.start) && Number.isFinite(pos.end)
    && pos.start >= 0 && pos.start <= pos.end && pos.end <= total;
  if (usable(live) && live.end > live.start) return {start: live.start, end: live.end};
  if (usable(marked)) return {start: marked.start, end: marked.end};
  if (usable(live)) return {start: live.start, end: live.end};
  return {start: total, end: total};
}

/**
 * 一个可编辑的 Markdown 正文编辑器。
 * value 是 Markdown 文本，onChange 在每次内容变化时拿到新的 Markdown 文本。
 */
function markdownEditor(options) {
  const value = String((options && options.value) || '');
  const onChange = (options && options.onChange) || (() => {});
  const placeholder = (options && options.placeholder) || '';
  const root = h('div', {
    class: 'md-editor', role: 'textbox', 'aria-multiline': 'true',
    'aria-label': (options && options.label) || '',
    'data-placeholder': placeholder
  });

  const blockValue = el => (el === document.activeElement
    ? String(el.textContent || '')
    : String(el.dataset.raw != null ? el.dataset.raw : el.textContent || ''));

  const paint = el => {
    const raw = String(el.dataset.raw || '');
    el.innerHTML = raw ? mdInline(raw) : '';
    el.classList.toggle('is-empty', !raw.trim());
  };

  const collect = () => Array.from(root.querySelectorAll('.md-block'))
    .map(el => ({ type: el.dataset.type || 'p', text: blockValue(el) }));

  const sync = () => {
    onChange(mdBlocksToText(collect()));
  };

  // Markdown 正文是多个独立的 contenteditable 块：浏览器原生选区不能跨块。
  // 因此跨块时改用整块选择（每一行 / 每一段作为一个可选单位），并自己处理删除与复制。
  // 块内仍保留原生文字选区，单行内局部选择不受影响。
  let blockSelection = null; // {anchor: block, focus: block}
  let dragAnchor = null;
  let lastBlock = null;

  const blocks = () => Array.from(root.querySelectorAll('.md-block'));

  const selectedBlocks = () => {
    if (!blockSelection) return [];
    const list = blocks();
    const a = list.indexOf(blockSelection.anchor);
    const b = list.indexOf(blockSelection.focus);
    if (a < 0 || b < 0) return [];
    return list.slice(Math.min(a, b), Math.max(a, b) + 1);
  };

  const clearBlockSelection = () => {
    if (!blockSelection) return;
    root.querySelectorAll('.md-block-selected').forEach(el => el.classList.remove('md-block-selected'));
    blockSelection = null;
  };

  const selectableBlocks = () => {
    const list = blocks();
    return list.length > 1 ? list : [];
  };

  const setBlockSelection = (anchor, focus) => {
    if (!anchor || !focus || !root.contains(anchor) || !root.contains(focus)) return;
    blockSelection = {anchor, focus};
    const active = new Set(selectedBlocks());
    blocks().forEach(el => el.classList.toggle('md-block-selected', active.has(el)));
    const selection = typeof window !== 'undefined' && typeof window.getSelection === 'function'
      ? window.getSelection() : null;
    try { selection?.removeAllRanges(); } catch (error) { /* 无法清空时仍保留块选择状态 */ }
  };

  const extendBlockSelection = delta => {
    if (!blockSelection) return;
    const list = blocks();
    const current = list.indexOf(blockSelection.focus);
    const next = list[Math.max(0, Math.min(list.length - 1, current + delta))];
    if (next && next !== blockSelection.focus) setBlockSelection(blockSelection.anchor, next);
  };

  const selectedMarkdown = () => mdBlocksToText(selectedBlocks().map(el => ({
    type: el.dataset.type || 'p',
    text: blockValue(el)
  })));

  const deleteSelectedBlocks = () => {
    const selected = selectedBlocks();
    if (!selected.length) return;
    const list = blocks();
    const first = list.indexOf(selected[0]);
    const last = list.indexOf(selected[selected.length - 1]);
    const next = list.slice(last + 1).find(el => (el.dataset.type || 'p') !== 'hr') || null;
    const previous = list.slice(0, first).reverse().find(el => (el.dataset.type || 'p') !== 'hr') || null;
    selected.forEach(el => el.remove());
    clearBlockSelection();
    let target = next || previous;
    if (!target) {
      target = makeBlock('p', '');
      root.appendChild(target);
    }
    sync();
    placeCaret(target, !next);
  };

  const placeCaret = (el, toEnd) => {
    el.focus();
    if (typeof document.createRange !== 'function') return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(!toEnd);
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const applyType = (el, type, text) => {
    el.dataset.type = type;
    el.className = 'md-block md-' + type;
    el.dataset.raw = text || '';
    el.textContent = text || '';
    el.classList.toggle('is-empty', !String(text || '').trim());
  };

  const caretOffsets = el => {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.commonAncestorContainer)) return null;
    const before = range.cloneRange();
    before.selectNodeContents(el);
    before.setEnd(range.startContainer, range.startOffset);
    const start = before.toString().length;
    return {start: start, end: start + range.toString().length};
  };

  const caretAt = (el, from, to) => {
    if (typeof document.createRange !== 'function') return;
    // 先聚焦再建 range：focus 处理器会把它刷成原文（换成新的文本节点），
    // 建早了的 range 会指向被换掉的节点，选区就落不回去。
    el.focus();
    const node = el.firstChild || el;
    const limit = typeof node.length === 'number' ? node.length : 0;
    const range = document.createRange();
    range.setStart(node, Math.max(0, Math.min(from, limit)));
    range.setEnd(node, Math.max(0, Math.min(to == null ? from : to, limit)));
    const selection = window.getSelection();
    if (!selection) return;
    selection.removeAllRanges();
    selection.addRange(range);
  };

  // 右键菜单一开，这一块就先失焦；失焦会重绘（innerHTML 换掉文本节点），选区随之打散。
  // 菜单里的加粗 / 斜体 / 行内代码需要在菜单打开之前就把选区记下来，否则只能包住一个空段。
  let bookmark = null;

  const rememberSelection = el => {
    const pos = caretOffsets(el);
    bookmark = pos ? {el, start: pos.start, end: pos.end} : null;
    return bookmark;
  };

  const takeBookmark = el => {
    const hit = bookmark && bookmark.el === el ? bookmark : null;
    bookmark = null;
    return hit;
  };

  /** 在光标处插入纯文本（加粗标记、软换行都走这里），并把光标放回原位。 */
  const insertPiece = (el, build) => {
    const text = blockValue(el);
    const live = caretOffsets(el);
    // 选区没了（右键菜单抢走焦点）时才用菜单打开前记下的那一段；手上还活着就以手上的为准。
    const marked = takeBookmark(el);
    const pos = mdInlineSpan(live, marked, text.length);
    const inserted = build(text.slice(pos.start, pos.end));
    el.textContent = text.slice(0, pos.start) + inserted.text + text.slice(pos.end);
    el.dataset.raw = el.textContent;
    sync();
    const base = pos.start;
    if (inserted.selectFrom != null) caretAt(el, base + inserted.selectFrom, base + inserted.selectTo);
    else caretAt(el, base + inserted.text.length);
  };

  const wrapInline = (el, marker) => {
    insertPiece(el, selected => ({
      text: marker + selected + marker,
      selectFrom: marker.length,
      selectTo: marker.length + selected.length
    }));
  };

  const setType = (el, type) => {
    takeBookmark(el);            // 整行换格式不吃选区，别让它留到下一次
    applyType(el, type, blockValue(el));
    sync();
    caretAt(el, String(el.dataset.raw || '').length);
  };

  const splitWithDivider = el => {
    applyType(el, 'hr', '');
    const next = makeBlock('p', '');
    if (el.nextSibling) root.insertBefore(next, el.nextSibling);
    else root.appendChild(next);
    sync();
    caretAt(next, 0);
  };

  /** 右键：格式工具。老版本编辑器有的那套换格式、加粗、列表，都收回这里。 */
  const formatMenu = (el, event) => {
    const headingLabel = {1: 'records.md_menu_h1', 2: 'records.md_menu_h2', 3: 'records.md_menu_h3'};
    const heading = level => ({
      label: i18n.t(headingLabel[level] || 'records.md_menu_h1'),
      run: () => setType(el, 'h' + level)
    });
    contextMenu([
      {label: i18n.t('records.md_menu_paragraph'), run: () => setType(el, 'p')},
      heading(1), heading(2), heading(3),
      {label: i18n.t('records.md_menu_bold'), run: () => wrapInline(el, '**')},
      {label: i18n.t('records.md_menu_italic'), run: () => wrapInline(el, '*')},
      {label: i18n.t('records.md_menu_code'), run: () => wrapInline(el, '`')},
      {label: i18n.t('records.md_menu_list'), run: () => setType(el, 'li')},
      {label: i18n.t('records.md_menu_quote'), run: () => setType(el, 'quote')},
      {label: i18n.t('records.md_menu_divider'), run: () => splitWithDivider(el)}
    ], event);
  };

  const makeBlock = (type, text) => {
    const el = h('div', {
      class: 'md-block md-' + (type || 'p'),
      dataset: {type: type || 'p', raw: String(text || '')},
      'data-empty': placeholder || '',
      contenteditable: 'true', spellcheck: 'false'
    });
    if (type === 'hr') el.classList.add('md-hr');
    paint(el);
    el.addEventListener('focus', () => {
      lastBlock = el;
      if (blockSelection && !selectedBlocks().includes(el)) clearBlockSelection();
      bookmark = null;              // 重新聚焦说明是新一轮操作，旧选区不再作数
      el.dataset.raw = String(el.textContent || '');
      el.textContent = el.dataset.raw;
      el.classList.toggle('is-empty', !el.dataset.raw.trim());
    });
    el.addEventListener('mousedown', event => {
      if (event.button !== 0) return;
      if (event.shiftKey) {
        const base = blockSelection ? blockSelection.focus : lastBlock;
        if (base && base !== el && root.contains(base)) {
          event.preventDefault();
          setBlockSelection(base, el);
          return;
        }
      }
      clearBlockSelection();
      dragAnchor = el;
    });
    el.addEventListener('blur', () => {
      el.dataset.raw = String(el.textContent || '');
      paint(el);
      sync();
    });
    el.addEventListener('input', () => {
      bookmark = null;              // 一旦开始打字，菜单里记下的选区就作废
      el.dataset.raw = String(el.textContent || '');
      const type = mdPrefixType(el.dataset.raw);
      if (type) {
        applyType(el, type === 'hr' ? 'hr' : type, '');
        placeCaret(el);
      }
      el.classList.toggle('is-empty', !String(el.dataset.raw || '').trim());
      sync();
    });
    el.addEventListener('contextmenu', event => {
      clearBlockSelection();
      event.preventDefault();
      el.focus();
      el.dataset.raw = String(el.textContent || '');
      // 菜单一开这一块就失焦、会被重绘，选区得在这之前记下来（加粗 / 斜体 / 行内代码要用）。
      rememberSelection(el);
      formatMenu(el, event);
    });
    el.addEventListener('keydown', event => {
      if (event.isComposing) return;
      bookmark = null;              // 手上有选区就用选区，不留菜单的旧记录
      const mod = event.ctrlKey || event.metaKey;
      if (blockSelection) {
        if (event.key === 'Backspace' || event.key === 'Delete') {
          event.preventDefault();
          deleteSelectedBlocks();
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          clearBlockSelection();
          return;
        }
        if (mod && /^[aA]$/.test(event.key)) {
          event.preventDefault();
          const list = selectableBlocks();
          if (list.length) setBlockSelection(list[0], list[list.length - 1]);
          return;
        }
        if (mod && /^[cCxX]$/.test(event.key)) return;
        if (event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault();
          extendBlockSelection(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        clearBlockSelection();
      } else {
        if (mod && /^[aA]$/.test(event.key)) {
          const list = selectableBlocks();
          if (list.length) {
            event.preventDefault();
            setBlockSelection(list[0], list[list.length - 1]);
            return;
          }
        }
        if (event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          const list = blocks();
          const index = list.indexOf(el);
          const next = list[index + (event.key === 'ArrowDown' ? 1 : -1)];
          const pos = caretOffsets(el);
          const atEdge = pos && pos.start === pos.end
            && (event.key === 'ArrowDown' ? pos.start >= blockValue(el).length : pos.start <= 0);
          if (atEdge && next) {
            event.preventDefault();
            setBlockSelection(event.key === 'ArrowDown' ? el : next, event.key === 'ArrowDown' ? next : el);
            return;
          }
        }
      }
      if (mod && /^[bB]$/.test(event.key)) { event.preventDefault(); wrapInline(el, '**'); return; }
      if (mod && /^[iI]$/.test(event.key)) { event.preventDefault(); wrapInline(el, '*'); return; }
      if (mod && /^[1-6]$/.test(event.key)) {
        event.preventDefault();
        setType(el, 'h' + Number(event.key));
        return;
      }
      if (mod && /^[0)]$/.test(event.key)) { event.preventDefault(); setType(el, 'p'); return; }
      if (event.key === 'Enter' && event.shiftKey) {
        event.preventDefault();
        insertPiece(el, () => ({text: '\n'}));
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        const text = blockValue(el);
        const converted = mdLineType(text);
        if (converted) applyType(el, converted.type, converted.text);
        const type = String(el.dataset.type || 'p');
        if (type === 'li' && !String(text).trim()) { applyType(el, 'p', ''); sync(); placeCaret(el); return; }
        if (type === 'hr') {
          const next = makeBlock('p', '');
          if (el.nextSibling) root.insertBefore(next, el.nextSibling);
          else root.appendChild(next);
          sync();
          placeCaret(next);
          return;
        }
        const next = makeBlock(type === 'li' ? 'li' : 'p', '');
        if (el.nextSibling) root.insertBefore(next, el.nextSibling);
        else root.appendChild(next);
        sync();
        placeCaret(next);
        return;
      }
      if (event.key === 'Backspace' && !String(el.textContent || '')) {
        // 空行退格：只把这一行删掉，光标回到上一行末尾。上一行是什么块还是什么块——
        // 此前会拿「当前空行不是段落」当成「上一行要退化成正文」，于是「- 一条 ↩ ⌫」
        // 之后那一条没了项目符号，连存回去的 Markdown 都少了一个「- 」。规则本身在
        // mdBackspacePlan() 里，纯函数，方便单测。
        const nodes = Array.from(root.querySelectorAll('.md-block'));
        const plan = mdBackspacePlan(nodes.map(node => node.dataset.type || 'p'), nodes.indexOf(el));
        if (!plan) return;
        event.preventDefault();
        plan.remove.forEach(index => nodes[index].remove());
        const previous = plan.focus >= 0 ? nodes[plan.focus] : null;
        if (!previous) {
          // 前面只剩分隔线（一并删掉了）：留一个空段落接着写。
          const fresh = makeBlock('p', '');
          root.insertBefore(fresh, root.firstChild);
          sync();
          placeCaret(fresh);
          return;
        }
        previous.dataset.raw = blockValue(previous);
        previous.textContent = previous.dataset.raw;
        placeCaret(previous, true);
        sync();
      }
    });
    return el;
  };

  const fill = text => {
    while (root.firstChild) root.removeChild(root.firstChild);
    parseMdBlocks(text).forEach(block => {
      if (block.type === 'hr') { root.appendChild(makeBlock('hr', '')); return; }
      root.appendChild(makeBlock(block.type, block.text));
    });
    if (!root.firstChild) root.appendChild(makeBlock('p', ''));
  };

  fill(value);

  root.addEventListener('mousedown', event => {
    if (!event.target || typeof event.target.closest !== 'function') return;
    if (!event.target.closest('.md-block')) clearBlockSelection();
  });
  root.addEventListener('mousemove', event => {
    if (!dragAnchor || !(event.buttons & 1) || typeof event.target?.closest !== 'function') return;
    const target = event.target.closest('.md-block');
    if (!target || !root.contains(target)) return;
    if (target === dragAnchor) {
      if (blockSelection) {
        event.preventDefault();
        clearBlockSelection();
      }
      return;
    }
    event.preventDefault();
    if (!blockSelection || blockSelection.focus !== target) setBlockSelection(dragAnchor, target);
  });
  root.addEventListener('mouseup', () => { dragAnchor = null; });
  root.addEventListener('focusout', event => {
    if (!root.contains(event.relatedTarget)) clearBlockSelection();
  });
  const writeBlockClipboard = event => {
    if (!blockSelection) return false;
    if (event.clipboardData) event.clipboardData.setData('text/plain', selectedMarkdown());
    event.preventDefault();
    return true;
  };
  root.addEventListener('copy', event => { writeBlockClipboard(event); });
  root.addEventListener('cut', event => {
    if (writeBlockClipboard(event)) deleteSelectedBlocks();
  });

  root.reset = text => {
    clearBlockSelection();
    dragAnchor = null;
    lastBlock = null;
    fill(text);
  };
  root.read = () => mdBlocksToText(collect());
  return root;
}

function recordEditor(def, rec, onListChange, onEditorChange) {
  const coll = def.coll;
  rec.elements = rec.elements || [];
  // 旧头像 / 单张 scene 设定图迁入带名称的图库；这里只改图像数据，正文保持原样。
  const imagesBefore = JSON.stringify(rec.images);
  const hadLegacyMedia = !!rec.scene || !!rec.avatar;
  recordImageList(rec);
  if (hadLegacyMedia || JSON.stringify(rec.images) !== imagesBefore) touch(coll);
  const card = h('div', {class:'card record-detail'});
  const tabs = state.ui.recordTabs = state.ui.recordTabs || {};
  const tabKey = coll + ':' + rec.id, active = tabs[tabKey] || 'content';
  const title = h('input', {class:'record-name-input', value:rec.name || '', 'aria-label':i18n.t('common.name'),
    oninput:e => {rec.name=e.target.value; touch(coll); onListChange();}});
  card.appendChild(h('div', {class:'record-detail-head'}, title,
    h('span', {class:'small muted', text:i18n.t('records.autosave_hint')})));
  card.appendChild(h('div', {class:'record-tabs', role:'tablist', 'aria-label':i18n.t('records.editor_tabs')},
    ['content','gallery','relations','more'].map(tab => h('button', {role:'tab', 'aria-selected':String(active === tab), class:active === tab ? 'active' : '',
      text:i18n.t('records.tab_' + tab), onclick:() => {tabs[tabKey]=tab; onEditorChange();}}))));
  const body = h('div', {class:'record-tab-body', role:'tabpanel'}); card.appendChild(body);
  const field = (label, key, rows) => h('div', {class:'field'}, h('label', {text:label}), h(rows ? 'textarea' : 'input', {
    type:rows ? null : 'text', rows:rows || null, value:rec[key] || '', 'aria-label':label,
    oninput:e => {rec[key]=e.target.value; touch(coll); if(rows) autoGrow(e.target);}
  }));
  if (active === 'gallery') body.appendChild(recordGallery(rec, coll));
  else if (active === 'relations') body.appendChild(recordRelations(def,rec,onEditorChange));
  else if (active === 'more') {
    if (rec.source) body.appendChild(h('div', {class:'small muted',text:i18n.t('common.source_prefix',{source:rec.source})}));
    body.appendChild(h('div', {class:'record-more-actions'},
      h('button', {text:i18n.t('records.move'),onclick:()=>moveDialog(coll,[rec.id],()=>{onListChange();onEditorChange();})}),
      h('button', {class:'danger',text:i18n.t('common.delete'),onclick:()=>confirmDialog(
        i18n.t('records.delete_title'),
        i18n.t('common.delete_confirm',{name:recordName(rec)}),
        ()=>{
          const bucket=state.db[coll];
          const index=bucket.items.findIndex(item=>item.id===rec.id);
          bucket.items=bucket.items.filter(item=>item.id!==rec.id);
          closeRecordTab(coll, rec.id);
          touch(coll);onListChange();onEditorChange();
          // 删除可撤销：误删一条设定不该让用户去翻备份。
          toast(i18n.t('records.deleted_toast',{name:recordName(rec)}),'ok',{
            duration:7000,
            action:{label:i18n.t('common.undo'),onClick:()=>{
              bucket.items.splice(Math.max(0,index),0,rec);
              const ui=state.ui[coll]; if(ui)ui.sel=rec.id;
              touch(coll);onListChange();onEditorChange();
            }}
          });
        },
        {confirmLabel:i18n.t('common.delete_named',{name:recordName(rec)}),danger:true}
      )})));
  } else {
    // 设定默认按 Markdown 写：一条设定就是一篇文章，字段树退到折叠区。
    body.appendChild(h('div', { class: 'record-md' },
      h('label', { class: 'record-md-label', text: i18n.t('records.content_md') }),
      markdownEditor({
        value: rec.content || '',
        label: i18n.t('records.content_md'),
        placeholder: i18n.t('records.md_live_placeholder'),
        onChange: text => { rec.content = text; touch(coll); }
      }),
      h('div', { class: 'small muted record-md-hint', text: i18n.t('records.content_md_hint') })));
    body.appendChild(field(i18n.t('records.summary'), 'summary'));
    if (def.tagLabel) body.appendChild(field(def.tagLabel, 'tag'));
    if (def.hasCategory) {
      const categories = recordCategoryNames(state.db[coll]);
      body.appendChild(h('div', {class:'field'}, h('label', {text:i18n.t('common.category')}),
        h('div', {class:'inline'}, h('select', {'aria-label':i18n.t('common.category'), onchange:e => {rec.category=e.target.value; touch(coll); onListChange();}},
          ['',...categories].map(value => h('option', {value,selected:value === (rec.category || ''),text:value || i18n.t('records.uncategorized')}))),
          h('button', {class:'mini',text:i18n.t('records.add_category'),onclick:() => askDialog(i18n.t('records.add_category'),i18n.t('common.name'),'',value => {
            const name=value.trim(); if(!name) return;
            state.db[coll].categories=Array.from(new Set([...categories,name]));rec.category=name;touch(coll);onListChange();onEditorChange();
          })}))));
    }
    if (def.hasSlots) {
      const slots = (state.db[coll] && state.db[coll].slots) || [];
      body.appendChild(h('div', {class:'field'}, h('label', {text:i18n.t('records.slot_label')}),
        h('select', {'aria-label':i18n.t('records.slot_label'), onchange:e=>{rec.slot=e.target.value;touch(coll);}},
          [''].concat(slots).map(value=>h('option',{value,selected:(rec.slot || '')===value,text:value || i18n.t('records.slot_none')})))));
    }
    body.appendChild(field(def.notesLabel || i18n.t('collections.notes'),'notes',4));
  }
  i18n.apply(card);
  return card;
}

// ═══════════════════════════════════════════
// 指针列表（背包 / 穿戴 / 成员）
// ═══════════════════════════════════════════
function pointerList(rec, listKey, coll, targetColl, idKey, onChange, opts) {
  opts = opts || {};
  const box = h('div');
  const draw = () => {
    clear(box);
    const entries = rec[listKey] = rec[listKey] || [];
    if (!entries.length) box.appendChild(h('div', { class: 'muted small', text: i18n.t('common.empty_paren') }));
    entries.forEach((entry, idx) => {
      const target = findById(targetColl, entry[idKey]);
      const row = h('div', { class: 'inline', style: { marginBottom: '6px' } });
      row.appendChild(h('span', { class: 'tag', text: target ? recordName(target) : i18n.t('records.broken_pointer') }));
      if (opts.qty) {
        row.appendChild(h('input', {
          type: 'number', value: entry.qty == null ? 1 : entry.qty, style: { width: '72px' }, title: i18n.t('records.qty'),
          oninput: e => { entry.qty = e.target.value === '' ? 1 : Number(e.target.value); touch(coll); }
        }));
      }
      row.appendChild(h('input', {
        type: 'text', value: entry.note || '', placeholder: i18n.t('common.note'), style: { flex: '1' },
        oninput: e => { entry.note = e.target.value; touch(coll); }
      }));
      row.appendChild(h('button', {
        class: 'ghost mini', text: '✕',
        onclick: () => { entries.splice(idx, 1); touch(coll); draw(); if (onChange) onChange(); }
      }));
      box.appendChild(row);
    });
    box.appendChild(h('button', {
      class: 'mini', text: i18n.t('records.add_from', { list: opts.pickLabel || i18n.t('common.list') }),
      onclick: () => {
        const options = collItems(targetColl).map(t => ({ value: t.id, label: recordName(t), meta: t.category || '' }));
        if (!options.length) { toast(i18n.t('records.target_empty'), 'err'); return; }
        pickDialog(i18n.t('records.pick_title'), options, id => {
          const entry = { note: '' };
          entry[idKey] = id;
          if (opts.qty) entry.qty = 1;
          entries.push(entry);
          touch(coll); draw(); if (onChange) onChange();
        });
      }
    }));
  };
  draw();
  return box;
}

// ═══════════════════════════════════════════
// 导入 / 导出
// ═══════════════════════════════════════════
function importPanel(defaultKind, opts) {
  opts = opts || {};
  const labels = {
    md: i18n.t('records.md_to_current'),
    json: i18n.t('records.json_to_current')
  };
  const kinds = (opts.kinds || [defaultKind || 'json']).map(id => ({ id, label: labels[id] || id }));
  const target = opts.target || 'other';
  const kindSel = h('select', { onchange: () => drawSources() },
    kinds.map(k => h('option', {
      value: k.id, selected: k.id === (defaultKind || kinds[0].id), text: k.label
    })));
  const sourceSel = h('select');

  const drawSources = () => {
    const kind = kindSel.value;
    const sources = (state.sources || []).filter(s => {
      const path = String(s.path || '').toLowerCase();
      if (kind === 'md') return /\.(md|txt)$/i.test(path);
      if (kind === 'json') return path.endsWith('.json');
      return true;
    });
    clear(sourceSel);
    if (!sources.length) {
      sourceSel.appendChild(h('option', { value: '', text: i18n.t('records.no_import_files', { path: state.paths.import || '' }) }));
    } else {
      sources.forEach(s => sourceSel.appendChild(h('option', {
        value: s.path, text: s.path + '（' + Math.max(1, Math.round((s.size || 0) / 1024)) + ' KB）'
      })));
    }
  };
  drawSources();
  refreshWorkspaceFiles().then(drawSources).catch(error => toast(error.message,'err'));

  const btn = h('button', { class: 'primary', text: i18n.t('common.import') });
  btn.onclick = async () => {
    if (!sourceSel.value) { toast(i18n.t('records.choose_file_first'), 'err'); return; }
    btn.disabled = true;
    status(i18n.t('common.importing'), 'busy');
    try {
      await flushPendingSaves();
      const res = await api('/api/import', {
        method: 'POST',
        body: { kind: kindSel.value, source: sourceSel.value, target, novel_id:state.activeNovelId }
      });
      setDb(res.collections);
      if (opts.onSuccess) opts.onSuccess();
      toast(res.message, 'ok');
      status(i18n.t('records.import_done'), 'ok');
      renderNav(); renderMain();
    } catch (e) {
      toast(i18n.t('records.import_failed_reason', { reason: e.message }), 'err');
      status(i18n.t('records.import_failed'), 'err');
    } finally { btn.disabled = false; }
  };

  if (opts.compact) {
    const input=h('input',{type:'file',accept:target==='other'?'.json,.md,.txt':'.json',hidden:true,onchange:async e=>{
      const file=e.target.files?.[0];if(!file)return;
      const novel=state.activeNovelId;
      try {
        if(!/\.(md|txt|json)$/i.test(file.name))throw new Error(i18n.t('errors.import_extension'));
        const kind=/\.(md|txt)$/i.test(file.name)?'md':'json';
        if(!kinds.some(option=>option.id===kind))return;
        const content=(await file.text()).replace(/^\uFEFF/,'');
        if(novel!==state.activeNovelId)return;
        const res=await api('/api/io/save',{method:'POST',body:{directory:'import',novel_id:novel,filename:newId('import')+'_'+file.name.replace(/[\\/:]/g,'_'),content}});
        if(novel!==state.activeNovelId)return;
        await refreshWorkspaceFiles();
        if(novel!==state.activeNovelId)return;
        kindSel.value=kind; drawSources(); sourceSel.value=res.path;
      }catch(error){toast(error.message,'err');}
    }});
    return h('div',{class:'settings-import-fields'},input,
      h('div',{class:'field'},h('label',{text:i18n.t('records.import_format')}),kindSel),
      h('div',{class:'field'},h('label',{text:i18n.t('records.import_source')}),sourceSel),
      h('div',{class:'inline'},h('button',{text:i18n.t('records.pick_import_file'),onclick:()=>input.click()}),btn));
  }

  return h('details', { class: 'card' },
    h('summary', null, i18n.t('records.import_panel_title', { title: opts.title || i18n.t('common.import'), path: state.paths.import || '' })),
    h('div', { class: 'field', style: { marginTop: '10px' } },
      kindSel,
      sourceSel),
    h('div', { class: 'inline', style: { marginTop: '8px' } }, btn),
    h('div', { class: 'small muted', style: { marginTop: '8px' } },
      target === 'worldmap'
        ? i18n.t('records.map_json_hint')
        : i18n.t('records.json_format_hint')));
}

function exportButtons(coll) {
  return h('div', { class: 'inline' },
    h('button', {
      text: i18n.t('records.export_json'),
      title: i18n.t('records.export_json_title'),
      onclick: async () => {
        try {
          await flushPendingSaves();
          const res = await api('/api/export', { method: 'POST', body: { collection: coll, format: 'json' } });
          await refreshWorkspaceFiles();
          toast(i18n.t('common.exported_to', { path: res.rel }), 'ok');
        } catch (e) { toast(i18n.t('common.export_failed_reason', { reason: e.message }), 'err'); }
      }
    }),
    h('button', {
      text: i18n.t('records.export_txt'),
      onclick: async () => {
        try {
          await flushPendingSaves();
          const res = await api('/api/export', { method: 'POST', body: { collection: coll, format: 'txt' } });
          await refreshWorkspaceFiles();
          toast(i18n.t('common.exported_to', { path: res.rel }), 'ok');
        } catch (e) { toast(i18n.t('common.export_failed_reason', { reason: e.message }), 'err'); }
      }
    }));
}

function moveBar(coll, key) {
  return h('div', { class: 'card' },
    h('h2', null, i18n.t('records.tidy_title'),
      h('span', { class: 'hint', text: i18n.t('records.tidy_hint') })),
    h('div', { class: 'inline' },
      h('button', {
        class: 'primary', text: i18n.t('records.move_selected'),
        onclick: () => {
          const ids = Array.from(state.sel[key] || []);
          if (!ids.length) { toast(i18n.t('records.select_first'), 'err'); return; }
          moveDialog(coll, ids, () => { state.sel[key].clear(); renderMain(); });
        }
      }),
      h('button', {
        text: i18n.t('records.select_all'),
        onclick: () => { collItems('other').forEach(r => state.sel[key].add(r.id)); renderMain(); }
      }),
      h('button', { text: i18n.t('records.clear_selection'), onclick: () => { state.sel[key].clear(); renderMain(); } })));
}

function moveDialog(fromColl, ids, done) {
  const builtins = [
    ['characters', i18n.t('nav.characters')], ['factions', i18n.t('nav.factions')], ['items', i18n.t('nav.items')],
    ['other', i18n.t('nav.other')]
  ].filter(t => t[0] !== fromColl);
  const custom = sectionDefs().map(sec => ['section_' + sec.key, i18n.t('records.custom_prefix', { label: sec.label || sec.key })]);
  const targets = builtins.concat(custom);
  const keepBox = h('input', { type: 'checkbox' });
  const body = h('div', null,
    h('div', { class: 'small muted', text: i18n.t('records.move_desc', { count: ids.length }) }),
    h('label', { class: 'check', style: { marginTop: '8px' } }, keepBox, i18n.t('records.keep_original')));
  const foot = targets.map(t => h('button', {
    text: t[1], dataset: { noclose: '1' },
    onclick: async () => {
      try {
        const res = await api('/api/move', { method: 'POST', body: { from: fromColl, to: t[0], ids, keep: keepBox.checked } });
        setDb(res.collections);
        toast(res.message, 'ok');
        m.close();
        renderNav();
        if (done) done(); else renderMain();
      } catch (e) { toast(i18n.t('records.move_failed_reason', { reason: e.message }), 'err'); }
    }
  }));
  foot.unshift(h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() }));
  const m = modal(i18n.t('records.move'), body, foot);
}

// ═══════════════════════════════════════════
// AI 设定生成
// ═══════════════════════════════════════════
// 最近一次生成结果（含 batch_id）：离开页面前提供"撤销本次生成"。
let lastAiBatch = null;

function aiTargetLabel(target) {
  return settingLabel(target, (defFor(target) || {}).label || target);
}

function aiSettingGenButton(def) {
  return h('button', {
    text: i18n.t('setting_gen.button'),
    title: i18n.t('setting_gen.notice'),
    onclick: () => aiSettingGenDialog(def)
  });
}

function showAiSettingGenResult(batch) {
  const body = h('div', { class: 'setting-gen-result' });
  const summary = batch.summary || {};
  body.appendChild(h('p', { text: i18n.t('setting_gen.added', { added: summary.added || 0, skipped: summary.skipped || 0 }) }));
  const itemRow = (item, note) => h('div', { class: 'gen-item' },
    h('span', { class: 'gen-item-name',
      text: (item.target ? aiTargetLabel(item.target) + ' · ' : '') + (item.name || i18n.t('setting_gen.unnamed_item')) }),
    note ? h('span', { class: 'small muted', text: ' —— ' + note }) : null);
  const reasonLabels = {
    duplicate: () => i18n.t('setting_gen.reason_duplicate'),
    unknown_target: () => i18n.t('setting_gen.reason_unknown'),
    disabled: () => i18n.t('setting_gen.reason_disabled'),
    invalid: () => i18n.t('setting_gen.reason_invalid'),
    empty: () => i18n.t('setting_gen.reason_empty'),
    overflow: () => i18n.t('setting_gen.reason_overflow')
  };
  const addedItems = summary.added_items || [];
  if (addedItems.length) {
    body.appendChild(h('p', { class: 'gen-section', text: i18n.t('setting_gen.added_section') }));
    addedItems.forEach(item => body.appendChild(itemRow(item,
      item.dropped_fields ? i18n.t('setting_gen.field_drops', { n: item.dropped_fields }) : '')));
  }
  const droppedItems = summary.dropped_items || [];
  if (droppedItems.length) {
    body.appendChild(h('p', { class: 'gen-section', text: i18n.t('setting_gen.dropped_section') }));
    droppedItems.forEach(item => body.appendChild(itemRow(item,
      (reasonLabels[item.reason] || reasonLabels.empty)())));
  }
  const undoLine = h('p', { class: 'small', style: { color: 'var(--ok, #2e7d32)' } });
  body.appendChild(undoLine);
  const undoBtn = h('button', {
    text: i18n.t('setting_gen.undo'), dataset: { noclose: '1' },
    onclick: async () => {
      undoBtn.disabled = true;
      try {
        const res = await api('/api/ai/setting-gen/undo', { method: 'POST', body: {} });
        setDb(res.collections);
        renderNav(); renderMain();
        lastAiBatch = null;
        undoBtn.remove();
        undoLine.textContent = i18n.t('setting_gen.undo_done', { removed: res.removed || 0, kept: res.kept || 0 });
        i18n.apply(undoLine);
      } catch (e) {
        undoBtn.disabled = false;
        toast(i18n.t('setting_gen.undo_failed_reason', { reason: e.message }), 'err');
      }
    }
  });
  const m = modal(i18n.t('setting_gen.result_title'), body, [
    h('button', { text: i18n.t('common.close') }),
    undoBtn
  ]);
  m.dlg.classList.add('setting-gen-result');
}

function aiSettingGenDialog(def) {
  const textarea = h('textarea', {
    id: 'setting-gen-source', rows: 10,
    'aria-label': i18n.t('setting_gen.source_label'),
    placeholder: i18n.t('setting_gen.placeholder'),
    oninput: e => autoGrow(e.target)
  });
  const fileSel = h('select');
  const loadedLine = h('div', { class: 'small muted', style: { marginTop: '6px' }, hidden: true });
  const drawSources = () => {
    const files = (state.sources || []).filter(s => /\.(txt|md)$/i.test(String(s.path || '')));
    clear(fileSel);
    if (!files.length) {
      fileSel.appendChild(h('option', { value: '', text: i18n.t('setting_gen.no_text_files', { path: state.paths.import || '' }) }));
    } else {
      files.forEach(s => fileSel.appendChild(h('option', { value: s.path, text: s.path })));
    }
  };
  drawSources();
  refreshWorkspaceFiles().then(drawSources).catch(error => toast(error.message,'err'));
  const readBtn = h('button', { text: i18n.t('setting_gen.file_read') });
  readBtn.onclick = async () => {
    if (!fileSel.value) { toast(i18n.t('records.choose_file_first'), 'err'); return; }
    readBtn.disabled = true;
    try {
      const res = await api('/api/file?' + new URLSearchParams({ path: fileSel.value }));
      textarea.value = res.content || '';
      autoGrow(textarea);
      loadedLine.hidden = false;
      loadedLine.textContent = i18n.t('setting_gen.loaded', { path: res.path || fileSel.value });
    } catch (e) {
      toast(i18n.t('setting_gen.load_failed_reason', { reason: e.message }), 'err');
    } finally { readBtn.disabled = false; }
  };

  let token = 0;   // 取消后忽略迟到的结果
  let controller = null;
  const dialog = modal(i18n.t('setting_gen.title'), h('div', { class: 'setting-gen-form' },
    h('p', { class: 'small muted', text: i18n.t('setting_gen.notice') }),
    h('div', { class: 'field' }, h('label', { for: 'setting-gen-source', text: i18n.t('setting_gen.source_label') }), textarea),
    h('div', { class: 'inline', style: { marginTop: '8px' } },
      h('label', { class: 'small muted', text: i18n.t('setting_gen.file_label') }), fileSel, readBtn),
    loadedLine), [
    h('button', {
      text: i18n.t('common.cancel'),
      onclick: () => { token += 1; if (controller) controller.abort(); dialog.close(); }
    }),
    h('button', { class: 'primary', text: i18n.t('setting_gen.start'), dataset: { noclose: '1' },
      onclick: () => startGen() })
  ]);
  dialog.dlg.classList.add('setting-gen-form');
  textarea.focus();
  const buttons = dialog.dlg.querySelectorAll('.dlg-foot button');
  const cancelBtn = buttons[0], startBtn = buttons[1];

  async function startGen() {
    const text = textarea.value.trim();
    if (!text) { toast(i18n.t('errors.setting_gen_empty'), 'err'); textarea.focus(); return; }
    const myToken = ++token;
    startBtn.disabled = true;
    cancelBtn.textContent = i18n.t('setting_gen.cancel_wait');
    status(i18n.t('setting_gen.busy'), 'busy');
    controller = new AbortController();
    try {
      // 先落盘防抖中的编辑，避免旧集合覆盖服务端刚写入的生成结果。
      await flushPendingSaves();
      const res = await api('/api/ai/setting-gen', { method: 'POST', body: { text }, signal: controller.signal });
      if (token !== myToken) return;
      dialog.close();
      setDb(res.collections);
      renderNav(); renderMain();
      lastAiBatch = res;
      showAiSettingGenResult(res);
    } catch (e) {
      if (token !== myToken || (e && e.name === 'AbortError')) return;
      status(i18n.t('common.save_failed'), 'err');
      toast(i18n.t('setting_gen.failed_reason', { reason: e.message }), 'err');
    } finally {
      if (token === myToken) {
        startBtn.disabled = false;
        cancelBtn.textContent = i18n.t('common.cancel');
        status('', '');
        controller = null;
      }
    }
  }
}
