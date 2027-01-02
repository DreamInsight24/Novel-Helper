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

/* NovelHelper —— AI 工作站（对话记录 / 底部输入） */
'use strict';

/** 把工作站状态补齐，兼容旧版 state.json。 */
function wsState() {
  const ws = (state.db.state = state.db.state || {}).workstation = state.db.state.workstation || {};
  ws.selection = ws.selection || {};
  const sel = ws.selection;
  if(!sel.length_mode){
    sel.length_mode=sel.strict_length===false ? 'unlimited' : 'limited';
    if(!Number.isInteger(sel.target_chars) || sel.target_chars<1)
      sel.target_chars=((state.db.config || {}).writing || {}).target_chars || 8000;
  }
  if(typeof currentModels==='function' && sel.model && !currentModels().includes(sel.model))sel.model='';
  if(typeof effortChoices==='function' && sel.effort && !effortChoices().includes(sel.effort))sel.effort='';
  sel.include = sel.include || {
    characters: true, world: true, factions: false, worldmap: false, state: true
  };
  ['character_ids', 'world_ids'].forEach(key => {
    sel[key] = Array.isArray(sel[key]) ? sel[key] : [];
  });
  sel.project_files = (sel.project_files || [])
    .map(item => typeof item === 'string' ? item : (item && item.path) || '')
    .filter(Boolean);
  // 助手不再分模式：这里只保留一个固定标记，旧数据里的模式名保留不动。
  ws.mode = 'assistant';
  ws.prompt = ws.prompt || '';
  ws.work_prompt = ws.work_prompt || '';
  ws.current_state = ws.current_state || '';
  ws.extra = ws.extra || '';
  if(ws.work_prompt.trim()){
    const extra=ws.extra.trim(), requirement=ws.work_prompt.trim();
    ws.extra=extra && extra!==requirement ? extra+'\n\n'+requirement : requirement;
    ws.work_prompt='';touch('state',true);
  }
  ws.output = ws.output || '';
  return ws;
}

function wsSettingChoices() {
  return settingEntries(true).filter(entry => entry.coll).map(entry => ({id:entry.coll,label:entry.label,visible:entry.on}));
}

function wsDetailedSelection(ws) {
  const sel=ws.selection, choices=wsSettingChoices();
  if (!sel.record_selections) {
    sel.record_selections={characters:sel.character_ids.slice()};
    if(sel.include.factions) sel.record_selections.factions=Array.isArray(sel.faction_ids)?sel.faction_ids.slice():collItems('factions').map(rec=>rec.id);
    choices.filter(choice=>choice.id==='other'||choice.id.startsWith('section_')).forEach(choice=>{
      sel.record_selections[choice.id]=collItems(choice.id).filter(rec=>sel.world_ids.includes(rec.id)).map(rec=>rec.id);
    });
  }
  if(!Array.isArray(sel.setting_categories)) sel.setting_categories=choices.filter(choice=>{
    const enabled=choice.id==='characters'?sel.include.characters:
      choice.id==='factions'?sel.include.factions:choice.id==='worldmap'?sel.include.worldmap:
      (choice.id==='other'||choice.id.startsWith('section_'))&&sel.include.world;
    return !!enabled && (choice.visible || (sel.record_selections[choice.id]||[]).length>0);
  }).map(choice=>choice.id);
  return sel;
}

function wsSelection() {
  const ws=wsState(), sel=wsDetailedSelection(ws);
  return {
    prompt:ws.prompt || '',extra:ws.extra || '',current_state:'',work_prompt:'',
    include:{worldmap:sel.setting_categories.includes('worldmap'),state:false},
    setting_categories:sel.setting_categories.slice(),
    record_selections:JSON.parse(JSON.stringify(sel.record_selections)),
    length_mode:sel.length_mode,
    ...(sel.length_mode==='unlimited' ? {strict_length:false} : {
      target_chars:sel.target_chars ?? ((state.db.config || {}).writing || {}).target_chars ?? 8000,strict_length:true}),project_files:[]
  };
}

async function wsLoadProjectFiles() {
  const sel = wsSelection();
  for (const rel of wsState().selection.project_files || []) {
    try {
      const r = await api('/api/file?path=' + encodeURIComponent(rel));
      sel.project_files.push({ path: rel, label: rel, content: r.content });
    } catch (e) {
      throw new Error(i18n.t('workstation.extra_read_failed', { path: rel }));
    }
  }
  const { setting_categories, record_selections, extra, project_files } = sel;
  return { setting_categories, record_selections, extra, project_files };
}

function currentOutput() {
  return state.ui.currentSession?.turns?.slice(-1)[0]?.output || wsState().output || '';
}

function previewText(text, n) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > n ? clean.slice(0, n) + '…' : (clean || i18n.t('common.empty_paren'));
}

// ─────────────────────────────────────────────
// 选择器
// ─────────────────────────────────────────────
function pickerRows(items, selectedIds, onToggle, describe) {
  const box = h('div', { class: 'picker' });
  if (!items.length) {
    box.appendChild(h('div', { class: 'muted small', text: i18n.t('workstation.no_options') }));
    return box;
  }
  items.forEach(item => {
    const checked = selectedIds.includes(item.id);
    const row = h('label', { class: 'check picker-row' },
      h('input', {
        type: 'checkbox', checked,
        onchange: e => onToggle(item.id, e.target.checked)
      }),
      h('span', { class: 'name', text: describe(item) }));
    box.appendChild(row);
  });
  return box;
}

function toggleId(list, id, on) {
  const idx = list.indexOf(id);
  if (on && idx < 0) list.push(id);
  if (!on && idx >= 0) list.splice(idx, 1);
}

function worldItems() {
  const out = [];
  collItems('other').forEach(rec => out.push({ id: rec.id, rec, group: i18n.t('nav.other') }));
  sectionDefs().forEach(sec => collItems('section_' + sec.key)
    .forEach(rec => out.push({ id: rec.id, rec, group: settingLabel('section_' + sec.key, sec.label || sec.key) })));
  return out;
}

// ─────────────────────────────────────────────
// 主界面
// ─────────────────────────────────────────────
function wsRememberDraft() {
  const ws = wsState();
  ws.drafts = ws.drafts || {};
  ws.drafts[ws.current_session || '_new'] = ws.prompt;
  touch('state', true);
}

function wsSummary() {
  const ws=wsState(), sel=wsDetailedSelection(ws);
  const bits=wsSettingChoices().filter(choice=>sel.setting_categories.includes(choice.id)).map(choice=>
    choice.id==='worldmap' ? choice.label : choice.label+' '+collItems(choice.id).filter(rec=>(sel.record_selections[choice.id]||[]).includes(rec.id)).length);
  if(sel.project_files.length)bits.push(i18n.t('common.file_count',{count:sel.project_files.length}));
  return bits.join(' · ') || i18n.t('workstation.no_settings_selected');
}

