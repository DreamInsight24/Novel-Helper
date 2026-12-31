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

/* NovelHelper —— 元素模板 / 提示词 / 模型设置 */
'use strict';

// ═══════════════════════════════════════════
// 元素模板
// ═══════════════════════════════════════════
/** Compatibility route: template editing now belongs to each setting's management page. */
function viewElements(main) {
  state.view = 'sections';
  const entry = settingEntries(true).find(item => item.coll === state.ui.elements?.key)
    || settingEntries(true).find(item => item.coll && item.coll !== 'worldmap');
  state.ui.settingEditor = entry?.id || null;
  viewSections(main);
}

function settingMetadataEditor(main, entry, settings) {
  const prefs = entry.section || ((settings.builtins = settings.builtins || {})[entry.id]
    = settings.builtins[entry.id] || {});
  const hasTemplate = !!entry.coll && entry.coll !== 'worldmap';
  const schema = state.db.schema = state.db.schema || {};
  const template = hasTemplate ? (schema[entry.coll] = schema[entry.coll] || {label:entry.label,elements:[]}) : null;
  if (template) template.elements = template.elements || [];
  const back = () => {state.ui.settingEditor=null; go('sections');};
  main.appendChild(h('div',{class:'settings-breadcrumb'},
    h('button',{class:'ghost mini settings-back',text:i18n.t('sections.back_management'),
      onclick:back}),
    h('span',{class:'small muted',text:i18n.t('sections.breadcrumb',{name:entry.label})})));
  main.appendChild(pageHead(i18n.t('sections.edit_named',{name:entry.label}), '',
    h('div',{class:'inline'},guidanceButton(i18n.t('sections.metadata_title'),i18n.t('sections.metadata_help')))));
  const name = h('input',{type:'text',value:entry.label,id:'setting-edit-name',
    oninput:e=>{
      const label=e.target.value.trim(); if(!label)return;
      prefs.label=label; if(template){template.label=label;touch('schema',true);} touch('sections',true);renderNav();
    },onblur:e=>{if(!e.target.value.trim())e.target.value=prefs.label || entry.label;}});
  const desc = h('textarea',{rows:2,value:entry.desc,id:'setting-edit-desc',
    oninput:e=>{prefs.desc=e.target.value;touch('sections',true);}});
  main.appendChild(h('div',{class:'card setting-metadata-basics'},
    h('div',{class:'small muted',text:i18n.t('records.autosave_hint')}),
    h('div',{class:'field'},h('label',{for:'setting-edit-name',text:i18n.t('common.name')}),name),
    h('div',{class:'field'},h('label',{for:'setting-edit-desc',text:i18n.t('sections.desc_label')}),desc)));
  if(template){
    const tools=h('div',{class:'record-section-head'},
      h('h2',{text:i18n.t('sections.metadata_title')}),
      h('div',{class:'inline'},h('button',{text:i18n.t('elements.apply_to_all'),onclick:()=>{
        const items=collItems(entry.coll);
        if(!items.length){toast(i18n.t('elements.no_records'),'err');return;}
        confirmDialog(i18n.t('elements.apply_to_all'),i18n.t('elements.apply_confirm',{collection:entry.label,count:items.length}),()=>{
          let added=0;
          items.forEach(rec=>{rec.elements=rec.elements || [];added+=applyPreset(rec.elements,template.elements);});
          touch(entry.coll);toast(i18n.t('elements.applied_count',{count:added}),'ok');
        });
      }}),h('button',{text:i18n.t('elements.export_json'),onclick:async()=>{
        try{
          await saveNow('schema');
          const res=await api('/api/io/export',{method:'POST',body:{
            directory:'export',novel_id:state.activeNovelId,filename:'schema_'+entry.coll+'.json',content:JSON.stringify(template,null,2)
          }});
          toast(i18n.t('common.exported_to',{path:res.path}),'ok');
        }catch(error){toast(error.message,'err');}
      }})));
    main.appendChild(h('div',{class:'card setting-metadata-fields'},tools,
      elementTree(template.elements,'schema',{hideValues:true,compact:true})));
  }
  if(!entry.builtin && entry.id!=='section_world') main.appendChild(h('button',{
    class:'danger',text:i18n.t('sections.delete'),onclick:()=>confirmDialog(i18n.t('sections.delete'),
      i18n.t('sections.delete_confirm',{label:prefs.label || entry.label,key:entry.section.key}),()=>{
        settings.items=settings.items.filter(sec=>sec!==entry.section);
        settings.order=(settings.order || []).filter(id=>id!==entry.id);touch('sections');back();
      })}));
}

// ═══════════════════════════════════════════
// 提示词
// ═══════════════════════════════════════════

// ═══════════════════════════════════════════
// 设定栏目（自定义分类）
// ═══════════════════════════════════════════
/** Move a card relative to a drop target, preserving every other section's order. */
function reorderSettingIds(ids, source, target, after) {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return ids.slice();
  const next = ids.filter(id => id !== source);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, source);
  return next;
}

function viewSections(main) {
  const settings = state.db.sections = state.db.sections || { items: [] };
  settings.items = settings.items || [];
  const entries = settingEntries(true);
  const editing=entries.find(entry=>entry.id===state.ui.settingEditor);
  if(editing){settingMetadataEditor(main,editing,settings);return;}

  const edit = entry => {
    if (entry.section) return entry.section;
    settings.builtins = settings.builtins || {};
    return settings.builtins[entry.id] = settings.builtins[entry.id] || {};
  };
  const refresh = () => { touch('sections'); renderNav(); renderMain(); };
  let opening = false;
  const open = async entry => {
    if (opening) return;
    opening = true;
    try {
      edit(entry).on = true;
      touch('sections');
      await flushPendingSaves();
      await refreshFiles();
      state.ui.navCollapsed.settings = false;
      go(entry.id);
    } catch (e) { toast(e.message, 'err'); }
    finally { opening = false; }
  };
  const showEditor = entry => { state.ui.settingEditor=entry.id; state.ui.elemMode='tree'; renderMain(); };
  main.appendChild(pageHead(i18n.t('nav.sections'), '',
    h('div', { class: 'inline' },
      guidanceButton(i18n.t('nav.sections'),i18n.t('sections.guidance')),
      h('button',{text:i18n.t('sections.import_settings'),onclick:showSettingImport}),
      h('button', { class: 'primary', text: i18n.t('sections.add'), onclick: () => {
        askDialog(i18n.t('sections.add'), i18n.t('sections.name_prompt'), '', value => {
          const label = value.trim();
          if (!label) return;
          let key;
          do { key = 'sec_' + Math.random().toString(36).slice(2, 10); }
          while (settings.items.some(sec => sec.key === key));
          settings.items.push({ key, label, desc: '', on: true });
          // Explicit order makes the new section land immediately before
          // "Other settings" instead of at the end of an unrelated block.
          const order = settingEntries(true).map(entry => entry.id)
            .filter(id => id !== 'section_' + key);
          const otherIndex = order.indexOf('other');
          order.splice(otherIndex < 0 ? order.length : otherIndex, 0, 'section_' + key);
          settings.order = order;
          refresh();
        });
      }}))));
  main.appendChild(h('p', { class: 'sr-only', id: 'setting-card-help', text: i18n.t('sections.card_hint') }));

  const list = h('div', { class: 'setting-management' });
  let draggedId = null;
  let suppressClick = false;
  const clearDropMarks = () => list.querySelectorAll('.drop-before, .drop-after')
    .forEach(card => card.classList.remove('drop-before', 'drop-after'));
  const reorder = (source, target, after) => {
    if (entries.find(entry => entry.id === source)?.on !== entries.find(entry => entry.id === target)?.on) return;
    const previous = entries.map(item => item.id);
    const next = reorderSettingIds(previous, source, target, after);
    if (next.every((id, index) => id === previous[index])) return;
    settings.order = next;
    refresh();
    document.getElementById('setting-card-' + source)?.focus({ preventScroll: true });
  };
  entries.forEach((entry, index) => {
    const count = entry.coll && entry.coll !== 'worldmap' ? collItems(entry.coll).length : null;
    const card = h('article', {
      id: 'setting-card-' + entry.id,
      class: 'card setting-card' + (entry.on ? '' : ' setting-card-hidden'),
      tabindex: '0', role: 'group', draggable: 'true',
      'aria-label': i18n.t('sections.open_named', { name: entry.label }),
      'aria-describedby': 'setting-card-help', 'aria-keyshortcuts': 'Alt+ArrowLeft Alt+ArrowRight',
      onpointerdown: () => { if (!draggedId) suppressClick = false; },
      onclick: () => { if (!suppressClick) open(entry); },
      onkeydown: e => {
        if (e.target !== e.currentTarget) return;
        if (e.altKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          const delta = e.key === 'ArrowLeft' ? -1 : 1;
          const target = entries[index + delta];
          if (target) reorder(entry.id, target.id, delta > 0);
        } else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(entry); }
      },
      ondragstart: e => {
        if (opening || e.target.closest('.setting-card-controls')) { e.preventDefault(); return; }
        draggedId = entry.id; suppressClick = true;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', entry.id);
        card.classList.add('dragging');
      },
      ondragover: e => {
        if (!draggedId || draggedId === entry.id || entries.find(item => item.id === draggedId)?.on !== entry.on) return;
        e.preventDefault(); e.dataTransfer.dropEffect = 'move';
        clearDropMarks();
        const bounds = card.getBoundingClientRect();
        card.classList.add(e.clientX >= bounds.left + bounds.width / 2 ? 'drop-after' : 'drop-before');
      },
      ondragleave: e => {
        if (!card.contains(e.relatedTarget)) card.classList.remove('drop-before', 'drop-after');
      },
      ondrop: e => {
        if (!draggedId) return;
        e.preventDefault(); e.stopPropagation();
        const source = draggedId;
        const after = card.classList.contains('drop-after');
        draggedId = null; clearDropMarks();
        list.querySelectorAll('.dragging').forEach(node => node.classList.remove('dragging'));
        reorder(source, entry.id, after);
      },
      ondragend: () => {
        draggedId = null; clearDropMarks(); card.classList.remove('dragging');
      }
    });
    card.appendChild(h('div', { class: 'setting-card-top' },
      h('span', { class: 'setting-card-drag', text: '⠿', title: i18n.t('sections.drag_hint'), 'aria-hidden': 'true' }),
      count === null ? null : h('span', { class: 'small muted', text: i18n.t('records.total', { count }) })));
    if (entry.parent) card.appendChild(h('div', { class: 'setting-card-parent',
      text: i18n.t('sections.child_of', { name: settingLabel(entry.parent, entry.parent) }) }));
    card.appendChild(h('h2', { class: 'setting-card-name', text: entry.label }));
    card.appendChild(h('p', { class: 'setting-card-description' + (entry.desc ? '' : ' muted'),
      text: entry.desc || i18n.t('sections.no_description') }));
    card.appendChild(h('div', { class: 'setting-card-controls',
      onclick: e => e.stopPropagation() },
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', checked: entry.on, 'aria-label': i18n.t('sections.show_named', { name: entry.label }),
        onchange: async e => {
          edit(entry).on = e.target.checked;
          touch('sections');
          try {
            await flushPendingSaves(); await refreshFiles(); renderNav(); renderMain();
          } catch (error) { toast(error.message, 'err'); }
        }
      }), i18n.t('sections.show_in_nav')),
      h('button', { class: 'mini', text: i18n.t('sections.edit_action'),
        'aria-label': i18n.t('sections.edit_named', { name: entry.label }), onclick: () => showEditor(entry) })));
    list.appendChild(card);
  });
  main.appendChild(list);

}

// ═══════════════════════════════════════════
// 模式管理
// ═══════════════════════════════════════════
function providerById(id) {
  return (state.providers || []).find(p => p.id === id) ||
    (state.providers || [])[(state.providers || []).length - 1] || null;
}

function sameProviderUrl(left, right) {
  const a = String(left || '').replace(/\/+$/, '');
  const b = String(right || '').replace(/\/+$/, '');
  return !!a && !!b && (a === b || a === b + '/v1' || b === a + '/v1');
}

function apiCfg() {
  const cfg = state.db.config = state.db.config || {};
  cfg.api = cfg.api || {};
  return cfg.api;
}

function currentModels() {
  const api = apiCfg();
  let models = (api.models || []).slice();
  if (!models.length) {
    const preset = providerById(api.provider);
    models = (preset && preset.models) || [];
  }
  return models;
}

function defaultModelName() {
  const api = apiCfg();
  return api.default_model || currentModels()[0] || '';
}