function wsModelName(ws) {
  const models = currentModels();
  const selected = ws.selection.model || '';
  if (selected && (!models.length || models.includes(selected))) return selected;
  return defaultModelName() || models[0] || '';
}

function effortLabel(value) {
  const key = 'effort.' + value;
  const text = i18n.t(key);
  return text === key ? String(value || '') : text;
}

/**
 * 模型 + 推理强度：和 DSH 一样合成一个菜单，紧挨「开始生成」。
 * `getModel/setModel` 由调用方决定存在哪里（工作站 / 稿件处理各自保存）。
 */
function aiModelEffortMenu(opts) {
  const models = currentModels();
  let details = null;
  const menu = h('div', { class: 'agent-model-menu', role: 'menu' });
  const modelName = h('span', { class: 'agent-model-name' });
  const effortName = h('span', { class: 'agent-model-effort' });
  const summary = h('summary', {
    title: i18n.t('workstation.model_and_effort'),
    'aria-label': i18n.t('workstation.model_and_effort')
  }, modelName, effortName);
  const update = () => {
    modelName.textContent = opts.model() || i18n.t('workstation.model_missing');
    effortName.textContent = effortLabel(opts.effort());
  };
  const option = (label, on, run) => h('button', {
    class: 'agent-model-item' + (on ? ' on' : ''), role: 'menuitemradio',
    'aria-checked': String(on), text: label,
    onclick: () => { run(); details.open = false; update(); }
  });
  const refresh = () => {
    clear(menu);
    menu.appendChild(h('div', { class: 'agent-menu-label', text: i18n.t('workstation.model_label') }));
    if (!models.length) {
      menu.appendChild(h('div', { class: 'small muted agent-menu-empty', text: i18n.t('workstation.model_missing_hint') }));
    } else {
      const active = opts.model();
      models.forEach(model => menu.appendChild(option(model, model === active, () => opts.setModel(model))));
    }
    menu.appendChild(h('div', { class: 'agent-menu-sep', 'aria-hidden': 'true' }));
    menu.appendChild(h('div', { class: 'agent-menu-label', text: i18n.t('workstation.effort_label') }));
    const effort = opts.effort();
    effortChoices().forEach(value => menu.appendChild(option(effortLabel(value), value === effort, () => opts.setEffort(value))));
    menu.appendChild(h('div', { class: 'agent-menu-sep', 'aria-hidden': 'true' }));
    menu.appendChild(h('button', {
      class: 'agent-model-item agent-model-setting', text: i18n.t('workstation.open_settings'),
      onclick: () => { details.open = false; openSettings('models'); }
    }));
  };
  details = h('details', { class: 'agent-model' }, summary, menu);
  details.addEventListener('toggle', () => { if (details.open) refresh(); });
  refresh(); update();
  return details;
}

/** AI 工作站：模型与推理强度来自当前会话的选择，没有选中时用模式的默认值。 */
function wsModelMenu(ws, mode) {
  return aiModelEffortMenu({
    model: () => wsModelName(ws),
    setModel: name => { ws.selection.model = name; touch('state', true); },
    effort: () => ws.selection.effort || (mode && mode.effort) || 'medium',
    setEffort: name => { ws.selection.effort = name; touch('state', true); }
  });
}

function agentTurn(turn, index) {
  const message = h('article', { class: 'agent-turn', dataset: { turn: turn.id || index } });
  if (turn.user_prompt) message.appendChild(h('div', { class: 'agent-user', text: turn.user_prompt }));
  const meta = turn.meta || {};
  message.appendChild(h('div', { class: 'agent-answer-head' }, assistantBadge(),
    meta.changes ? h('span', { class: 'small muted', text: i18n.t('assistant.changed', { count: meta.changes }) })
      : h('span', { class: 'small muted', text: i18n.t('workstation.char_count', { count: (turn.output || '').length }) })));
  const steps = agentSteps(meta.steps, turn.id || index);
  if (steps) message.appendChild(steps);
  const body = h('div', { class: 'md agent-answer', html: md(turn.output || '') });
  message.appendChild(body);
  if ((turn.output || '').length > 5000) {
    const collapsed = (state.ui.wsCollapsedTurns || {})[turn.id || index] === true;
    body.classList.toggle('collapsed', collapsed);
    const toggle = h('button', { class: 'mini agent-collapse', text: i18n.t(collapsed ? 'workstation.expand_result' : 'workstation.collapse_result'),
      onclick: () => {
        state.ui.wsCollapsedTurns = state.ui.wsCollapsedTurns || {};
        const next = !body.classList.contains('collapsed');
        state.ui.wsCollapsedTurns[turn.id || index] = next;
        body.classList.toggle('collapsed', next);
        toggle.textContent = i18n.t(next ? 'workstation.expand_result' : 'workstation.collapse_result');
      }
    });
    message.appendChild(toggle);
  }
  const text = turn.output || '';
  const actions = h('div', { class: 'output-actions agent-actions' });
  // 这一轮直接改了设定：给一个整轮回滚，改错了不用手改回去。
  if (meta.turn_id && meta.undoable && !meta.undone) {
    actions.appendChild(h('button', { class: 'agent-undo',
      title: i18n.t('assistant.undo'), text: i18n.t('assistant.undo'),
      onclick: () => undoAssistantTurn(turn) }));
  }
  actions.appendChild(h('button', { text: i18n.t('common.copy'), onclick: () => copyOutput(text) }));
  actions.appendChild(h('details', { class: 'agent-more' }, h('summary', { text: i18n.t('workstation.more') }),
    h('div', { class: 'agent-more-menu' },
      h('button', { text: i18n.t('workstation.save_md'), onclick: () => saveOutputDialog('md', text) }),
      h('button', { text: i18n.t('workstation.save_txt'), onclick: () => saveOutputDialog('txt', text) }),
      h('button', { text: i18n.t('workstation.view_raw'), onclick: () => showRawOutput(text) }))));
  message.appendChild(actions);
  return message;
}

function visibleAgentStep(step) {
  return !!(step?.ok && (step.label || step.tool));
}

// 生成中的展开状态只属于当前请求，正文出现时切换为按轮保存的折叠记录。
function agentSteps(steps, key, generating = null) {
  const rows = (steps || []).filter(visibleAgentStep);
  if (!rows.length && !generating) return null;
  const expanded = state.ui.wsOpenSteps ||= new Set();
  const list = h('div', { class: 'agent-steps' }, rows.map(stepChip));
  const details = h('details', {
    class: 'agent-tools' + (generating ? ' agent-stream-steps' : ''),
    hidden: !rows.length,
    open: generating ? generating.toolsOpen !== false : expanded.has(key),
    ontoggle: e => {
      if (generating) generating.toolsOpen = e.currentTarget.open;
      else if (e.currentTarget.open) expanded.add(key);
      else expanded.delete(key);
    }
  }, h('summary', { text: i18n.t('assistant.step_count', { count: rows.length }) }), list);
  return details;
}