function effortChoices() {
  return state.efforts && state.efforts.length
    ? state.efforts
    : ['none', 'low', 'medium', 'high', 'max'];
}

// 模型不在配置里选：统一在 AI 工作站的输入栏右侧（见 workstation.js wsModelMenu）。

function validPortNumber(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  return number >= 1 && number <= 65535 ? number : null;
}

function ensureApiProfiles(cfg) {
  cfg.api = cfg.api || {};
  cfg.server = cfg.server || {};
  cfg.server.host = cfg.server.host || '127.0.0.1';
  cfg.server.port_mode = cfg.server.port_mode === 'fixed' ? 'fixed' : 'auto';
  if (cfg.server.port_mode === 'auto') {
    delete cfg.server.port;
  } else {
    const port = validPortNumber(cfg.server.port);
    if (port !== null) cfg.server.port = port;
  }
  cfg.onboarding = cfg.onboarding || { done: false, version: 1 };
  cfg.api.profiles = cfg.api.profiles || {};
  cfg.api.provider = cfg.api.provider || 'deepseek';
  const preset = providerById(cfg.api.provider) || { base_url: '', models: [], default_model: '', default_effort: 'medium' };
  cfg.api.base_url = cfg.api.base_url != null ? cfg.api.base_url : (preset.base_url || '');
  cfg.api.models = (cfg.api.models && cfg.api.models.length) ? cfg.api.models : (preset.models || []).slice();
  cfg.api.default_model = cfg.api.default_model || preset.default_model || cfg.api.models[0] || '';
  if (cfg.api.models.length && !cfg.api.models.includes(cfg.api.default_model)) {
    cfg.api.default_model = cfg.api.models[0];
  }
  cfg.api.default_effort = cfg.api.default_effort || preset.default_effort || 'medium';
  cfg.api.max_tokens_field = cfg.api.max_tokens_field || preset.max_tokens_field || 'max_tokens';
  cfg.writing = cfg.writing || {};
  cfg.paths = cfg.paths || {};
  cfg.paths.log_dir = cfg.paths.log_dir || '../log';
}

function saveProviderProfile(cfg, providerId) {
  if (!providerId) return;
  const api = cfg.api;
  cfg.api.profiles[providerId] = {
    base_url: api.base_url || '',
    api_key: api.api_key || '',
    models: (api.models || []).slice(),
    default_model: api.default_model || '',
    default_effort: api.default_effort || 'medium',
    max_tokens_field: api.max_tokens_field || 'max_tokens'
  };
}

function loadProviderProfile(cfg, providerId) {
  const preset = providerById(providerId) || { base_url: '', models: [], default_model: '', default_effort: 'medium' };
  const saved = cfg.api.profiles[providerId] || {};
  cfg.api.base_url = saved.base_url != null ? saved.base_url : (preset.base_url || '');
  cfg.api.api_key = saved.api_key != null ? saved.api_key : '';
  cfg.api.models = (saved.models || preset.models || []).slice();
  cfg.api.default_model = saved.default_model || preset.default_model || cfg.api.models[0] || '';
  if (cfg.api.models.length && !cfg.api.models.includes(cfg.api.default_model)) {
    cfg.api.default_model = cfg.api.models[0];
  }
  cfg.api.default_effort = saved.default_effort || preset.default_effort || 'medium';
  cfg.api.max_tokens_field = saved.max_tokens_field || preset.max_tokens_field || 'max_tokens';
}

// ═══════════════════════════════════════════
// 设置：弹窗 + 分类（不再占用右侧主区）
// ═══════════════════════════════════════════
/* 设置原来是一个右侧页面：点齿轮会把当前页面换掉，关掉还得再切回来。
   现在改成弹窗：左侧分类、右侧内容，关掉之后原先那一页原封不动留在原地。
   分类是纯数据——加一个分类 = settingsTabs() 里加一行 + 一个 settingsPaneXxx()；
   每个 pane 只往右侧面板里塞卡片，需要重画自己这一段时调用传进来的 refresh()。 */
const SETTINGS_ICONS = {
  // 半明半暗的圆：一眼看出是「主题 / 外观」。
  appearance: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18',
  api: 'M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8zM12 16v5',
  models: 'M12 3l8 4.5v9L12 21 4 16.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9',
  app: 'M4 5h16v14H4zM4 9.5h16',
  about: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v6M12 7.5v.2'
};

/** 设置分类。顺序按查找习惯排：外观（看得见的先改）→ 接口 → 模型 → 应用 → 关于。 */
function settingsTabs() {
  return [
    { id: 'appearance', label: i18n.t('settings.tab_appearance'), icon: SETTINGS_ICONS.appearance, build: settingsPaneAppearance },
    { id: 'api', label: i18n.t('settings.tab_api'), icon: SETTINGS_ICONS.api, build: settingsPaneApi },
    { id: 'models', label: i18n.t('settings.tab_models'), icon: SETTINGS_ICONS.models, build: settingsPaneModels },
    { id: 'app', label: i18n.t('settings.tab_app'), icon: SETTINGS_ICONS.app, build: settingsPaneApp },
    { id: 'about', label: i18n.t('settings.tab_about'), icon: SETTINGS_ICONS.about, build: settingsPaneAbout }
  ];
}

/** 一处算好接口面板要用的判断：预设、是否自定义 URL、Key 是否可以留空。 */
function settingsContext() {
  const cfg = state.db.config = state.db.config || {};
  ensureApiProfiles(cfg);
  const api = cfg.api;
  const preset = providerById(api.provider) || { label: i18n.t('settings.custom_preset'), base_url: '', models: [] };
  const host = (() => {
    try { return new URL(api.base_url || preset.base_url || '').hostname.toLowerCase(); }
    catch (e) { return ''; }
  })();
  return {
    cfg, api, preset,
    customUrl: !preset || preset.id === 'custom' ||
      (api.base_url && preset.base_url && !sameProviderUrl(api.base_url, preset.base_url)),
    keyOptional: preset.generic || preset.id === 'custom' ||
      ['127.0.0.1', 'localhost', '::1'].includes(host)
  };
}

/** 界面偏好（主题 / 栏宽）都写进全局配置的 appearance：改完立即生效，随后自动保存。 */
function commitAppearance(key, value) {
  (state.db.config.appearance = state.db.config.appearance || {})[key] = value;
  applyAppearance();
  touch('config');
}

/**
 * 设置弹窗。`tab` 指定打开哪一类（默认回到上次看的那一类）。
 * 改动一律走既有的自动保存（touch('config')），所以底部只有「关闭」——
 * 关掉弹窗不会丢改动，也不会把主区切走。
 */
function openSettingsDialog(tab) {
  const tabs = settingsTabs();
  const remembered = typeof tab === 'string' ? tab : state.ui.settingsTab;
  let current = tabs.some(item => item.id === remembered) ? remembered : tabs[0].id;
  state.ui.settingsTab = current;

  const nav = h('div', { class: 'settings-nav', role: 'tablist', 'aria-orientation': 'vertical',
    'aria-label': i18n.t('settings.open') });
  const pane = h('div', { class: 'settings-pane', role: 'tabpanel', id: 'settings-pane', tabindex: '0' });
  const buttons = new Map();
  let dialog = null;

  // 只重画右侧：换分类、改完需要刷新字段（比如换提供商、换端口模式）都走这里。
  const paint = () => {
    const item = tabs.find(entry => entry.id === current) || tabs[0];
    buttons.forEach((button, id) => {
      const active = id === item.id;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      // roving tabindex：整个分类列表在 Tab 顺序里只占一格。
      button.tabIndex = active ? 0 : -1;
    });
    pane.setAttribute('aria-labelledby', 'settings-tab-' + item.id);
    clear(pane);
    item.build(pane, paint);
    i18n.apply(pane);
    pane.scrollTop = 0;
  };
  const select = id => {
    current = state.ui.settingsTab = id;
    paint();
    buttons.get(id)?.focus({ preventScroll: true });
  };

  tabs.forEach((item, index) => {
    const button = h('button', {
      type: 'button', id: 'settings-tab-' + item.id, class: 'settings-tab', role: 'tab',
      'aria-selected': 'false', 'aria-controls': 'settings-pane',
      onclick: () => select(item.id),
      // 上下键在分类之间走，Home / End 跳到首尾；左右键沿用浏览器的默认行为。
      onkeydown: event => {
        const step = event.key === 'ArrowDown' ? 1
          : event.key === 'ArrowUp' ? -1
            : event.key === 'Home' ? -index
              : event.key === 'End' ? tabs.length - 1 - index : 0;
        if (!step) return;
        event.preventDefault();
        select(tabs[(index + step + tabs.length) % tabs.length].id);
      }
    }, item.icon ? svgIcon(item.icon, 16) : null, h('span', { class: 'settings-tab-label', text: item.label }));
    buttons.set(item.id, button);
    nav.appendChild(button);
  });

  const foot = [
    h('span', { class: 'settings-foot-hint', text: i18n.t('settings.autosave_hint') }),
    h('button', {
      class: 'ghost', text: i18n.t('settings.wizard'), dataset: { noclose: '1' },
      // 向导自己是一个弹窗，会把遮罩层整块换掉：先关设置，再开向导。
      onclick: () => { dialog?.close(); showOnboarding(true); }
    }),
    h('button', { class: 'primary', text: i18n.t('common.close'), onclick: () => dialog?.close() })
  ];

  dialog = modal(i18n.t('settings.open'), h('div', { class: 'settings-body' }, nav, pane), foot, null,
    { size: 'settings' });
  paint();
  buttons.get(current)?.focus({ preventScroll: true });
  return dialog;
}

// ── 分类 1：外观（主题 / 语言 / 栏宽） ──────────────
function settingsPaneAppearance(pane) {
  const themeCard = h('div', { class: 'card' });
  themeCard.appendChild(h('h2', null, i18n.t('settings.theme_section')));
  const choices = h('div', { class: 'theme-choices', role: 'radiogroup', 'aria-label': i18n.t('settings.theme') });
  THEMES.forEach(theme => {
    choices.appendChild(h('button', {
      type: 'button', class: 'theme-choice', role: 'radio',
      // 按钮自己**不**挂 data-theme：它的底色、字色、选中框都跟当前主题走，
      // 否则一排按钮会各亮各的（浅色界面上挂着几块黑底按钮），看着割裂。
      // 预览只由左边那一小格负责（那格才挂 data-theme），身份标记另用 data-theme-id。
      'aria-checked': String(theme.id === themeValue()), dataset: { themeId: theme.id },
      onclick: () => {
        if (themeValue() === theme.id) return;
        // 带过渡地换主题：遮罩盖满后才真正换色（弹窗自己也跟着换），不刺眼。
        switchTheme(theme.id, () => commitAppearance('theme', theme.id));
        choices.querySelectorAll('.theme-choice').forEach(node =>
          node.setAttribute('aria-checked', String(node.dataset.themeId === theme.id)));
      }
    },
      // 左格：这套主题的「页面色 + 卡片色」双色底，上面压着它自己的图形（颜色取 --glyph）。
      h('span', { class: 'theme-swatch', 'aria-hidden': 'true', dataset: { theme: theme.id } },
        themeGlyph(themeGlyphOf(theme.id))),
      h('span', { text: i18n.t(theme.labelKey) })));
  });
  themeCard.appendChild(choices);
  themeCard.appendChild(h('p', { class: 'small muted', text: i18n.t('settings.theme_hint') }));
  pane.appendChild(themeCard);

  // 语言切换（任务 3.2）：选项来自后端语言清单，不硬编码；切换后刷新页面立即生效。
  const languageCard = h('div', { class: 'card' });
  languageCard.appendChild(h('h2', null, i18n.t('settings.language')));
  languageCard.appendChild(h('div', { class: 'field' },
    h('select', {
      'aria-label': i18n.t('settings.language'),
      value: i18n.defaults.current || 'zh-CN',
      onchange: async e => {
        const select = e.target;
        select.disabled = true;
        try {
          await apiCall('/api/settings/language', { method: 'POST', body: { language: select.value } });
          location.reload();
        } catch (err) {
          select.disabled = false;
          select.value = i18n.defaults.current || 'zh-CN';
          toast(i18n.t('language.switch_failed_reason', { reason: err.message }), 'err');
        }
      }
    }, (i18n.defaults.languages || []).map(l => h('option', {
      value: l.id, text: l.name, selected: l.id === (i18n.defaults.current || 'zh-CN')
    })))));
  languageCard.appendChild(h('p', { class: 'small muted', text: i18n.t('settings.language_hint') }));
  pane.appendChild(languageCard);

  // 界面尺寸：小屏或高分屏缩放下，固定栏宽会把右侧工作区挤没，所以给出可调项。
  const widthCard = h('div', { class: 'card' });
  widthCard.appendChild(h('h2', null, i18n.t('settings.width_section')));
  const appearanceField = (key, labelKey) => {
    const limits = APPEARANCE_LIMITS[key];
    const input = h('input', {
      type: 'number', min: limits[0], max: limits[1], step: 4, value: appearanceValue(key),
      oninput: e => {
        const raw = Number(e.target.value);
        if (!Number.isFinite(raw) || raw <= 0) {
          e.target.setAttribute('aria-invalid', 'true');
          return;
        }
        e.target.removeAttribute('aria-invalid');
        commitAppearance(key, Math.round(Math.min(limits[1], Math.max(limits[0], raw))));
      },
      onblur: e => {
        e.target.value = String(appearanceValue(key));
        e.target.removeAttribute('aria-invalid');
      }
    });
    return h('div', { class: 'field' }, h('label', { text: i18n.t(labelKey) }), input);
  };
  widthCard.appendChild(h('div', { class: 'inline appearance-fields' },
    appearanceField('sidebar_width', 'settings.width_sidebar'),
    appearanceField('rail_width', 'settings.width_rail'),
    appearanceField('agent_width', 'settings.width_agent')));
  widthCard.appendChild(h('p', { class: 'small muted', text: i18n.t('settings.width_hint') }));
  pane.appendChild(widthCard);
}