function stepChip(step) {
  const detail = String(step.detail || '').split('\n')[0];
  const summary = detail.replace(/\s*[（(]id=[\w-]+[）)]/gi, '');
  return h('div', { class: 'agent-step', title: detail },
    h('span', { class: 'agent-step-icon', text: '✓' }),
    h('span', { class: 'agent-step-label', text: step.label || step.tool }),
    summary ? h('span', { class: 'agent-step-detail', text: summary }) : null);
}

function assistantBadge() {
  return h('span', { class: 'mode-badge agent-badge', text: i18n.t('workstation.assistant_name') });
}

/** 撤销这一轮的全部设定改动：服务端按快照回滚，界面只负责确认与刷新。 */
async function undoAssistantTurn(turn) {
  const meta = turn.meta || {};
  if (!meta.turn_id || state.ui.wsUndoing) return;
  state.ui.wsUndoing = true;
  try {
    const res = await api('/api/assistant/undo', { method: 'POST', body: { turn_id: meta.turn_id } });
    if (res && res.collections) state.db = Object.assign({}, state.db, res.collections);
    meta.undone = true;
    toast(i18n.t('assistant.undone', { restored: res.restored || 0, removed: res.removed || 0 }), 'ok');
    renderMain();
  } catch (e) {
    toast(i18n.t('assistant.undo_failed', { reason: e.message }), 'err');
  } finally {
    state.ui.wsUndoing = false;
  }
}

/** 正在生成的那一轮：动作轨迹先长出来，答复随后一次性出现。 */
function agentStreaming(generating) {
  const message = h('article', { class: 'agent-turn agent-streaming', 'aria-live': 'polite' });
  if (generating.prompt) message.appendChild(h('div', { class: 'agent-user', text: generating.prompt }));
  message.appendChild(h('div', { class: 'agent-answer-head' }, assistantBadge(),
    h('span', { class: 'agent-stream-status small muted' },
      h('span', { class: 'agent-dot', 'aria-hidden': 'true' }),
      h('span', { text: i18n.t('workstation.generating') }))));
  message.appendChild(agentSteps(generating.steps, null, generating));
  return message;
}

const WS_RAIL_KEY = 'novelhelper.ws-conversations-collapsed';

/** 工作站内的对话列表：默认展开，收起只是界面偏好，不写进小说数据。 */
function wsRailCollapsed() {
  if (typeof state.ui.wsRailCollapsed === 'boolean') return state.ui.wsRailCollapsed;
  let collapsed = false;
  try { collapsed = localStorage.getItem(WS_RAIL_KEY) === '1'; }
  catch (e) { collapsed = false; }
  state.ui.wsRailCollapsed = collapsed;
  return collapsed;
}

function setWsRailCollapsed(collapsed) {
  state.ui.wsRailCollapsed = !!collapsed;
  try { localStorage.setItem(WS_RAIL_KEY, collapsed ? '1' : '0'); }
  catch (e) { /* 无存储环境时只在本次会话生效 */ }
  renderMain();
}

/** 工作站页内的对话列表：新建、切换、重命名、删除都在这里完成。 */
function agentConversations(collapsed) {
  const ws = wsState();
  const generating = state.ui.generating;
  const history = state.ui.wsHistory?.novel === state.activeNovelId ? state.ui.wsHistory : null;
  const items = history?.items || [];
  const busy = !!state.ui.wsSwitching;
  const aside = h('aside', { id: 'agent-conversations', class: 'agent-conversations',
    'aria-label': i18n.t('workstation.conversations'), hidden: collapsed });
  aside.appendChild(h('div', { class: 'agent-conversations-head' },
    h('span', { class: 'agent-conversations-title', text: i18n.t('workstation.conversations') }),
    h('button', { type: 'button', class: 'conversation-add agent-conversations-add', text: '+',
      title: i18n.t('history.new'), 'aria-label': i18n.t('history.new'),
      disabled: busy, onclick: newConversation })));
  const list = h('div', { class: 'agent-conversations-list', role: 'list' });
  items.forEach(item => {
    const active = ws.current_session === item.id;
    const streaming = !!generating && (generating.session || '') === item.id;
    list.appendChild(h('div', {
      class: 'agent-conversation-row' + (active ? ' active' : '') + (streaming ? ' generating' : ''),
      role: 'listitem'
    },
      h('button', { type: 'button', class: 'agent-conversation-link',
        title: item.title || i18n.t('history.untitled'),
        'aria-current': active ? 'true' : null,
        onclick: e => switchWorkstationSession(item.id, e.detail === 0) },
        h('span', { class: 'agent-conversation-title', text: item.title || i18n.t('history.untitled') }),
        h('span', { class: 'agent-conversation-meta' },
          streaming ? h('span', { class: 'agent-conversation-dot', 'aria-hidden': 'true' }) : null,
          h('span', { text: item.turns ? i18n.t('history.turn_count', { count: item.turns }) : i18n.t('history.not_started') }))),
      h('button', { type: 'button', class: 'conversation-menu-button agent-conversation-menu', text: '⋯',
        title: i18n.t('workstation.conversation_actions'),
        'aria-label': i18n.t('workstation.conversation_actions'),
        'aria-haspopup': 'dialog', 'aria-expanded': 'false',
        disabled: busy, onclick: e => workstationSessionActions(item, e.currentTarget) })));
  });
  if (!items.length) list.appendChild(h('div', { class: 'agent-conversations-empty small muted',
    text: history?.error ? i18n.t('common.load_failed_reason', { reason: history.error }) : i18n.t('history.empty') }));
  aside.appendChild(list);
  return aside;
}