// ── 分类 2：接口与提供商 ──────────────────────────
function settingsPaneApi(pane, refresh) {
  const { cfg, api, preset, customUrl, keyOptional } = settingsContext();
  const apiCard = h('div', { class: 'card' });
  apiCard.appendChild(h('h2', null, i18n.t('settings.api_section')));
  apiCard.appendChild(h('div', { class: 'field' },
    h('label', { text: i18n.t('settings.provider_label') }),
    h('select', {
      'aria-label': i18n.t('settings.provider_label'),
      onchange: e => {
        saveProviderProfile(cfg, api.provider);
        api.provider = e.target.value;
        loadProviderProfile(cfg, api.provider);
        touch('config');
        refresh();
      }
    }, (state.providers || []).map(p => h('option', {
      value: p.id, text: p.label, selected: p.id === api.provider
    })))));
  if (!(api.api_key || '').trim() && !keyOptional) {
    apiCard.appendChild(h('div', { class: 'notice warn',
      text: i18n.t('settings.no_key_hint') }));
  } else if (!(api.api_key || '').trim() && keyOptional) {
    apiCard.appendChild(h('div', { class: 'notice',
      text: i18n.t('settings.key_optional_hint') }));
  }
  apiCard.appendChild(h('div', { class: 'field' },
    h('label', { text: i18n.t('settings.url_label') }),
    h('input', {
      type: 'text', value: api.base_url || '', placeholder: preset.base_url || 'https://example.com/v1',
      oninput: e => { api.base_url = e.target.value; touch('config'); }
    })));
  apiCard.appendChild(h('div', { class: 'field' },
    h('label', { text: 'API Key' }),
    h('input', {
      type: 'password', value: api.api_key || '',
      placeholder: i18n.t('settings.key_placeholder'),
      oninput: e => { api.api_key = e.target.value; touch('config'); }
    })));
  apiCard.appendChild(h('div', { class: 'field' },
    h('label', { text: i18n.t('settings.timeout_label') }),
    h('input', {
      type: 'number', value: api.timeout || 899,
      oninput: e => { api.timeout = Number(e.target.value) || 899; touch('config'); }
    })));
  apiCard.appendChild(h('div', { class: customUrl ? 'notice warn' : 'notice' },
    h('span', { text: customUrl
      ? i18n.t('settings.custom_url_hint')
      : i18n.t('settings.preset_hint', { label: preset.label }) }),
    h('span', { class: 'small', text: customUrl ? i18n.t('settings.generic_prompt') : preset.label })));
  apiCard.appendChild(h('div', { class: 'small muted',
    text: customUrl
      ? i18n.t('settings.generic_prompt_hint')
      : (preset.prompt_note || i18n.t('settings.openai_compat_note')) }));
  const adv = h('details', { class: 'input-details' });
  adv.appendChild(h('summary', null, i18n.t('settings.advanced')));
  adv.appendChild(h('div', { class: 'inline' },
    h('div', { class: 'field' },
      h('label', { text: i18n.t('settings.max_tokens_label') }),
      h('select', {
        onchange: e => { api.max_tokens_field = e.target.value; touch('config'); }
      }, ['max_tokens', 'max_completion_tokens'].map(value => h('option', {
        value, text: value, selected: value === (api.max_tokens_field || 'max_tokens')
      })))),
    h('label', { class: 'check' },
      h('input', {
        type: 'checkbox', checked: !!api.send_reasoning_effort,
        onchange: e => { api.send_reasoning_effort = e.target.checked; touch('config'); }
      }), i18n.t('settings.force_reasoning')),
    h('label', { class: 'check' },
      h('input', {
        type: 'checkbox', checked: !!api.send_thinking,
        onchange: e => { api.send_thinking = e.target.checked; touch('config'); }
      }), i18n.t('settings.force_thinking'))));
  apiCard.appendChild(adv);
  pane.appendChild(apiCard);
}

// ── 分类 3：可用模型 ──────────────────────────────
function settingsPaneModels(pane, refresh) {
  const { cfg, api } = settingsContext();
  const modelCard = h('div', { class: 'card' });
  modelCard.appendChild(h('h2', null, i18n.t('settings.models_section'),
    h('span', { class: 'hint', text: i18n.t('settings.models_hint') })));
  modelCard.appendChild(h('div', { class: 'inline', style: { marginBottom: '8px' } },
    h('button', {
      text: i18n.t('settings.fetch_models'),
      onclick: async ev => {
        const btn = ev.target;
        btn.disabled = true;
        status(i18n.t('common.fetching'), 'busy');
        try {
          const res = await apiCall('/api/models', { method: 'POST', body: { config: cfg } });
          api.models = res.models || [];
          if (!api.models.includes(api.default_model)) api.default_model = api.models[0] || '';
          touch('config');
          refresh();
          toast(i18n.t('settings.fetched_models', { count: api.models.length }), 'ok');
          status(i18n.t('settings.models_updated'), 'ok');
        } catch (e) {
          toast(i18n.t('settings.fetch_failed_reason', { reason: e.message }), 'err');
          status(i18n.t('settings.fetch_failed'), 'err');
        } finally { btn.disabled = false; }
      }
    }),
    h('span', { class: 'small muted', text: i18n.t('settings.models_endpoint_hint') })));
  // 模型只在这里维护清单；本次用哪个模型由 AI 工作站输入栏右侧决定。
  modelCard.appendChild(h('div', { class: 'field' },
    h('label', { text: i18n.t('settings.models_label') }),
    h('textarea', {
      rows: 8, value: (api.models || []).join('\n'),
      oninput: e => {
        api.models = e.target.value.split('\n').map(s => s.trim()).filter(Boolean);
        if (!api.models.includes(api.default_model)) api.default_model = api.models[0] || '';
        touch('config');
      }
    }),
    h('button', {
      class: 'mini', text: i18n.t('settings.refresh_models'),
      onclick: () => refresh()
    })));
  modelCard.appendChild(h('div', { class: 'inline' },
    h('button', {
      class: 'primary', text: i18n.t('settings.save'),
      onclick: async () => {
        try {
          cfg.onboarding = cfg.onboarding || {};
          cfg.onboarding.done = true;
          saveProviderProfile(cfg, api.provider);
          await saveNow('config');
          await refreshConfigMeta();
          refresh();
          toast(i18n.t('settings.saved'), 'ok');
        } catch (e) { toast(i18n.t('common.save_failed_reason', { reason: e.message }), 'err'); }
      }
    }),
    h('button', {
      text: i18n.t('settings.test'),
      onclick: async ev => {
        const btn = ev.target;
        btn.disabled = true;
        status(i18n.t('common.testing'), 'busy');
        try {
          const res = await apiCall('/api/ai/ping', {
            method: 'POST',
            body: { config: cfg, model: api.default_model || (api.models || [])[0] || '' }
          });
          toast(i18n.t('settings.test_ok', { model: res.result.model, elapsed: res.result.elapsed }), 'ok');
          status(i18n.t('settings.test_ok_short'), 'ok');
        } catch (e) {
          toast(i18n.t('settings.test_failed_reason', { reason: e.message }), 'err');
          status(i18n.t('settings.test_failed'), 'err');
        } finally { btn.disabled = false; }
      }
    })));
  pane.appendChild(modelCard);
}

// ── 分类 4：应用（端口 / 备份 / 目录） ─────────────────
function settingsPaneApp(pane, refresh) {
  const cfg = state.db.config;
  const portCard = h('div', { class: 'card' });
  portCard.appendChild(h('h2', null, i18n.t('settings.app_section'),
    h('span', { class: 'hint', text: i18n.t('settings.port_hint') })));
  // 端口是进程级设置，只写入全局配置。
  const fixed = cfg.server.port_mode === 'fixed';
  const portError = h('span', { class: 'small settings-error', hidden: true,
    text: i18n.t('settings.port_invalid') });
  const portInput = h('input', {
    type: 'number', min: 1, max: 65535, value: cfg.server.port || 8765,
    'aria-label': i18n.t('settings.port_fixed_label'),
    oninput: e => {
      const value = validPortNumber(e.target.value);
      if (value === null) {
        e.target.setAttribute('aria-invalid', 'true');
        portError.hidden = false;
        return;
      }
      e.target.removeAttribute('aria-invalid');
      portError.hidden = true;
      cfg.server.port = value;
      touch('config');
    },
    onblur: e => {
      if (validPortNumber(e.target.value) !== null) return;
      e.target.value = String(cfg.server.port || 8765);
      e.target.removeAttribute('aria-invalid');
      portError.hidden = true;
    }
  });
  const fixedWrap = h('div', { class: 'field' },
    h('label', { text: i18n.t('settings.port_fixed_label') }), portInput, portError);
  fixedWrap.hidden = !fixed;
  portCard.appendChild(h('div', { class: 'inline' },
    h('div', { class: 'field' },
      h('label', { text: i18n.t('settings.port_mode') }),
      h('select', {
        value: cfg.server.port_mode || 'auto',
        'aria-label': i18n.t('settings.port_mode'),
        onchange: e => {
          const mode = e.target.value === 'fixed' ? 'fixed' : 'auto';
          cfg.server.port_mode = mode;
          if (mode === 'auto') {
            delete cfg.server.port;
          } else if (validPortNumber(cfg.server.port) === null) {
            cfg.server.port = 8765;
          }
          touch('config');
          refresh();
        }
      },
        h('option', { value: 'auto', text: i18n.t('settings.port_mode_auto'), selected: !fixed }),
        h('option', { value: 'fixed', text: i18n.t('settings.port_mode_fixed'), selected: fixed }))),
    h('span', { class: 'small muted', text: i18n.t('settings.port_desc') })));
  portCard.appendChild(fixedWrap);
  portCard.appendChild(h('div', { class: 'small muted', text: i18n.t('settings.port_effective_hint') }));
  pane.appendChild(portCard);

  const backupCard = h('div', { class: 'card' });
  backupCard.appendChild(h('h2', null, i18n.t('settings.backup_section')));
  backupCard.appendChild(h('p', { class: 'small muted', text: i18n.t('settings.backup_hint') }));
  backupCard.appendChild(h('button', {
    text: i18n.t('settings.backup_all'),
    onclick: async () => {
      try { const r = await apiCall('/api/backup', { method: 'POST' }); toast(i18n.t('settings.backed_up_to', { path: r.path }), 'ok'); }
      catch (e) { toast(i18n.t('settings.backup_failed_reason', { reason: e.message }), 'err'); }
    }
  }));
  pane.appendChild(backupCard);

  const pendingCard = h('div', { class: 'card settings-pending', id: 'settings-directories' });
  pendingCard.appendChild(h('h2', null, i18n.t('settings.dirs_section'),
    h('span', { class: 'hint', text: i18n.t('settings.pending_badge') })));
  pendingCard.appendChild(h('p', { class: 'small muted', text: i18n.t('settings.dirs_pending') }));
  pendingCard.appendChild(h('button', { class: 'mini', disabled: true, text: i18n.t('settings.pending_action') }));
  pane.appendChild(pendingCard);
}