function viewWorkstation(main) {
  const ws = wsState();
  const generating = state.ui.generating || null;
  const session = state.ui.currentSession;
  const railCollapsed = wsRailCollapsed();
  const layout = h('div', { class: 'agent-layout' + (railCollapsed ? ' rail-collapsed' : '') });
  layout.appendChild(agentConversations(railCollapsed));
  // 收起/展开只在对话列表右缘留一个把手，和工作站同款的边缘控件，不必去顶部找按钮。
  layout.appendChild(h('button', {
    type: 'button', class: 'edge-handle ws-rail-handle' + (railCollapsed ? ' is-collapsed' : ''),
    title: i18n.t(railCollapsed ? 'workstation.conversations_expand' : 'workstation.conversations_collapse'),
    'aria-label': i18n.t(railCollapsed ? 'workstation.conversations_expand' : 'workstation.conversations_collapse'),
    'aria-expanded': String(!railCollapsed), 'aria-controls': 'agent-conversations',
    onclick: () => setWsRailCollapsed(!wsRailCollapsed())
  }, edgeHandleIcon()));
  const shell = h('section', { class: 'agent-workstation' });
  shell.appendChild(h('header', { class: 'agent-head' },
    h('div', { class: 'agent-head-main' },
      h('div', { class: 'agent-head-title' },
        h('div', { class: 'small muted', text: i18n.t('nav.writer') }),
        h('h1', { title: session?.title, text: session?.title || i18n.t('history.untitled') }))),
    h('details', { class: 'agent-info' }, h('summary', { text: i18n.t('workstation.log_title') }),
      h('pre', { class: 'log', text: state.ui.log || i18n.t('workstation.log_empty') }))));
  const feed = h('div', { class: 'agent-feed', tabindex: '0', 'aria-label': i18n.t('history.current'),
    onscroll: e => {
      const el = e.currentTarget;
      state.ui.wsScroll = { id: ws.current_session, top: el.scrollTop,
        bottom: el.scrollHeight - el.scrollTop - el.clientHeight < 80 };
    }
  });
  const turns = session?.turns || [];
  const shown = turns.length ? turns : (ws.output ? [{ output: ws.output, mode: ws.last_mode }] : []);
  shown.forEach((turn, index) => feed.appendChild(agentTurn(turn, index)));
  const streamingHere = !!generating && (generating.session || '') === (ws.current_session || '');
  if (!shown.length && !streamingHere && !state.ui.wsError) feed.appendChild(h('div', { class: 'agent-empty' },
    h('div', { class: 'empty-icon' }, svgIcon(ICONS.pen)),
    h('h2', { text: i18n.t('workstation.welcome') }),
    h('p', { class: 'muted', text: i18n.t('workstation.welcome_hint') }),
    h('div', { class: 'agent-examples' },
      [1, 2, 3].map(index => {
        const text = i18n.t('workstation.example_' + index);
        return h('button', {
          class: 'chip', text,
          onclick: () => { ws.prompt = text; wsRememberDraft(); renderMain(); }
        });
      }))));
  if (streamingHere) feed.appendChild(agentStreaming(generating));
  if (state.ui.wsError) {
    const message = state.ui.wsError;
    // 流式错误只返回本地化消息，仅匹配明确的配置缺失提示。
    const missingModel = message === i18n.t('errors.no_model');
    const missingApi = message === i18n.t('errors.no_api_key') || message === i18n.t('errors.no_api_url');
    const retry = h('button', { text: i18n.t('workstation.retry'), onclick: runWorkstation });
    const actions = missingModel || missingApi
      ? h('div', { class: 'agent-config-actions' }, h('button', {
          text: i18n.t(missingModel ? 'workstation.open_settings' : 'workstation.open_api_settings'),
          onclick: () => openSettings(missingModel ? 'models' : 'api')
        }), retry)
      : retry;
    feed.appendChild(h('div', { class: 'notice warn', role: 'alert' }, h('span', { text: message }), actions));
  }
  shell.appendChild(feed);
  const prompt = h('textarea', { class: 'agent-prompt', rows: 3, value: ws.prompt,
    'aria-label': i18n.t('workstation.prompt_label'), placeholder: i18n.t('workstation.prompt_placeholder'),
    oninput: e => { ws.prompt = e.target.value; wsRememberDraft(); e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 180) + 'px'; },
    onkeydown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); runWorkstation(); } }
  });
  const composer = h('div', { class: 'agent-composer' }, prompt);

  composer.appendChild(h('div', { class: 'agent-controls' },
    h('button', { text: i18n.t('workstation.details'), onclick: openWorkstationDetails }),
    h('span', { class: 'agent-controls-spacer', 'aria-hidden': 'true' }),
    h('div', { class: 'agent-send-group' },
      wsModelMenu(ws, null),
      generating
        ? h('button', { class: 'agent-send agent-stop', text: i18n.t('workstation.stop'), onclick: stopWorkstation })
        : h('button', { class: 'primary agent-send', text: i18n.t('workstation.start'),
            title: 'Ctrl+Enter', onclick: runWorkstation }))));
  // 输入栏下方只留一行：左边是「补充要求」入口，右边是快捷键。
  const footRow = h('div', { class: 'agent-foot-row' },
    h('span', { class: 'agent-summary small muted',
      text: i18n.t('workstation.library_ready') }),
    h('span', { class: 'agent-hint small muted', text: i18n.t('workstation.composer_hint') }));
  if ((ws.extra || '').trim()) {
    footRow.insertBefore(h('button', { class: 'mini agent-extra-chip', text: i18n.t('workstation.extra_chip'),
      title: i18n.t('workstation.extra_saved_hint'), onclick: openWorkstationDetails }), footRow.firstChild);
  }
  composer.appendChild(footRow);
  shell.appendChild(h('div', { class: 'agent-compose-wrap' }, composer));
  layout.appendChild(shell);
  main.appendChild(layout);
  const scroll = state.ui.wsScroll;
  requestAnimationFrame(() => {
    if (!feed.isConnected) return;
    feed.scrollTop = !scroll || scroll.id !== ws.current_session || scroll.bottom ? feed.scrollHeight : scroll.top;
  });
}