// ── 分类 5：关于 ─────────────────────────────────
function settingsPaneAbout(pane) {
  const about = h('div', { class: 'card about-card' });
  about.appendChild(h('h2', null, i18n.t('settings.about')));
  about.appendChild(h('div', { class: 'about-links' },
    h('span', { text: i18n.t('settings.about_oss') }),
    h('a', {
      href: 'https://github.com/DreamInsight24/Novel-Helper',
      target: '_blank', rel: 'noopener noreferrer',
      text: 'https://github.com/DreamInsight24/Novel-Helper'
    }),
    h('span', { text: i18n.t('settings.about_author') }),
    h('a', {
      href: 'https://github.com/DreamInsight24',
      target: '_blank', rel: 'noopener noreferrer',
      text: 'https://github.com/DreamInsight24'
    })));
  // GPL-3.0 §5(d)：交互式界面需展示版权、免责声明与许可信息。
  about.appendChild(h('div', { class: 'license-note' },
    h('div', { class: 'license-title', text: i18n.t('settings.license_title') }),
    h('div', { text: i18n.t('settings.license_copyright') }),
    h('div', { text: i18n.t('settings.license_body') }),
    h('div', { text: i18n.t('settings.license_warranty') }),
    h('div', null,
      h('span', { text: i18n.t('settings.license_view') }),
      h('a', {
        href: 'https://github.com/DreamInsight24/Novel-Helper/blob/main/LICENSE',
        target: '_blank', rel: 'noopener noreferrer', text: 'LICENSE'
      }))));
  // 版权与数据归属只在「关于」里出现一次。
  about.appendChild(h('div', { class: 'legal-note', text: i18n.t('common.data_content') }));
  pane.appendChild(about);
}

/** 设置页永远读全局配置：进入设置前先拉一次，避免把小说侧的旧覆盖写回全局。 */
async function refreshConfigMeta() {
  try {
    await refreshWorkspaceFiles();
    const result = await apiCall('/api/settings/config');
    state.db = state.db || {};
    state.db.config = result.global || {};
    ensureApiProfiles(state.db.config);
  } catch (e) { /* 拉取失败时保留当前页面状态 */ }
}

// ═══════════════════════════════════════════
// 首次使用引导：1/2 语言 → 2/2 接口设置
// ═══════════════════════════════════════════
function maybeShowOnboarding() {
  if (new URLSearchParams(location.search).has('lang')) return; // ?lang= 预览不弹窗
  const cfg = state.db.config || {};
  ensureApiProfiles(cfg);
  if (!(cfg.onboarding || {}).done || !cfg.language) showOnboarding(false);
}