function openWorkstationDetails() {
  if(state.ui.busy)return;
  if (state.ui.wsDrawerClose) return;
  const ws = wsState(), sel = wsDetailedSelection(ws), choices = wsSettingChoices();
  const body = h('div', { class: 'agent-detail-body' });
  const recordsPanel = h('div');
  const divider = h('div', { class: 'ws-detail-divider', text: i18n.t('workstation.pick_setting_records') });
  const chip = choice => h('button', {
    class: 'chip' + (sel.setting_categories.includes(choice.id) ? ' on' : ''),
    'aria-pressed': String(sel.setting_categories.includes(choice.id)),
    onclick: event => {
      const on = !sel.setting_categories.includes(choice.id);
      toggleId(sel.setting_categories, choice.id, on);
      event.currentTarget.classList.toggle('on', on);
      event.currentTarget.setAttribute('aria-pressed', String(on));
      togglePicker(choice, on);
      touch('state', true);
    }
  }, choice.label);
  body.appendChild(h('div',{class:'field'},h('label',{text:i18n.t('workstation.include_label')}),
    h('div',{class:'chips ws-setting-choices'},choices.filter(choice=>choice.visible).map(chip))));
  const more=choices.filter(choice=>!choice.visible);
  if(more.length)body.appendChild(h('details',{class:'input-details ws-more-settings',dataset:{setting:'more'},open:false},
    h('summary',{text:i18n.t('workstation.more_settings')}),h('div',{class:'chips'},more.map(chip))));
  body.append(divider, recordsPanel);
  divider.hidden = true;
  // 只插入或移除本栏，保留其他栏的展开状态、焦点和滚动位置。
  const pickers = new Map();
  function togglePicker(choice, on) {
    if (on && !pickers.has(choice.id)) pickers.set(choice.id, createPicker(choice));
    const picker = pickers.get(choice.id);
    if (on) {
      const next = choices.slice(choices.indexOf(choice) + 1)
        .map(item => pickers.get(item.id)).find(el => el?.parentNode === recordsPanel);
      recordsPanel.insertBefore(picker, next || null);
    } else picker?.remove();
    divider.hidden = !recordsPanel.childElementCount;
  }
  function createPicker(choice) {
    const count = h('span', { class: 'hint' });
    const details = h('details', { class: 'input-details ws-record-picker', dataset: { setting: choice.id }, open: true },
      h('summary', null, choice.label, count));
    if (choice.id === 'worldmap') {
      details.appendChild(h('div', { class: 'small muted', text: i18n.t('workstation.map_whole') }));
      return details;
    }
    const ids = sel.record_selections[choice.id] ||= [];
    const records = collItems(choice.id);
    const updateCount = () => {
      const selected = new Set(ids);
      count.textContent = i18n.t('workstation.selected_of', {
        count: records.filter(rec => selected.has(rec.id)).length, total: records.length
      });
    };
    const rows = pickerRows(records, ids, (id, checked) => {
      toggleId(ids, id, checked);
      updateCount();
      touch('state', true);
    }, rec => recordName(rec) + (rec.category ? ' · ' + rec.category : ''));
    const selectAll = checked => {
      ids.length = 0;
      if (checked) records.forEach(rec => ids.push(rec.id));
      rows.querySelectorAll('input').forEach(input => { input.checked = checked; });
      updateCount();
      touch('state', true);
    };
    updateCount();
    details.append(h('div', { class: 'inline ws-picker-actions' },
      h('button', { class: 'mini', text: i18n.t('common.select_all'), onclick: () => selectAll(true) }),
      h('button', { class: 'mini', text: i18n.t('common.clear'), onclick: () => selectAll(false) })), rows);
    return details;
  }
  choices.filter(choice => sel.setting_categories.includes(choice.id)).forEach(choice => togglePicker(choice, true));
  const fileCount = h('span', { class: 'hint', text: i18n.t('common.file_count', { count: sel.project_files.length }) });
  const files = h('details', { class: 'input-details', dataset: { setting: 'files' } },
    h('summary', null, i18n.t('workstation.attachments'), fileCount));
  if ((state.sources || []).length) files.appendChild(h('div', { class: 'picker' }, state.sources.map(file =>
    h('label', { class: 'check picker-row' },
      h('input', { type: 'checkbox', checked: sel.project_files.includes(file.path), onchange: e => {
        toggleId(sel.project_files, file.path, e.target.checked);
        fileCount.textContent = i18n.t('common.file_count', { count: sel.project_files.length });
        touch('state', true);
      } }),
      h('span', { class: 'name', text: file.path })))));
  else files.appendChild(h('div', { class: 'small muted', text: i18n.t('workstation.attach_hint') }));
  body.appendChild(files);
  body.appendChild(h('div',{class:'field ws-supplement'},h('label',{for:'ws-supplement',text:i18n.t('workstation.supplement')}),
    h('div',{class:'small muted ws-supplement-hint',text:i18n.t('workstation.supplement_hint')}),
    h('textarea',{id:'ws-supplement',rows:5,value:ws.extra,placeholder:i18n.t('workstation.supplement_placeholder'),
      oninput:e=>{ws.extra=e.target.value;touch('state',true);}})));
  const dialog=modal(i18n.t('workstation.details'),body,[
    h('button',{text:i18n.t('workstation.preview_send'),onclick:previewWorkstation,dataset:{noclose:'1'}}),
    h('button',{text:i18n.t('workstation.clear_input'),dataset:{noclose:'1'},onclick:()=>{
      dialog.close();confirmDialog(i18n.t('workstation.clear_input'),i18n.t('workstation.clear_confirm'),()=>{
        ws.prompt='';ws.extra='';ws.work_prompt='';ws.current_state='';wsRememberDraft();openWorkstationDetails();
      });
    }}),h('button',{class:'primary',text:i18n.t('common.close'),onclick:()=>dialog.close()})
  ], () => { state.ui.wsDrawerClose = null; renderMain(); });
  dialog.dlg.classList.add('agent-drawer');
  state.ui.wsDrawerClose = dialog.close;
  body.querySelector('button, summary, textarea')?.focus({ preventScroll: true });
}

// ─────────────────────────────────────────────
// 生成
// ─────────────────────────────────────────────
let runController = null;    // 当前生成请求的 AbortController
let stopRequested = false;   // 是"用户主动停止"还是真的失败

/** 正在生成的状态：只挡住「开始生成」，别的照常可用。 */
function wsGenerating() {
  return !!state.ui.generating;
}

/** 停止生成：先让后端放弃这次结果并放开生成锁，再断开本地等待。 */
async function stopWorkstation() {
  if (!runController) return;
  stopRequested = true;
  try { await api('/api/workstation/cancel', { method: 'POST', body: {} }); }
  catch (e) { /* 可能刚好结束了，忽略 */ }
  runController.abort();
}

// step 帧立即显示。服务端在 done 前发一帧完整正文，统一从保存好的结果展示，避免先闪出全文。
async function streamAssistant(body, signal, onStep) {
  const res = await fetch('/api/assistant/stream', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', 'X-NovelHelper-Language': document.documentElement.lang },
    body: JSON.stringify(body)
  });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !res.body || type.indexOf('ndjson') < 0) {
    const raw = await res.text().catch(() => '');
    let message = 'HTTP ' + res.status;
    try {
      const data = JSON.parse(raw);
      if (data && data.error) message = data.error;
    } catch (e) { /* 非 JSON 时用状态码 */ }
    throw new Error(message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', result = null, failure = '';
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (!line) continue;
      let frame;
      try { frame = JSON.parse(line); } catch (e) { continue; }
      if (frame.type === 'step') onStep(frame.step || {});
      else if (frame.type === 'done') result = frame.payload;
      else if (frame.type === 'error') failure = frame.error || i18n.t('workstation.failed');
    }
  }
  if (result) return result;
  throw new Error(failure || i18n.t('workstation.stream_broken'));
}

// 在添加内容前判断用户是否正在追随最新回复，避免长段落撑开后误判。
function updateAgentFeed(node, update) {
  if (!node) return;
  const feed = node.closest('.agent-feed');
  const follow = feed && feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80;
  update();
  if (follow) feed.scrollTop = feed.scrollHeight;
}

function paintStep(step) {
  if (!visibleAgentStep(step)) return;
  const details = document.querySelector('#main .agent-stream-steps');
  updateAgentFeed(details, () => {
    details.hidden = false;
    const list = details.querySelector('.agent-steps');
    list.appendChild(stepChip(step));
    details.querySelector('summary').textContent = i18n.t('assistant.step_count', { count: list.childElementCount });
  });
}

// 只拆分文本节点，保留 Markdown 结构和完整的 Unicode 字素。
function* answerCharacters(parent, segmenter) {
  const children = Array.from(parent.childNodes);
  parent.replaceChildren();
  for (const node of children) {
    if (node.nodeType !== Node.TEXT_NODE) {
      parent.appendChild(node);
      yield* answerCharacters(node, segmenter);
      continue;
    }
    const text = node.data;
    node.data = '';
    parent.appendChild(node);
    for (const part of segmenter ? segmenter.segment(text) : text) {
      yield { node, char: segmenter ? part.segment : part };
    }
  }
}

function revealAnswer() {
  const answer = document.querySelector('#main .agent-feed .agent-turn:last-child .agent-answer');
  if (!answer || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const total = answer.textContent.length;
  if (total < 4) return;
  const feed = answer.closest('.agent-feed');
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;
  const writer = answerCharacters(answer, segmenter);
  // 普通回复约 76 字/秒，长回复适当加速。慢帧不追赶积压的文字。
  const speed = Math.min(120, 76 + Math.max(0, total - 500) / 30);
  let last = performance.now(), budget = 1, pauseUntil = 0;
  let following = state.ui.wsScroll?.bottom !== false;
  let previousTop = feed.scrollTop;
  const fading = [];
  answer.classList.add('revealing');

  function tick(now) {
    if (!answer.isConnected) return;
    if (feed.scrollTop < previousTop - 1) following = false;
    else if (feed.scrollHeight - feed.clientHeight - feed.scrollTop < 3) following = true;
    budget = Math.min(2, budget + Math.max(0, now - Math.max(last, pauseUntil)) * speed / 1000);
    last = now;
    let done = false;
    while (budget >= 1) {
      const next = writer.next();
      if (next.done) { done = true; break; }
      const { node, char } = next.value;
      const tail = document.createElement('span');
      tail.className = 'agent-new-text';
      tail.textContent = char;
      node.parentNode.appendChild(tail);
      fading.push({ node, tail, start: now });
      budget--;
      if (/[。！？!?；.]/u.test(char)) {
        pauseUntil = now + 65;
        budget = 0;
      }
    }
    // 只保留刚出现的几个淡入节点，完成后还原为原始文本节点。
    while (fading.length && (done || now - fading[0].start >= 100)) {
      const { node, tail } = fading.shift();
      node.appendData(tail.textContent);
      tail.remove();
    }
    if (done) answer.classList.remove('revealing');
    if (following) {
      const gap = feed.scrollHeight - feed.clientHeight - feed.scrollTop;
      if (gap > 0) feed.scrollTop += done ? gap : Math.ceil(gap * 0.24);
    }
    previousTop = feed.scrollTop;
    if (!done) requestAnimationFrame(tick);
  }
  tick(last);
}

async function runWorkstation() {
  if (wsGenerating() || state.ui.busy || state.ui.wsSwitching) return;
  const ws = wsState();
  const prompt = (ws.prompt || '').trim();
  if (!prompt) { toast(i18n.t('errors.assistant_empty'), 'err'); return; }
  stopRequested = false;
  state.ui.wsError = '';
  wsRememberDraft();
  const novel = state.activeNovelId;
  const originalSession = ws.current_session || '';
  state.ui.generating = {
    session: originalSession, prompt, mode: 'assistant', steps: [],
    novel, started: Date.now()
  };
  renderNav();
  state.ui.historySession = null;
  state.ui.historyTurn = null;
  renderMain();
  status(i18n.t('common.generating'), 'busy');

  const controller = new AbortController();
  runController = controller;
  try {
    await flushPendingSaves();
    const selection = await wsLoadProjectFiles();
    if (novel !== state.activeNovelId) throw new DOMException('Workspace changed', 'AbortError');
    const res = await streamAssistant({
      surface: 'assistant', selection,
      prompt,
      session_id: originalSession,
      override: {
        ...(ws.selection.model ? { model: ws.selection.model } : {}),
        ...(ws.selection.effort ? { effort: ws.selection.effort } : {})
      }
    }, controller.signal, step => {
      const streaming = state.ui.generating;
      if (!streaming || !step?.tool) return;
      streaming.steps.push(step);
      if (novel === state.activeNovelId) paintStep(step);
    });

    state.ui.generating = null;
    state.ui.lastMeta = res;
    if (novel === state.activeNovelId) state.ui.currentSession = res.session || null;
    const local = wsState();
    local.output = res.text || '';
    local.mode = 'assistant';
    local.last_mode = 'assistant';
    local.current_session = res.session_id || local.current_session;
    state.ui.log = '[' + new Date().toLocaleTimeString() + '] ' + i18n.t('workstation.assistant_name') +
      ' | 模型 ' + (res.model || '—') + ' | 耗时 ' + (res.elapsed || 0) + 's' +
      (res.usage && res.usage.total_tokens ? ' | tokens ' + res.usage.total_tokens : '') +
      (res.changes ? ' | 改动 ' + res.changes + ' 项' : '') +
      '\n' + (state.ui.log || '');

    if (novel !== state.activeNovelId) {
      // 提问途中换了小说：结果已经落在原来那本小说里，这里只收尾。
      renderNav();
      renderMain();
      status(i18n.t('workstation.done'), 'ok');
      return;
    }
    try {
      await refreshFiles();
    } catch (e) {
      // 会话已由后端保存；刷新失败不影响本次显示。
    }
    const next = wsState();
    next.output = res.text || '';
    next.mode = 'assistant';
    next.last_mode = 'assistant';
    next.current_session = res.session_id || next.current_session;
    if (state.ui.wsScroll?.id === originalSession) state.ui.wsScroll.id = next.current_session;
    next.prompt = '';
    wsRememberDraft();
    saveNow('state').catch(() => {});
    await refreshWorkstationHistory();
    if (res.session) state.ui.currentSession = res.session;
    renderNav();
    renderMain();
    revealAnswer();
    status(i18n.t('workstation.done'), 'ok');
    toast(res.changes
      ? i18n.t('assistant.changed', { count: res.changes })
      : i18n.t('workstation.done'), 'ok');
  } catch (e) {
    const stopped = stopRequested || e?.stopped || e?.name === 'AbortError' || !!controller.signal.aborted;
    stopRequested = false;
    state.ui.generating = null;
    if (!stopped) state.ui.wsError = e.message;
    renderNav();
    renderMain();
    if (stopped) {
      status(i18n.t('workstation.stopped'), 'ok');
      toast(i18n.t('workstation.stopped_hint'), 'ok');
    } else {
      status(i18n.t('workstation.failed'), 'err');
      // 对话中已有可操作的配置提示时，避免重复浮窗遮挡按钮。
      if (!document.querySelector('.agent-config-actions')) {
        toast(i18n.t('workstation.failed_reason', { reason: e.message }), 'err');
      }
    }
  } finally {
    if (runController === controller) runController = null;
  }
}
function previewWorkstation() {
  if (state.ui.wsDrawerClose) { state.ui.wsDrawerClose(); state.ui.wsDrawerClose = null; }
  const body = h('div', null, h('div', { class: 'muted', text: i18n.t('common.assembling') }));
  const m = modal(i18n.t('workstation.preview_title'), body, [h('button', { text: i18n.t('common.close'), onclick: () => m.close() })]);
  (async () => {
    try {
      const ws = wsState();
      await flushPendingSaves();
      const selection = await wsLoadProjectFiles();
      const res = await api('/api/assistant/preview', {
        method: 'POST',
        body: { prompt: ws.prompt, session_id: ws.current_session || '', selection }
      });
      clear(body);
      if (res.history?.length) body.appendChild(h('pre', { class: 'log', text: res.history.map(message => message.role + ':\n' + message.content).join('\n\n') }));
      body.appendChild(h('div', { class: 'field' },
        h('label', { text: i18n.t('workstation.system_label', { count: res.system.length }) }),
        h('pre', { class: 'log', text: res.system })));
      body.appendChild(h('div', { class: 'field' },
        h('label', { text: i18n.t('workstation.user_label', { count: res.user.length }) }),
        h('pre', { class: 'log', style: { maxHeight: '46vh' }, text: res.user })));
    } catch (e) {
      clear(body);
      body.appendChild(h('div', { class: 'muted', text: i18n.t('workstation.preview_failed_reason', { reason: e.message }) }));
    }
  })();
}

// ─────────────────────────────────────────────
// 输出操作
// ─────────────────────────────────────────────
function appendOutput(text = currentOutput()) {
  if (!text.trim()) return;
  const ws = wsState();
  ws.prompt = (ws.prompt.trim() ? ws.prompt.replace(/\s+$/, '') + '\n\n' : '') + text;
  touch('state', true);
  wsRememberDraft();
  renderMain();
  toast(i18n.t('workstation.appended'), 'ok');
}

function copyOutput(text = currentOutput()) {
  if (!text.trim()) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast(i18n.t('common.copied'), 'ok'),
      () => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = h('textarea', { value: text, style: { position: 'fixed', left: '-9999px' } });
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); toast(i18n.t('common.copied'), 'ok'); }
  catch (e) { toast(i18n.t('common.copy_failed'), 'err'); }
  ta.remove();
}