function showOnboarding(force) {
  const cfg = state.db.config = state.db.config || {};
  ensureApiProfiles(cfg);
  if (!force && (cfg.onboarding || {}).done && cfg.language) return;

  const body = h('div');
  const foot = h('div', { class: 'dlg-foot' });
  let dialog = null;
  let step = 1;
  let lang = cfg.language || i18n.defaults.current || 'zh-CN';
  let finishing = false;

  const finish = async configured => {
    if (finishing) return;
    finishing = true;
    cfg.onboarding = cfg.onboarding || {};
    cfg.onboarding.done = true;
    cfg.onboarding.version = 1;
    try {
      // 这里才把最终语言写入后端：首次写入会同时记录 initial_language，并用最终
      // 语言生成一次内置预设。第 1 步的点击只做预览，避免用户先点 English 再点
      // 简体中文时，预设被中途的 English 抢先固化。
      const res = await apiCall('/api/settings/language', { method: 'POST', body: { language: lang } });
      const applied = res.language || lang;
      lang = applied;
      i18n.defaults.current = applied;
      // 语言由后端写入，必须同步回本地配置，否则随后保存 config 会覆盖掉它，
      // 刷新后首次引导会再次弹出。
      cfg.language = applied;
      if (!cfg.initial_language) cfg.initial_language = applied;
      if (configured) saveProviderProfile(cfg, cfg.api.provider);
      await saveNow('config');
      // 小说级保存只写与全局不同的键，onboarding/language 若与全局相同就会丢，
      // 刷新后引导会再次弹出；这里补写一次全局。
      if (state.level === 'novel') {
        try {
          const ref = await apiCall('/api/settings/config');
          await apiCall('/api/settings/config', { method: 'POST', body: {
            scope: 'global',
            config: { ...(ref.global || {}), onboarding: cfg.onboarding, language: cfg.language,
                      initial_language: cfg.initial_language || (ref.global || {}).initial_language }
          } });
        } catch (e) { /* 全局补写失败不阻塞本次引导 */ }
      }
      if (dialog) dialog.close();
      // 就地生效：重新拉一次状态并重绘，不再整页刷新（刷新会丢滚动位置、闪一下）。
      try { await i18n.load(applied); } catch (e) { /* 语言表已加载过，忽略 */ }
      i18n.apply(document.body);
      try { await refreshFiles(); } catch (e) { /* 状态刷新失败仍保留当前界面 */ }
      renderNav(); renderMain();
      status(i18n.t('common.ready'), 'ok');
      if (!configured) toast(i18n.t('welcome.skipped'), 'ok');
    } catch (e) {
      finishing = false;
      toast(i18n.t('common.save_failed_reason', { reason: e.message }), 'err');
    }
  };

  // 选中即即时预览；持久化留到 finish，确保最终语言与首次预设一致。
  const selectLanguage = async id => {
    if (id === lang) return;
    const previous = lang;
    lang = id;
    try {
      const applied = await i18n.load(id);
      lang = applied;
      i18n.defaults.current = applied;
    } catch (err) {
      lang = previous;
      toast(i18n.t('language.switch_failed_reason', { reason: err.message }), 'err');
    }
    draw();
  };

  const drawLanguageStep = () => {
    const list = h('div', { class: 'list' });
    (i18n.defaults.languages || []).forEach(item => {
      list.appendChild(h('button', {
        type: 'button', 'aria-pressed': String(item.id === lang),
        class: 'list-item' + (item.id === lang ? ' active' : ''),
        onclick: () => selectLanguage(item.id)
      }, h('span', { class: 'name', text: item.name })));
    });
    body.appendChild(list);
    body.appendChild(h('div', { class: 'small muted', style: { marginTop: '10px' } },
      i18n.t('language.initial_presets_hint')));
  };

  const drawApiStep = () => {
    const api = cfg.api;
    const preset = providerById(api.provider) ||
      { label: i18n.t('settings.custom_preset'), base_url: '', models: [] };
    const models = currentModels();
    if (models.length && !models.includes(api.default_model)) {
      api.default_model = models[0];
    }
    const customUrl = preset.id === 'custom' ||
      (api.base_url && preset.base_url && !sameProviderUrl(api.base_url, preset.base_url));

    body.appendChild(h('div', { class: 'notice',
      text: i18n.t('welcome.desc') }));
    body.appendChild(h('div', { class: 'field' },
      h('label', { for: 'welcome-provider_short', text: i18n.t('settings.provider_short') }),
      h('select', { id: 'welcome-provider_short',
        onchange: e => {
          saveProviderProfile(cfg, api.provider);
          api.provider = e.target.value;
          loadProviderProfile(cfg, api.provider);
          touch('config');
          draw();
        }
      }, (state.providers || []).map(p => h('option', {
        value: p.id, text: p.label, selected: p.id === api.provider
      })))));
    body.appendChild(h('div', { class: 'field' },
      h('label', { for: 'welcome-url_label', text: i18n.t('settings.url_label') }),
      h('input', { id: 'welcome-url_label',
        type: 'text', value: api.base_url || '',
        placeholder: preset.base_url || 'https://example.com/v1',
        oninput: e => { api.base_url = e.target.value; touch('config'); }
      })));
    body.appendChild(h('div', { class: 'field' },
      h('label', { for: 'welcome-API-Key', text: 'API Key' }),
      h('input', { id: 'welcome-API-Key',
        type: 'password', value: api.api_key || '',
        placeholder: i18n.t('welcome.key_placeholder'),
        oninput: e => { api.api_key = e.target.value; touch('config'); }
      })));
    body.appendChild(h('div', { class: 'inline', style: { marginBottom: '8px' } },
      h('button', {
        text: i18n.t('settings.fetch_models'),
        onclick: async ev => {
          const btn = ev.target;
          btn.disabled = true;
          try {
            const res = await apiCall('/api/models', { method: 'POST', body: { config: cfg } });
            api.models = res.models || [];
            if (!api.models.includes(api.default_model)) api.default_model = api.models[0] || '';
            touch('config'); draw();
            toast(i18n.t('settings.fetched_models', { count: api.models.length }), 'ok');
          } catch (e) {
            toast(i18n.t('settings.fetch_failed_reason', { reason: e.message }), 'err');
          } finally { btn.disabled = false; }
        }
      }),
      h('button', {
        text: i18n.t('settings.test'),
        onclick: async ev => {
          const btn = ev.target;
          btn.disabled = true;
          try {
            const res = await apiCall('/api/ai/ping', {
              method: 'POST',
              body: { config: cfg, model: api.default_model || api.models[0] || '' }
            });
            toast(i18n.t('settings.test_ok', { model: res.result.model, elapsed: res.result.elapsed }), 'ok');
          } catch (e) {
            toast(i18n.t('settings.test_failed_reason', { reason: e.message }), 'err');
          } finally { btn.disabled = false; }
        }
      })));
    // 模型清单在「模型设置」里维护；本次用哪个模型在 AI 工作站里选。
    body.appendChild(h('div', { class: 'small muted', style: { marginBottom: '10px' },
      text: i18n.t('welcome.model_note') }));
    body.appendChild(h('div', { class: 'notice' + (customUrl ? ' warn' : ''),
      text: customUrl
        ? i18n.t('welcome.custom_url_note')
        : i18n.t('welcome.preset_note', {name: preset.label}) }));
    body.appendChild(h('div', { class: 'small muted',
      text: i18n.t('welcome.key_note') }));
  };

  const draw = () => {
    clear(body);
    body.appendChild(h('div', { class: 'small muted', style: { marginBottom: '10px' } },
      i18n.t('language.step_of', { step, total: 2 })));
    if (step === 1) drawLanguageStep();
    else drawApiStep();
    const title = dialog && dialog.dlg.querySelector(':scope > h3');
    if (title) {
      title.textContent = i18n.t(step === 1 ? 'language.first_run_title' : 'welcome.title',
        { version: i18n.defaults.version });
    }
    clear(foot);
    const buttons = step === 1
      ? [
          h('button', {
            text: i18n.t('welcome.skip'), dataset: { noclose: '1' },
            onclick: () => finish(false)
          }),
          h('button', {
            class: 'primary', text: i18n.t('language.next'), dataset: { noclose: '1' },
            onclick: () => { step = 2; draw(); }
          })
        ]
      : [
          h('button', {
            text: i18n.t('language.back'), dataset: { noclose: '1' },
            onclick: () => { step = 1; draw(); }
          }),
          h('button', {
            text: i18n.t('welcome.skip'), dataset: { noclose: '1' },
            onclick: () => finish(false)
          }),
          h('button', {
            class: 'primary', text: i18n.t('welcome.start'), dataset: { noclose: '1' },
            onclick: () => finish(true)
          })
        ];
    buttons.forEach(btn => foot.appendChild(btn));
    // 切换步骤会替换整个表单，焦点跟随当前选项，避免默认落在「跳过」。
    body.querySelector(step === 1 ? '.list-item.active' : 'select')?.focus();
  };

  dialog = modal(i18n.t('welcome.title', { version: i18n.defaults.version }),
    h('div', null, body, foot), null);
  draw();
}

function showSettingImport() {
  const choices=settingEntries(true).filter(entry=>entry.coll);
  const select=h('select',{'aria-label':i18n.t('sections.import_target'),onchange:()=>draw()},
    choices.map(entry=>h('option',{value:entry.coll,text:entry.label})));
  const content=h('div');
  const draw=()=>{
    clear(content);
    const target=select.value;
    content.appendChild(importPanel('json',{target,compact:true,kinds:target==='other'?['json','md']:['json'],onSuccess:()=>dialog.close()}));
  };
  const dialog=modal(i18n.t('sections.import_settings'),h('div',null,
    h('div',{class:'field'},h('label',{text:i18n.t('sections.import_target')}),select),content),[
      h('button',{text:i18n.t('common.close'),onclick:()=>dialog.close()}),
      guidanceButton(i18n.t('sections.import_settings'),i18n.t('sections.import_guidance'))]);
  draw();
}