function showRawOutput(text = currentOutput()) {
  const ta = h('textarea', { rows: 22, value: text, readonly: true });
  const m = modal(i18n.t('workstation.raw_title'), ta, [h('button', { text: i18n.t('common.close'), onclick: () => m.close() })]);
}

function saveOutputDialog(fmt, text = currentOutput()) {
  if (!text.trim()) return;
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const folder = state.paths.export || '';
  const folderInput = h('input', { type: 'text', value: folder });
  const nameInput = h('input', {
    type: 'text', value: 'ai_output_' + stamp + '.' + fmt,
    placeholder: i18n.t('workstation.filename_placeholder', { fmt: fmt })
  });
  const body = h('div', null,
    h('div', { class: 'field' }, h('label', { text: i18n.t('workstation.save_dir') }), folderInput),
    h('div', { class: 'field' }, h('label', { text: i18n.t('common.filename') }), nameInput),
    h('div', { class: 'small muted', text: i18n.t('workstation.save_note') }));
  const m = modal(i18n.t('workstation.save_as', { fmt: fmt.toUpperCase() }), body, [
    h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() }),
    h('button', {
      class: 'primary', text: i18n.t('common.save'), dataset: { noclose: '1' },
      onclick: async ev => {
        ev.target.disabled = true;
        let name = nameInput.value.trim() || ('ai_output.' + fmt);
        if (!name.toLowerCase().endsWith('.' + fmt)) name += '.' + fmt;
        const dir = (folderInput.value.trim() || folder).replace(/[\\/]+$/, '');
        if (!dir) { toast(i18n.t('workstation.dir_required'), 'err'); ev.target.disabled = false; return; }
        try {
          const res = await api('/api/io/export', {
            method: 'POST', body: { path: dir + '\\' + name.replace(/[\\/]/g, '_'), content: text }
          });
          toast(i18n.t('common.saved_to', { path: res.path }), 'ok');
          m.close();
        } catch (e) {
          toast(i18n.t('common.save_failed_reason', { reason: e.message }), 'err');
          ev.target.disabled = false;
        }
      }
    })
  ]);
}

function sendOutputToText(text = currentOutput()) {
  if (!text.trim()) return;
  appendToTextPanel(text);
  go('text');
}

/** 完整写作已经落成新章节：直接把人送到稿件处理并打开那一章。 */
function openManuscriptChapter(chapter) {
  const rel = chapter && chapter.rel;
  if (!rel) { go('text'); return; }
  state.ui.pendingChapter = { novel: state.activeNovelId, rel, name: chapter.name || '' };
  go('text');
}

// ─────────────────────────────────────────────
// 对话历史
// ─────────────────────────────────────────────
async function newConversation() {
  if (state.ui.busy || state.ui.wsSwitching) return;
  const ws = wsState();
  if (!ws.prompt.trim() && !ws.output.trim() && !(state.ui.currentSession?.turns || []).length) {
    go('writer');
    document.querySelector('.agent-prompt')?.focus();
    return;
  }
  wsRememberDraft();
  state.ui.wsSwitching = true;
  try {
    await flushPendingSaves();
    const res = await api('/api/history/new', { method: 'POST', body: { mode: ws.mode } });
    ws.current_session = res.session.id;
    ws.output = '';
    ws.prompt = '';
    state.ui.currentSession = res.session;
    state.ui.lastMeta = null;
    state.ui.historySession = null;
    state.ui.historyTurn = null;
    wsRememberDraft();
    state.ui.wsScroll = null;
    state.ui.wsError = '';
    await refreshWorkstationHistory();
    state.ui.wsSwitching = false;
    go('writer');
    toast(i18n.t('history.started_new'), 'ok');
  } catch (e) {
    toast(i18n.t('history.new_failed_reason', { reason: e.message }), 'err');
  } finally { state.ui.wsSwitching = false; }
}

// ─────────────────────────────────────────────
// 启动
// ─────────────────────────────────────────────
async function loadCurrentSession() {
  const ws = wsState();
  await refreshWorkstationHistory();
  const history = state.ui.wsHistory;
  // 客户端还没记住当前对话时，沿用服务端记录的那条；服务端也没有时选最近更新的一条，
  // 避免出现「列表里有对话，但没有一条是当前对话」的悬空状态。
  if (!ws.current_session && history?.novel === state.activeNovelId) {
    const items = history.items || [];
    const current = items.find(item => item.current) || items[0];
    if (current) {
      ws.current_session = current.id;
      ws.output = '';
      touch('state', true);
    }
  }
  if (!ws.current_session) { state.ui.currentSession = null; return; }
  try {
    const res = await api('/api/history/' + encodeURIComponent(ws.current_session));
    state.ui.currentSession = res.session;
  } catch (e) {
    state.ui.currentSession = null;
  }
}

async function pollBusyState() {
  try {
    const s = await api('/api/workstation/status');
    if (s.busy) {
      // 别的窗口 / 标签页还在生成：跟着显示「正在生成」，但不锁界面。
      if (!state.ui.generating) {
        state.ui.generating = { session: wsState().current_session || '', prompt: '', mode: wsState().mode, text: '' };
        renderNav();
        renderMain();
      }
      setTimeout(pollBusyState, 2500);
    } else if (state.ui.generating) {
      state.ui.generating = null;
      await refreshFiles();
      await loadCurrentSession();
      renderNav();
      renderMain();
      status(i18n.t('common.ready'), 'ok');
    }
  } catch (e) { /* 网络短暂失败时下个周期再试 */ }
}

async function boot() {
  try {
    await loadNovelList();
    await refreshFiles();
    if (state.activeNovelId) await loadCurrentSession();
  } catch (e) {
    document.getElementById('main').appendChild(h('div', { class: 'card', text: i18n.t('common.load_failed_reason', { reason: e.message }) }));
    return;
  }
  renderNav();
  renderMain();
  status(i18n.t('common.ready'), 'ok');
  maybeShowOnboarding();
  const s = await api('/api/workstation/status').catch(() => null);
  if (s && s.busy) pollBusyState();
}


async function refreshWorkstationHistory() {
  const novel = state.activeNovelId;
  try {
    const result = await api('/api/history');
    if (novel === state.activeNovelId) state.ui.wsHistory = { novel, items: result.items || [] };
  } catch (e) {
    if (novel === state.activeNovelId) state.ui.wsHistory = { novel, items: [], error: e.message };
  }
}

async function switchWorkstationSession(id, keepFocus = false) {
  if (state.ui.busy || state.ui.wsSwitching) return;
  // 已经在看这条对话：不用再请求一次，也不打断输入。
  if (wsState().current_session === id && state.ui.currentSession?.id === id) return;
  state.ui.wsSwitching = true;
  let switched = false;
  try {
    wsRememberDraft();
    await flushPendingSaves();
    const result = await api('/api/history/current', { method: 'POST', body: { id } });
    // 保存过程中可能刷新过 state.db，这里重新取一次当前对象。
    const ws = wsState();
    ws.current_session = id;
    ws.output = result.session?.turns?.slice(-1)[0]?.output || '';
    ws.prompt = ws.drafts?.[id] || '';
    state.ui.currentSession = result.session;
    state.ui.historySession = null; state.ui.historyTurn = null;
    state.ui.wsError = ''; state.ui.wsScroll = null; state.ui.wsCollapsedTurns = {};
    state.ui.wsOpenSteps = new Set();
    touch('state', true);
    switched = true;
  } catch (e) {
    toast(i18n.t('history.switch_failed_reason', { reason: e.message }), 'err');
  } finally {
    // 先松开「切换中」再重绘：否则对话列表会以禁用状态画出来，之后再也点不动。
    state.ui.wsSwitching = false;
  }
  if (!switched) { renderMain(); return; }
  go('writer');
  // 键盘选中的对话把焦点带过去；鼠标点击不额外画焦点环。
  if (keepFocus) document.querySelector('.agent-conversation-row.active .agent-conversation-link')?.focus({ preventScroll: true });
}

function workstationSessionActions(item, anchor) {
  if (state.ui.wsMenuClose) {
    const same = state.ui.wsMenuAnchor === anchor;
    state.ui.wsMenuClose();
    if (same) return;
  }
  const popup = h('div', { class: 'conversation-popup', popover: 'auto', role: 'dialog',
    'aria-label': i18n.t('workstation.conversation_actions') });
  const close = () => {
    if (popup.matches(':popover-open')) popup.hidePopover();
    popup.remove();
    if (state.ui.wsMenuClose === close) { state.ui.wsMenuClose = null; state.ui.wsMenuAnchor = null; }
    anchor.setAttribute('aria-expanded', 'false');
  };
  const position = () => {
    const rect = anchor.getBoundingClientRect();
    popup.style.left = Math.max(8, Math.min(rect.right + 6, window.innerWidth - popup.offsetWidth - 8)) + 'px';
    popup.style.top = Math.max(8, Math.min(rect.top, window.innerHeight - popup.offsetHeight - 8)) + 'px';
  };
  const rename = () => {
    clear(popup);
    const input = h('input', { value: item.title || '', maxlength: 160, 'aria-label': i18n.t('common.name') });
    const save = h('button', { class: 'primary', text: i18n.t('common.save'), onclick: async () => {
      const title = input.value.trim();
      if (!title || state.ui.busy) return;
      save.disabled = true;
      try {
        await api('/api/history/rename', { method: 'POST', body: { id: item.id, title } });
        if (state.ui.currentSession?.id === item.id) state.ui.currentSession.title = title;
        close(); await refreshWorkstationHistory(); renderMain();
      } catch (e) { toast(e.message, 'err'); save.disabled = false; }
    } });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save.click(); }
    });
    popup.append(h('label', { class: 'small muted', text: i18n.t('workstation.rename_conversation') }), input,
      h('div', { class: 'conversation-popup-actions' },
        h('button', { text: i18n.t('common.cancel'), onclick: close }), save));
    position(); input.focus(); input.select();
  };
  popup.append(
    h('button', { class: 'conversation-popup-item', text: i18n.t('workstation.rename_conversation'), onclick: rename }),
    h('button', { class: 'conversation-popup-item danger', text: i18n.t('common.delete'), onclick: () => {
      close();
      confirmDialog(i18n.t('common.delete'), i18n.t('history.delete_confirm'), async () => {
        if (state.ui.busy) return;
        try {
          await flushPendingSaves();
          const result = await api('/api/history/' + encodeURIComponent(item.id), { method: 'DELETE' });
          const ws = wsState();
          if (ws.drafts) delete ws.drafts[item.id];
          if (ws.current_session === item.id) {
            ws.current_session = result.current || ''; ws.output = ''; ws.prompt = ws.drafts?.[ws.current_session] || '';
            state.ui.historySession = null; state.ui.historyTurn = null;
            await loadCurrentSession();
            ws.output = state.ui.currentSession?.turns?.slice(-1)[0]?.output || '';
            state.ui.wsError = ''; state.ui.wsScroll = null;
          }
          touch('state', true); await refreshWorkstationHistory(); renderMain();
        } catch (e) { toast(e.message, 'err'); }
      });
    } }));
  popup.addEventListener('toggle', () => { if (!popup.matches(':popover-open')) close(); });
  document.body.appendChild(popup);
  state.ui.wsMenuClose = close; state.ui.wsMenuAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  popup.showPopover(); position(); popup.querySelector('button')?.focus();
}
