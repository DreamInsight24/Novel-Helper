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

/* NovelHelper —— 稿件处理（大文本工作区 + 润色修订 Agent） */
'use strict';

function manuscriptShortName(path) {
  return String(path || '').split(/[\\/]/).pop() || i18n.t('common.unnamed_paren');
}

/** Blank lines are layout, not content: neither lines nor paragraphs count them. */
function manuscriptTextStats(value) {
  const text = String(value || '');
  const contentLines = text.split('\n').filter(line => line.trim() !== '');
  return {
    chars: text.length,
    han: (text.match(/[\u4e00-\u9fff]/g) || []).length,
    lines: contentLines.length,
    paras: contentLines.length
  };
}

function manuscriptChapterName(path) {
  return manuscriptShortName(path).replace(/\.(md|txt)$/i, '');
}

function manuscriptConfirm(message) {
  return new Promise(resolve => {
    const dialog = modal(i18n.t('common.confirm'), h('div', {text:message}), [
      h('button', {text:i18n.t('common.cancel'), onclick:() => dialog.close()}),
      h('button', {class:'primary', text:i18n.t('common.confirm'), onclick:() => {resolve(true); dialog.close();}})
    ], () => resolve(false));
  });
}

function manuscriptToggleClass(el, name, on) {
  if (!el || !el.classList) return;
  if (typeof el.classList.toggle === 'function') el.classList.toggle(name, !!on);
  else if (on) el.classList.add(name);
  else el.classList.remove(name);
}

/**
 * 本次改写的范围：有选区只改选区，否则改整篇。
 * 返回的 text 是发给模型的原文，start/end 用于把结果原位写回。
 */
function manuscriptEditRange(ui) {
  const value = String(ui.value || '');
  let start = Math.min(value.length, Math.max(0, ui.selectionStart || 0));
  let end = Math.min(value.length, Math.max(start, ui.selectionEnd || 0));
  if (end <= start) { start = 0; end = value.length; }
  return {
    start, end, text: value.slice(start, end),
    scope: end - start < value.length ? 'selection' : 'document'
  };
}

/**
 * 开始一次原位改写。head / tail 是选区两侧的原文，流式过程中正文由
 * 「head + 正在返回的文本 + tail」拼成，所以停止或回滚都能还原。
 */
function manuscriptStartEdit(ui, start, end) {
  const value = String(ui.value || '');
  ui.pending = {
    status: 'streaming',
    start, end, text: '', original: value.slice(start, end),
    head: value.slice(0, start), tail: value.slice(end), before: value.length
  };
  return ui.pending;
}

/** 收到一段新文本：只重拼受影响的区间，不触碰正文其他部分。 */
function manuscriptSetEditText(ui, text) {
  const pending = ui.pending;
  if (!pending) return;
  pending.text = String(text || '');
  pending.end = pending.start + pending.text.length;
  ui.value = pending.head + pending.text + pending.tail;
}

/** 保留：记一次撤销点，正文留下 AI 的版本。 */
function manuscriptFinishEdit(ui) {
  const pending = ui.pending;
  if (!pending) return false;
  ui.undo.push({ value: pending.head + pending.original + pending.tail,
    start: pending.start, end: pending.end });
  while (ui.undo.length > 50) ui.undo.shift();
  ui.redo = [];
  ui.pending = null;
  ui.dirty = true;
  return true;
}

/** 回滚：正文回到改写前，不记撤销点。 */
function manuscriptRevertEdit(ui) {
  const pending = ui.pending;
  if (!pending) return false;
  ui.value = pending.head + pending.original + pending.tail;
  ui.pending = null;
  return true;
}

/** 放弃未确认的修订（换章、追加结果等）：正文还原。 */
function manuscriptDiscardPending(ui) {
  return manuscriptRevertEdit(ui);
}

// ═══════════════════════════════════════════
// 稿件处理页
//
// 内容不会「切走就没了」：
//   · 输入先落进内存草稿 → 切到别的栏目再回来，原样还在；
//   · 停手 0.5 秒把草稿写进 data/state.json → 刷新浏览器 / 重开页面也还在；
//   · 绑定到具体文件后，停手 1.5 秒自动写盘 → 不必再点「保存」；
//   · AI 辅助就是右侧的润色修订 Agent：先许愿，再样例、批量、审核；保留或回滚都由你决定。
// ═══════════════════════════════════════════
function viewManuscript(main) {
  if (state.ui.textObserver) { state.ui.textObserver.disconnect(); state.ui.textObserver = null; }
  const draftSlot = () => {
    const s = state.db.state = state.db.state || {};
    return s.textPanel = s.textPanel || {};
  };
  if (!state.ui.text || state.ui.text.novelId !== state.activeNovelId) {
    const saved = draftSlot();
    state.ui.text = {
      novelId: state.activeNovelId,
      undo: [], redo: [],
      selectionStart: 0, selectionEnd: 0,
      scrollTop: 0,
      path: saved.path || '',
      value: saved.value || '',
      dirty: !!saved.dirty,
      pending: saved.pending && typeof saved.pending === 'object' ? saved.pending : null,
      assistant: !!saved.assistant,
      assistantPrompt: saved.assistantPrompt || '',
      model: saved.model || '',
      effort: saved.effort || '',
      revisionId: saved.revisionId || '',
      revision: null,
      chapterCollapsed: saved.chapterCollapsed !== false,
      assistantHeight: Number(saved.assistantHeight) > 0 ? Number(saved.assistantHeight) : 0,
    };
  }
  const ui = state.ui.text;
  // 记得上次没处理完的修订：正文对不上（文件被外部改过）就放弃这次结果。
  if (ui.pending) {
    const p = ui.pending;
    if (typeof p.start !== 'number' || typeof p.text !== 'string' ||
        ui.value.slice(p.start, p.start + p.text.length) !== p.text) {
      ui.pending = null;
    } else {
      p.end = p.start + p.text.length;
      p.status = p.status || 'done';
      p.head = ui.value.slice(0, p.start);
      p.tail = ui.value.slice(p.end);
    }
  }

  const DRAFT_DELAY = 500;    // 草稿写盘防抖
  const FILE_DELAY = 1500;    // 文件自动保存防抖
  const DRAFT_MAX = 1500000;  // 草稿体积上限：再大就不往 state.json 里塞（文件自动保存照常）
  let draftTimer = null, fileTimer = null, fileSaving = false, filePending = false;
  const tooBig = () => ui.value.length > DRAFT_MAX;

  // ── 草稿：内容 + 当前文件名 + 修订会话 + 未确认的修订一起存进 data/state.json ──
  const writeDraft = () => {
    const d = draftSlot();
    d.path = ui.path;
    d.value = tooBig() && ui.path ? '' : ui.value;    // 超大文本只留文件名，靠文件自动保存兜底
    d.skipped = tooBig() && !!ui.path;
    d.dirty = !!ui.dirty;
    d.scrollTop = ui.scrollTop || 0;
    d.assistant = !!ui.assistant;
    d.assistantPrompt = ui.assistantPrompt || '';
    d.model = ui.model || '';
    d.effort = ui.effort || '';
    d.revisionId = ui.revisionId || '';
    d.chapterCollapsed = !!ui.chapterCollapsed;
    if (ui.assistantHeight) d.assistantHeight = ui.assistantHeight;
    else delete d.assistantHeight;
    if (ui.pending) {
      const p = ui.pending;
      d.pending = {
        start: p.start, end: p.end, text: p.text, original: p.original,
        revision: !!p.revision, sessionId: p.sessionId || '', prompt: p.prompt || ''
      };
    } else delete d.pending;
    d.updated = new Date().toISOString();
    return d;
  };
  const scheduleDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { writeDraft(); touch('state', true); }, DRAFT_DELAY);
  };
  const persistNow = () => {
    writeDraft(); touch('state', true);
  };

  // ── 文件自动保存：绑定到具体文件后才写盘 ──
  const saveToFile = async (path, content, quiet) => {
    try {
      const fresh=!path.includes('/') && !path.includes('\\');
      const res=await api('/api/io/save', { method: 'POST', body: { novel_id:state.activeNovelId,
        ...(fresh ? {directory:'text',filename:path} : {path}), content } });
      if(fresh && ui.path===path)ui.path=res.path;
      if (ui.path === path && ui.value === content) ui.dirty = false;
      const item = (state.io.files || []).find(f => f.path === path);
      if (item) item.size = new Blob([content]).size;
      status(i18n.t(quiet ? 'manuscript.autosaved' : 'manuscript.saved_status', {name: manuscriptShortName(path)}), 'ok');
      if (!quiet) toast(i18n.t('common.saved_to', { path: path }), 'ok');
      updateStat();
      return true;
    } catch (e) {
      status(i18n.t('common.save_failed'), 'err');
      toast(i18n.t('common.save_failed_reason', { reason: e.message }), 'err');
      return false;
    }
  };
  const autosaveFile = async () => {
    if (fileSaving) { filePending = true; return; }
    if (!ui.path || !ui.dirty) { updateStat(); return; }
    fileSaving = true;
    const path = ui.path, content = ui.value;
    try {
      await saveToFile(path, content, true);
    } finally {
      fileSaving = false;
      if (filePending || (ui.path === path && ui.value !== content)) { filePending = false; scheduleFileSave(); }
      updateStat();
    }
  };
  const scheduleFileSave = () => {
    clearTimeout(fileTimer);
    if (!ui.path || !ui.dirty) return;
    fileTimer = setTimeout(autosaveFile, FILE_DELAY);
  };
  const flushFile = async () => {
    clearTimeout(fileTimer);
    if (ui.path && ui.dirty) return saveToFile(ui.path, ui.value, true);
    return true;
  };

  // ── 章节：完整写作的结果会自己出现在这里，也可以直接打开某一章 ──
  const chapterBooks = () => (state.chapters || []).filter(chapter =>
    /\.(md|txt)$/i.test(chapter.path || '') && !/(^|[\\/])plan[\\/]/.test(chapter.dir || ''));
  // Whole-book export only merges top-level chapters; converted copies in
  // output/txt and apart/* are separate artefacts and are not counted.
  const bookChapterCount = () => chapterBooks()
    .filter(chapter => !/(^|[\\/])(txt|apart)([\\/]|$)/.test(chapter.dir || '')).length;
  const chapterOrigins = () => ((state.db.state || {}).workstation || {}).chapters || {};
  const loadChapter = async (rel, name) => {
    if (!rel || ui.path === rel) return;
    const label = name || manuscriptShortName(rel);
    if (ui.dirty) {
      if (ui.path) await flushFile();
      else if (!await manuscriptConfirm(i18n.t('manuscript.unsaved_clear'))) return;
    }
    if (ui.pending) {
      manuscriptDiscardPending(ui);
      toast(i18n.t('manuscript.ai_discarded'), 'ok');
    }
    if (ui.revisionId && ui.revision && ui.revision.doc && ui.revision.doc.path &&
        ui.revision.doc.path !== rel) {
      // 修订会话属于另一章：保留在服务器上，但不跟着正文切换。
      ui.revision = null;
      ui.revisionId = '';
      writeDraft();
    }
    try {
      const r = await api('/api/file?path=' + encodeURIComponent(rel));
      clearTimeout(draftTimer); clearTimeout(fileTimer);
      ui.path = rel; ui.value = r.content; ui.dirty = false;
      ui.undo = []; ui.redo = []; ui.selectionStart = 0; ui.selectionEnd = 0; ui.scrollTop = 0;
      writeDraft();
      saveNow('state').catch(() => {});
      renderMain();
      toast(i18n.t('manuscript.chapter_opened', { name: label }), 'ok');
    } catch (e) {
      toast(i18n.t('common.load_failed_reason', { reason: e.message }), 'err');
    }
  };
  const openChapterOrigin = sessionId => {
    if (!sessionId) return;
    switchWorkstationSession(sessionId).catch(() => {});
  };

  const renameChapter = chapter => {
    const current = manuscriptChapterName(chapter.path);
    askDialog(i18n.t('manuscript.chapter_rename'), i18n.t('manuscript.chapter_rename_prompt'),
      current, async value => {
        const name = String(value || '').trim();
        if (!name || name === current) return;
        try {
          // Rename the file only after its latest text is on disk.
          if (ui.path === chapter.path && ui.dirty && !await flushFile()) return;
          const res = await api('/api/chapters/rename', {
            method: 'POST', body: { path: chapter.path, name }
          });
          const oldPath = chapter.path, newPath = res.path || oldPath;
          state.chapters = res.chapters || state.chapters;
          if (ui.path === oldPath) ui.path = newPath;
          const saved = draftSlot();
          if (saved.path === oldPath) saved.path = newPath;
          const workstation = ((state.db.state || {}).workstation || {});
          if (workstation.chapters && workstation.chapters[oldPath] && !workstation.chapters[newPath]) {
            workstation.chapters[newPath] = workstation.chapters[oldPath];
            delete workstation.chapters[oldPath];
          }
          if (ui.revision && ui.revision.doc && ui.revision.doc.path === oldPath) {
            ui.revision.doc.path = newPath;
          }
          writeDraft(); touch('state', true);
          renderMain();
          toast(i18n.t('manuscript.chapter_renamed', { name: manuscriptChapterName(newPath) }), 'ok');
        } catch (e) {
          toast(e.message, 'err');
        }
      });
  };

  /** 新建空白章节：手写的章节不必先有正文，直接给一个空文件再打开。 */
  const createChapter = async () => {
    if (ui.pending) { toast(i18n.t('manuscript.ai_pending_block'), 'err'); return; }
    if (ui.dirty) {
      if (ui.path) { if (!await flushFile()) return; }
      else if (!await manuscriptConfirm(i18n.t('manuscript.unsaved_clear'))) return;
    }
    const suggestion = i18n.t('manuscript.chapter_default_name', { number: chapterBooks().length + 1 });
    askDialog(i18n.t('manuscript.chapter_new'), i18n.t('manuscript.chapter_name'), suggestion, async value => {
      const name = String(value || '').trim();
      if (!name) return;
      try {
        const res = await api('/api/chapters/new', { method: 'POST', body: { name } });
        state.chapters = res.chapters || state.chapters;
        // 新建后展开章节栏，否则用户看不到刚加的那一章。
        ui.chapterCollapsed = false;
        writeDraft(); touch('state', true);
        await loadChapter(res.rel, res.name);
      } catch (e) {
        toast(e.message, 'err');
      }
    });
  };

  const reorderChapter = async (sourcePath, targetPath, after) => {
    const books = chapterBooks();
    const sourceIndex = books.findIndex(book => book.path === sourcePath);
    if (sourceIndex < 0 || sourcePath === targetPath) return;
    const next = books.slice();
    const moved = next.splice(sourceIndex, 1)[0];
    const targetIndex = next.findIndex(book => book.path === targetPath);
    if (targetIndex < 0) return;
    next.splice(targetIndex + (after ? 1 : 0), 0, moved);
    // Apply optimistically so the chip lands under the cursor immediately.
    const bookPaths = new Set(books.map(book => book.path));
    let cursor = 0;
    const previous = state.chapters;
    state.chapters = (state.chapters || []).map(book =>
      bookPaths.has(book.path) ? next[cursor++] : book);
    renderMain();
    try {
      const res = await api('/api/chapters/reorder', {
        method: 'POST',
        body: { paths: next.map(book => book.path), novel_id: state.activeNovelId }
      });
      if (res.chapters) { state.chapters = res.chapters; renderMain(); }
    } catch (e) {
      state.chapters = previous;
      renderMain();
      toast(i18n.t('manuscript.chapter_reorder_failed', { reason: e.message }), 'err');
    }
  };

  const chapterBar = () => {
    const books = chapterBooks();
    const origins = chapterOrigins();
    const collapsed = ui.chapterCollapsed === true;
    const bar = h('section', { class: 'chapter-bar', 'aria-label': i18n.t('manuscript.chapters_title') });
    const toggle = h('button', {
      class: 'chapter-bar-head', 'aria-expanded': String(!collapsed),
      title: i18n.t(collapsed ? 'manuscript.chapters_expand' : 'manuscript.chapters_collapse'),
      onclick: () => {
        ui.chapterCollapsed = !collapsed;
        writeDraft(); touch('state', true);
        renderMain();
      }
    },
      h('span', { class: 'chapter-bar-caret', 'aria-hidden': 'true', text: collapsed ? '▸' : '▾' }),
      h('span', { class: 'chapter-bar-title', text: i18n.t('manuscript.chapters_title') }),
      h('span', { class: 'small muted', text: i18n.t('manuscript.chapters_count', { count: books.length }) }),
      ui.path ? h('span', { class: 'chapter-bar-current small', text: manuscriptShortName(ui.path) }) : null);
    // 「+」放在标题栏里，收起时也能新建章节，不必先展开列表。
    bar.appendChild(h('div', { class: 'chapter-bar-head-row' }, toggle,
      h('button', {
        class: 'chapter-bar-add', type: 'button', text: '+',
        title: i18n.t('manuscript.chapter_new_hint'),
        'aria-label': i18n.t('manuscript.chapter_new'),
        onclick: createChapter
      })));
    if (collapsed) return bar;
    const list = h('div', { class: 'chapter-bar-list' });
    let chapterDrag = null;
    const clearChapterDropMarks = () => list.querySelectorAll('.chapter-drop-before,.chapter-drop-after')
      .forEach(node => node.classList.remove('chapter-drop-before', 'chapter-drop-after'));
    const clearChapterMarks = () => {
      clearChapterDropMarks();
      list.querySelectorAll('.chapter-dragging').forEach(node => node.classList.remove('chapter-dragging'));
    };
    if (!books.length) list.appendChild(h('div', { class: 'small muted chapter-bar-empty',
      text: i18n.t('manuscript.chapter_empty') }));
    books.forEach(chapter => {
      const origin = origins[chapter.path] || null;
      const index = books.indexOf(chapter);
      // The card itself is not draggable: a long press must never start a drag.
      // Only the small grip reorders; the card stays a normal click target.
      const chip = h('div', {
        class: 'chapter-chip' + (ui.path === chapter.path ? ' on' : ''),
        oncontextmenu: event => {
          event.preventDefault();
          contextMenu([{
            label: i18n.t('manuscript.chapter_rename'),
            run: () => renameChapter(chapter)
          }], event);
        },
        ondragover: event => {
          if (!chapterDrag || chapterDrag === chapter.path) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          const bounds = chip.getBoundingClientRect();
          const after = event.clientX >= bounds.left + bounds.width / 2;
          clearChapterDropMarks();
          chip.classList.add(after ? 'chapter-drop-after' : 'chapter-drop-before');
        },
        ondragleave: event => {
          if (!chip.contains(event.relatedTarget)) {
            chip.classList.remove('chapter-drop-before', 'chapter-drop-after');
          }
        },
        ondrop: event => {
          if (!chapterDrag) return;
          event.preventDefault(); event.stopPropagation();
          const source = chapterDrag;
          const after = chip.classList.contains('chapter-drop-after');
          chapterDrag = null;
          clearChapterMarks();
          reorderChapter(source, chapter.path, after);
        }
      });
      chip.appendChild(h('div', { class: 'chapter-chip-top' },
        h('span', {
          class: 'chapter-chip-drag', text: '⠿', draggable: 'true',
          title: i18n.t('manuscript.chapter_drag_hint'), 'aria-hidden': 'true',
          ondragstart: event => {
            chapterDrag = chapter.path;
            if (event.dataTransfer) {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', chapter.path);
              if (typeof event.dataTransfer.setDragImage === 'function') {
                try { event.dataTransfer.setDragImage(chip, 16, 16); } catch (e) { /* optional */ }
              }
            }
            chip.classList.add('chapter-dragging');
          },
          ondragend: () => { chapterDrag = null; clearChapterMarks(); }
        }),
        h('span', { class: 'chapter-chip-size small muted',
          text: i18n.t('manuscript.chapter_size', { size: Math.ceil((chapter.size || 0) / 1024) }) })));
      chip.appendChild(h('button', {
        class: 'chapter-chip-open', title: chapter.path,
        onclick: () => loadChapter(chapter.path, chapter.name),
        onkeydown: event => {
          if (!event.altKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          const target = books[index + (event.key === 'ArrowLeft' ? -1 : 1)];
          if (target) reorderChapter(chapter.path, target.path, event.key === 'ArrowRight');
        }
      }, h('span', { class: 'chapter-chip-name', text: manuscriptChapterName(chapter.path) })));
      if (origin && origin.session_id) {
        chip.appendChild(h('button', {
          class: 'chapter-chip-ai', text: i18n.t('manuscript.chapter_ai'),
          title: i18n.t('manuscript.chapter_ai_hint'),
          onclick: () => openChapterOrigin(origin.session_id)
        }));
      }
      list.appendChild(chip);
    });
    bar.appendChild(list);
    return bar;
  };

  // ── 正文 + 改动高亮 ──────────────────────
  const layer = h('div', { class: 'manuscript-edit-layer', 'aria-hidden': 'true' });
  const area = h('textarea', {
    rows: 18, class: 'notepad manuscript-area', placeholder: i18n.t('manuscript.editor_placeholder'),
    value: ui.value,
    'aria-label': i18n.t('manuscript.editor_label'),
    oninput: () => setText(area.value),
    onselect: () => rememberSelection(), onclick: () => rememberSelection(), onkeyup: () => rememberSelection(),
    onkeydown: e => {
      if ((e.ctrlKey || e.metaKey) && !e.isComposing && ['z', 'y'].includes(e.key.toLowerCase())) {
        e.preventDefault(); undoEdit(e.key.toLowerCase() === 'y' || e.shiftKey);
      }
    },
    onscroll: () => { ui.scrollTop = area.scrollTop; syncLayer(); }
  });
  area.readOnly = !!ui.pending;
  const editBox = h('div', { class: 'manuscript-edit-box' + (ui.pending ? ' has-pending' : '') }, layer, area);
  let layerIns = null;
  const syncLayer = () => {
    if (!layer || !layer.style || typeof area.clientWidth !== 'number') return;
    layer.style.width = area.clientWidth + 'px';
    layer.style.height = area.clientHeight + 'px';
    layer.style.left = (area.offsetLeft + area.clientLeft) + 'px';
    layer.style.top = (area.offsetTop + area.clientTop) + 'px';
    layer.scrollTop = area.scrollTop;
    layer.scrollLeft = area.scrollLeft;
  };
  const buildLayer = () => {
    clear(layer);
    layerIns = null;
    manuscriptToggleClass(layer, 'on', !!ui.pending);
    if (!ui.pending) { syncLayer(); return; }
    const p = ui.pending;
    // 修订 Agent 会一次改多段：ranges 给出每一处新增/替换的字符区间。
    if (Array.isArray(p.ranges) && p.ranges.length) {
      let cursor = 0;
      p.ranges.forEach(range => {
        const start = Math.max(cursor, Math.min(ui.value.length, range.start));
        const end = Math.max(start, Math.min(ui.value.length, range.end));
        if (start > cursor) layer.appendChild(h('span', { class: 'manuscript-edit-plain' }, ui.value.slice(cursor, start)));
        if (end > start) layer.appendChild(h('ins', { class: 'manuscript-edit-ins' }, ui.value.slice(start, end)));
        cursor = end;
      });
      if (cursor < ui.value.length) layer.appendChild(h('span', { class: 'manuscript-edit-plain' }, ui.value.slice(cursor)));
      syncLayer();
      return;
    }
    layer.appendChild(h('span', { class: 'manuscript-edit-plain' }, ui.value.slice(0, p.start)));
    layerIns = h('ins', { class: 'manuscript-edit-ins' }, p.text);
    layer.appendChild(layerIns);
    layer.appendChild(h('span', { class: 'manuscript-edit-plain' }, p.tail));
    syncLayer();
  };
  const updateLayerText = () => {
    if (!layerIns || !ui.pending) return;
    layerIns.textContent = ui.pending.text;
    syncLayer();
  };
  const statLine = h('div', { class: 'small muted' });
  const pathHint = h('span', { class: 'hint' });
  const refreshHint = () => { pathHint.textContent = ui.path || i18n.t('manuscript.unnamed_draft'); };

  const updateStat = () => {
    const t = ui.value;
    const stats = manuscriptTextStats(t);
    let save;
    if (ui.path) save = ui.dirty ? (fileSaving ? i18n.t('manuscript.autosaving') : i18n.t('manuscript.pending_save')) : i18n.t('common.saved');
    else if (!t) save = i18n.t('manuscript.empty_unnamed');
    else save = i18n.t('manuscript.draft_staged');
    if (tooBig()) save = i18n.t('manuscript.too_big');
    statLine.title = i18n.t('manuscript.stat_blank_hint');
    statLine.textContent = i18n.t('manuscript.stat_line', { ...stats, save: save });
  };

  const rememberSelection = () => {
    ui.selectionStart = area.selectionStart; ui.selectionEnd = area.selectionEnd;
  };
  const snapshot = () => ({value:ui.value, start:ui.selectionStart || 0, end:ui.selectionEnd || 0});
  let refreshUndoState = () => {};   // 工具栏建好后回填：空栈时按钮必须 disabled
  const setText = (value, record = true) => {
    if (record && value !== ui.value) {
      ui.undo.push(snapshot()); ui.redo = [];
      while (ui.undo.length > 50 || (ui.undo.length > 1 && ui.undo.reduce((n, entry) => n + entry.value.length, 0) > 4000000)) ui.undo.shift();
    }
    if (area.value !== value) area.value = value;
    ui.value = value; ui.dirty = true;
    scheduleDraft(); scheduleFileSave(); updateStat(); refreshUndoState();
  };
  const undoEdit = (redo = false) => {
    if (ui.pending) return;   // 未确认的改写先保留或回滚，撤销栈以它为准
    const from = redo ? ui.redo : ui.undo, to = redo ? ui.undo : ui.redo;
    if (!from.length) return;
    to.push(snapshot()); const entry = from.pop();
    setText(entry.value, false); area.focus(); area.setSelectionRange(entry.start, entry.end); rememberSelection();
    refreshUndoState();
  };

  // 离开本页 / 切栏目时：草稿与文件都立刻落盘
  const flushNow = () => {
    clearTimeout(draftTimer);
    clearTimeout(fileTimer);
    const done = async () => { writeDraft(); await saveNow('state'); };
    if (ui.path && ui.dirty) return autosaveFile().then(done, done);   // 先落文件，草稿再记录真实状态
    return done();
  };

  const saveLocal = async () => {
    clearTimeout(fileTimer);
    if (!ui.path) {
      askDialog(i18n.t('common.save'), i18n.t('common.filename'),
        i18n.t('defaults.text.draft_prefix') + new Date().toISOString().slice(0, 10) + '.txt', async value => {
          let name = value.trim();
          if (!name) return;
          if (!/\.(txt|md)$/i.test(name)) name += '.txt';
          ui.path = name.replace(/[\\/]/g, '_');
          refreshHint(); await saveLocal();
        });
      return;
    }
    if (!await saveToFile(ui.path, ui.value, false)) return;
    writeDraft();
    await refreshFiles();
    writeDraft();          // refreshFiles 换掉了 state.db.state，把草稿重新贴回去
    refreshHint();
  };

  // ── 文本清理 / 查找替换 ───────────────────
  const ops = [
    [i18n.t('manuscript.clean_remove_empty'), t => t.split('\n').filter(l => l.trim() !== '').join('\n')],
    [i18n.t('manuscript.clean_merge_empty'), t => t.replace(/\n{3,}/g, '\n\n')],
    [i18n.t('manuscript.clean_trim_indent'), t => t.split('\n').map(l => l.replace(/^[　 \t]+/, '')).join('\n')],
    [i18n.t('manuscript.clean_trim'), t => t.trim()],
    [i18n.t('manuscript.clean_fullwidth_space'), t => t.replace(/　/g, ' ')],
    [i18n.t('manuscript.clean_cn_quotes'), t => t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")]
  ];

  const transformText = fn => {
    const start = ui.selectionStart || 0, end = ui.selectionEnd || 0;
    if (processSelection.checked && end > start) {
      const text = fn(ui.value.slice(start, end));
      setText(ui.value.slice(0, start) + text + ui.value.slice(end));
      area.setSelectionRange(start, start + text.length); rememberSelection();
    } else setText(fn(ui.value));
  };
  const openFindReplace = () => {
    const find = h('input', { type: 'text', placeholder: i18n.t('common.find') });
    const repl = h('input', { type: 'text', placeholder: i18n.t('common.replace_with') });
    const all = h('input', { type: 'checkbox', checked: true });
    const body = h('div', null,
      h('div', { class: 'field' }, h('label', { text: i18n.t('common.find') }), find),
      h('div', { class: 'field' }, h('label', { text: i18n.t('common.replace_with') }), repl),
      h('label', { class: 'check' }, all, i18n.t('manuscript.replace_all')));
    const m = modal(i18n.t('manuscript.find_replace'), body, [
      h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() }),
      h('button', {
        class: 'primary', text: i18n.t('common.replace'),
        onclick: () => {
          if (!find.value) return;
          transformText(text => all.checked ? text.split(find.value).join(repl.value) : text.replace(find.value, repl.value));
          m.close();
        }
      })
    ]);
  };

  // ── 导入至章节 ───────────────────────────
  const importToChapter = () => {
    if (ui.pending) { toast(i18n.t('manuscript.ai_pending_block'), 'err'); return; }
    if (!ui.value.trim()) { toast(i18n.t('manuscript.nothing_export'), 'err'); return; }
    const name = h('input', {type:'text', value:ui.path ? manuscriptShortName(ui.path).replace(/\.(txt|md)$/i, '') : '',
      'aria-label':i18n.t('manuscript.chapter_name')});
    const dialog = modal(i18n.t('manuscript.to_chapter'), h('div', {class:'field'},
      h('label', {text:i18n.t('manuscript.chapter_name')}), name), [
      h('button', {text:i18n.t('common.cancel'), onclick:() => dialog.close()}),
      h('button', {class:'primary', text:i18n.t('manuscript.to_chapter'), dataset:{noclose:'1'}, onclick:async e => {
        if (!name.value.trim()) { name.focus(); return; }
        e.target.disabled = true;
        try {
          await api('/api/chapters', {method:'POST', body:{name:name.value.trim(),content:ui.value}});
          await refreshFiles(); dialog.close(); toast(i18n.t('manuscript.chapter_saved'), 'ok');
        } catch (err) { toast(err.message, 'err'); e.target.disabled = false; }
      }})]);
    name.focus();
  };

  // ═══════════════════════════════════════════
  // 润色修订 Agent：AI 辅助的唯一形态
  // ═══════════════════════════════════════════
  const scopeText = (scope, chars) => i18n.t(
    scope === 'document' ? 'manuscript.ai_scope_document' : 'manuscript.ai_scope_selection',
    { count: chars });

  let assistantPrompt = ui.assistantPrompt || '';
  let chatInput = null;
  let sendBtn = null, stopBtn = null;

  // 修订期间正文会整段重设，textarea 的滚动位置别跟着跳回顶部。
  const applyValue = value => {
    const top = area.scrollTop;
    if (area.value !== value) area.value = value;
    if (area.scrollTop !== top) area.scrollTop = top;
    syncLayer();
  };

  const paintPending = () => {
    if (!area.isConnected) return;
    area.readOnly = !!ui.pending;
    applyValue(ui.value);
    manuscriptToggleClass(editBox, 'has-pending', !!ui.pending);
    updateLayerText();
    if (!layerIns) buildLayer();
    updateStat();
  };

  // 生成中把「发送」换成「停止」，结束再换回来（不重排整个页面）。
  const setRunningUi = () => {
    const running = revisionBusy();
    if (sendBtn) { sendBtn.hidden = running; sendBtn.disabled = running; }
    if (stopBtn) { stopBtn.hidden = !running; }
  };

  // ═══════════════════════════════════════════
  // 润色修订 Agent：许愿 → 需求卡 → 样例 → 批量 → 审核 → 确认/回滚
  // ═══════════════════════════════════════════
  let revisionRun = null;
  let revisionBox = null;
  let revisionPaint = () => {};
  const revisionBusy = () => !!revisionRun;
  const revisionStop = async () => {
    if (!revisionRun) return;
    try { await api('/api/revision/cancel', { method: 'POST', body: {} }); }
    catch (e) { /* 可能刚好结束了，忽略 */ }
    revisionRun.controller.abort();
  };

  // 服务端给出每段的 diff；这里把「改写后的段落」映射回整篇的字符区间，
  // 高亮层就能一次标出多处改动，而不是把全文涂绿。
  const revisionRanges = view => {
    const text = String((view.doc || {}).text || '');
    let cursor = 0;
    const ranges = [];
    (view.changes || []).forEach(change => {
      const after = String(change.after || '');
      if (!after) return;
      const index = text.indexOf(after, cursor);
      if (index >= 0) {
        ranges.push({ start: index, end: index + after.length });
        cursor = index + after.length;
      }
    });
    return ranges;
  };

  const applyRevisionView = view => {
    if (!view || !view.doc) return;
    const text = String(view.doc.text || '');
    if (ui.pending && view.state === 'DONE' && view.accepted) {
      // 用户确认：当前 pending 变成一次撤销点，正文保持不变。
      manuscriptFinishEdit(ui);
      ui.pending = null;
      if (area.isConnected) {
        area.readOnly = false;
        manuscriptToggleClass(editBox, 'has-pending', false);
        applyValue(ui.value); buildLayer(); updateStat(); refreshUndoState();
      }
      scheduleDraft(); scheduleFileSave(); persistNow();
      return;
    }
    if (ui.pending) manuscriptRevertEdit(ui);   // 回到这次修订前的正文
    const confirming = view.state === 'USER_CONFIRM_FINAL' && (view.changes || []).length > 0;
    if (confirming) {
      const pending = manuscriptStartEdit(ui, 0, ui.value.length);
      manuscriptSetEditText(ui, text);
      pending.status = 'done';
      pending.revision = true;
      pending.sessionId = view.id;
      pending.ranges = revisionRanges(view);
      area.readOnly = true;
      if (area.isConnected) paintPending();
    } else {
      if (text !== ui.value) { ui.value = text; ui.dirty = true; }
      area.readOnly = false;
      if (area.isConnected) {
        applyValue(ui.value);
        manuscriptToggleClass(editBox, 'has-pending', false);
        buildLayer(); updateStat(); refreshUndoState();
      }
    }
    scheduleDraft(); scheduleFileSave(); persistNow();
  };

  const revisionHandlers = {
    answer: optionId => revisionExecute([{ step: 'answer', extra: { option_id: optionId } }]),
    startSample: () => revisionExecute([{ step: 'sample' }]),
    startBatch: () => revisionExecute([{ step: 'batch' }]),
    sampleChoice: (choice, feedback) => revisionExecute([{
      step: 'sample_choice', extra: { choice, feedback: feedback || '' } }]),
    accept: () => revisionExecute([{ step: 'accept' }]),
    rerun: () => revisionExecute([{ step: 'rerun' }]),
    rollbackVersion: () => revisionExecute([{ step: 'rollback', extra: { previous: true } }]),
    rollbackParagraph: paragraphId => revisionExecute([{
      step: 'rollback', extra: { paragraph_ids: [paragraphId], to_version: 0 } }]),
    focusIncrement: () => { if (chatInput) chatInput.focus(); },
    manual: () => toast(i18n.t('revision.manual_issues')),
    restart: revisionRestart
  };

  function revisionRestart() {
    if (!ui.revisionId) return;
    confirmDialog(i18n.t('revision.reset'), i18n.t('revision.reset_confirm'), async () => {
      const id = ui.revisionId;
      ui.revisionId = '';
      ui.revision = null;
      if (ui.pending && ui.pending.revision) { manuscriptRevertEdit(ui); ui.pending = null; }
      area.readOnly = false;
      if (area.isConnected) {
        applyValue(ui.value);
        manuscriptToggleClass(editBox, 'has-pending', false);
        buildLayer(); updateStat(); refreshUndoState();
      }
      persistNow(); revisionPaint();
      try { await api('/api/revision/delete', { method: 'POST', body: { id } }); }
      catch (e) { /* 已删除或会话不存在 */ }
    });
  }

  /**
   * 顺序执行一步或多步 Agent 操作（plan 后如果是「直接接受」会自动接 batch）。
   * 期间只接收 stage 帧刷新进度，不重排整页。
   */
  const revisionExecute = async requests => {
    if (revisionBusy()) return;
    if (!requests || !requests.length) return;
    const controller = new AbortController();
    revisionRun = { controller };
    ui.revisionRunning = true;
    ui.revisionStage = null;
    setRunningUi();
    revisionPaint();
    status(i18n.t('revision.running'), 'busy');
    try {
      const queue = requests.slice();
      while (queue.length) {
        const item = queue.shift();
        const body = {
          step: item.step,
          session_id: ui.revisionId || '',
          model: ui.model || defaultModelName() || '',
          effort: ui.effort || '',
          ...(item.extra || {})
        };
        const view = await streamRevision(body, controller.signal, frame => {
          if (frame.type === 'stage') {
            ui.revisionStage = frame;
            revisionPaint();
          }
        });
        ui.revision = view;
        ui.revisionId = view.id;
        applyRevisionView(view);
        revisionPaint();
        persistNow();
        if (view.auto_step === 'batch' && view.state === 'LOCATE' && !view.question) {
          queue.push({ step: 'batch' });
        }
      }
      const state = ui.revision && ui.revision.state;
      status(i18n.t(state === 'DONE' ? 'revision.accepted' : 'revision.state.user_confirm_final'), 'ok');
    } catch (e) {
      const stopped = !!e?.cancelled || e?.name === 'AbortError' ||
        !!(revisionRun && revisionRun.controller.signal.aborted);
      if (stopped) {
        status(i18n.t('revision.cancelled'), 'ok');
      } else {
        status(i18n.t('revision.failed'), 'err');
        toast(i18n.t('revision.failed_reason', { reason: e.message }), 'err');
      }
    } finally {
      revisionRun = null;
      ui.revisionRunning = false;
      ui.revisionStage = null;
      setRunningUi();
      revisionPaint();
      persistNow();
    }
  };

  const sendRevisionWish = () => {
    if (revisionBusy()) return;
    const promptText = String(assistantPrompt || '').trim();
    if (!promptText) { toast(i18n.t('manuscript.ai_empty_prompt'), 'err'); return; }
    if (ui.pending && !ui.pending.revision) {
      toast(i18n.t('manuscript.ai_pending_block'), 'err');
      return;
    }
    let session = ui.revision;
    if (session && session.doc && session.doc.path && ui.path &&
        session.doc.path !== ui.path) {
      ui.revision = null;
      ui.revisionId = '';
      session = null;
    }
    assistantPrompt = '';
    ui.assistantPrompt = '';
    if (chatInput) chatInput.value = '';
    if (!session) {
      revisionExecute([{
        step: 'plan',
        extra: {
          prompt: promptText,
          source_text: ui.value,
          path: ui.path || '',
          chapter: ui.path ? manuscriptShortName(ui.path) : '',
          selection: { start: ui.selectionStart || 0, end: ui.selectionEnd || 0 }
        }
      }]);
      return;
    }
    if (session.state === 'DONE' || session.state === 'USER_CONFIRM_FINAL') {
      revisionExecute([{ step: 'increment', extra: { prompt: promptText } }]);
      return;
    }
    if (session.state === 'USER_CONFIRM_SAMPLE' && session.sample &&
        session.sample.status === 'pending') {
      // 样例还没确认时，输入框里的内容当作对样例的意见。
      assistantPrompt = promptText;
      revisionExecute([{
        step: 'sample_choice',
        extra: { choice: 'feedback', feedback: promptText }
      }]);
      return;
    }
    if (session.state === 'LOCATE') {
      // 需求卡已经生成、还没开始改：此时再补一句要求，直接重做计划。
      revisionExecute([{ step: 'plan', extra: { prompt: promptText } }]);
      return;
    }
    toast(i18n.t('revision.busy'), 'err');
  };

  const assistantPanel = () => {
    const session = ui.revision;
    const panel = h('aside', { class: 'manuscript-agent revision-mode',
      'aria-label': i18n.t('revision.panel_title') });
    const running = revisionBusy();
    panel.appendChild(h('header', { class: 'manuscript-agent-head' },
      h('div', { class: 'manuscript-agent-title' },
        h('h2', { text: i18n.t('revision.panel_title') }),
        h('span', { class: 'small muted', text: i18n.t('revision.panel_subtitle') })),
      h('button', {
        class: 'manuscript-agent-close', text: '×', title: i18n.t('common.close'),
        'aria-label': i18n.t('common.close'),
        onclick: () => { ui.assistant = false; writeDraft(); touch('state', true); renderMain(); }
      })));
    revisionBox = h('div', { class: 'revision-flow', role: 'log', 'aria-live': 'polite' });
    panel.appendChild(revisionBox);
    chatInput = h('textarea', {
      rows: 2, class: 'manuscript-agent-input', value: assistantPrompt,
      'aria-label': i18n.t('revision.placeholder'),
      placeholder: i18n.t('revision.placeholder'),
      oninput: e => { assistantPrompt = e.target.value; ui.assistantPrompt = assistantPrompt; autoGrow(e.target); },
      onkeydown: e => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
          e.preventDefault();
          sendRevisionWish();
        }
      }
    });
    const input = chatInput;
    const scope = () => {
      const range = manuscriptEditRange(ui);
      return scopeText(range.scope, range.text.length);
    };
    const scopeNode = h('span', { class: 'small muted manuscript-agent-scope', text: scope() });
    area.addEventListener('keyup', () => { scopeNode.textContent = scope(); });
    area.addEventListener('mouseup', () => { scopeNode.textContent = scope(); });
    const menu = aiModelEffortMenu({
      model: () => ui.model || defaultModelName(),
      setModel: name => { ui.model = name; writeDraft(); touch('state', true); },
      effort: () => ui.effort || 'medium',
      setEffort: name => { ui.effort = name; writeDraft(); touch('state', true); }
    });
    const followUp = session &&
      (session.state === 'DONE' || session.state === 'USER_CONFIRM_FINAL');
    sendBtn = h('button', {
      class: 'primary agent-send',
      text: i18n.t(followUp ? 'revision.increment_send' : 'revision.send'),
      title: 'Ctrl+Enter', hidden: running,
      onclick: sendRevisionWish
    });
    stopBtn = h('button', {
      class: 'agent-send agent-stop', text: i18n.t('workstation.stop'),
      hidden: !running, onclick: revisionStop
    });
    panel.appendChild(h('div', { class: 'manuscript-agent-compose' },
      input,
      h('div', { class: 'manuscript-agent-tools' },
        scopeNode, h('span', { class: 'spacer' }), menu, sendBtn, stopBtn),
      h('div', { class: 'small muted manuscript-agent-hint',
        text: i18n.t('revision.hint') })));
    revisionPaint = () => {
      if (!revisionBox || !revisionBox.isConnected) return;
      if (sendBtn) {
        const current = ui.revision;
        const follow = !!(current && (current.state === 'DONE' ||
          current.state === 'USER_CONFIRM_FINAL'));
        sendBtn.textContent = i18n.t(follow ? 'revision.increment_send' : 'revision.send');
      }
      clear(revisionBox);
      revisionBox.appendChild(revisionFlowNode(ui.revision,
        { running: ui.revisionRunning, stage: ui.revisionStage }, revisionHandlers));
    };
    revisionPaint();
    // 对话框高度可调：拖底部把手改变高度，正文栏跟着长高；双击恢复默认。
    const workspaceOf = () => (typeof panel.closest === 'function' ? panel.closest('.manuscript-workspace') : null);
    const applyHeight = value => {
      const viewport = (typeof window !== 'undefined' && window.innerHeight) || 800;
      const next = Math.max(320, Math.min(Math.round(viewport * 0.9), Math.round(value)));
      const target = workspaceOf();
      if (target && target.style && typeof target.style.setProperty === 'function') {
        target.style.setProperty('--agent-h', next + 'px');
      }
      ui.assistantHeight = next;
      return next;
    };
    const currentHeight = () => {
      const box = typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : null;
      return (box && box.height) || ui.assistantHeight || 480;
    };
    const resizer = h('div', {
      class: 'manuscript-agent-resizer', role: 'separator', tabindex: '0',
      'aria-orientation': 'horizontal', 'aria-label': i18n.t('manuscript.agent_resize'),
      title: i18n.t('manuscript.agent_resize'),
      onpointerdown: event => {
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault();
        const startY = event.clientY;
        const startHeight = currentHeight();
        const pointerId = event.pointerId;
        // 握把在面板底边：跟着指针走，向下拖变高、向上拖变矮。
        const move = e => { applyHeight(startHeight + (e.clientY - startY)); };
        const finish = () => {
          resizer.removeEventListener('pointermove', move);
          resizer.removeEventListener('pointerup', finish);
          resizer.removeEventListener('pointercancel', finish);
          try { resizer.releasePointerCapture?.(pointerId); } catch (e) { /* 指针已释放 */ }
          writeDraft(); touch('state', true);
        };
        try { resizer.setPointerCapture?.(pointerId); } catch (e) { /* 部分环境不支持指针捕获 */ }
        resizer.addEventListener('pointermove', move);
        resizer.addEventListener('pointerup', finish);
        resizer.addEventListener('pointercancel', finish);
      },
      onkeydown: event => {
        // 与拖动同向：↓ 把底边往下推、变高；↑ 变矮。
        const step = event.key === 'ArrowDown' ? 32 : event.key === 'ArrowUp' ? -32 : 0;
        if (!step) return;
        event.preventDefault();
        applyHeight(currentHeight() + step);
        writeDraft(); touch('state', true);
      },
      ondblclick: () => {
        ui.assistantHeight = 0;
        const target = workspaceOf();
        if (target && target.style && typeof target.style.removeProperty === 'function') {
          target.style.removeProperty('--agent-h');
        }
        writeDraft(); touch('state', true);
      }
    });
    panel.appendChild(resizer);
    // 输入框按内容长高（最多到 CSS 的 max-height），长提示词不必在两条里挤。
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => autoGrow(chatInput));
    return panel;
  };

  // ── 页面 ─────────────────────────────────
  main.appendChild(pageHead(i18n.t('nav.text'), i18n.t('manuscript.page_desc')));
  main.appendChild(chapterBar());

  const processSelection = h('input', {type:'checkbox', checked:true});
  const cleanTools = h('details', {class:'manuscript-process-tools'});
  cleanTools.appendChild(h('summary', {text:i18n.t('manuscript.process_tools')}));
  cleanTools.appendChild(h('div', {class:'process-tools-body'},
    h('label', {class:'check small'}, processSelection, i18n.t('manuscript.selection_scope')),
    h('div', {class:'inline process-tools-actions'},
      h('button', {class:'mini', text:i18n.t('manuscript.find_replace'), onclick:openFindReplace}),
      ops.map(([label, fn]) => h('button', {class:'mini', text:label, onclick:() => transformText(fn)})))));
  const undoBtn = h('button', {text:i18n.t('manuscript.undo'), title:'Ctrl+Z', onclick:() => undoEdit()});
  const redoBtn = h('button', {text:i18n.t('manuscript.redo'), title:'Ctrl+Shift+Z', onclick:() => undoEdit(true)});
  refreshUndoState = () => { undoBtn.disabled = !ui.undo.length; redoBtn.disabled = !ui.redo.length; };
  refreshUndoState();
  // 全书导出：按章节栏的顺序合并，后端负责书名页、章节标题与段落排版。
  const openBookExport = () => {
    let format = 'txt';
    const options = [
      ['txt', 'book.format_txt', 'book.format_txt_desc'],
      ['md', 'book.format_md', 'book.format_md_desc'],
      ['docx', 'book.format_docx', 'book.format_docx_desc']
    ];
    const buttons = [];
    const pick = id => {
      format = id;
      buttons.forEach(button => {
        const on = button.dataset.format === id;
        button.classList.toggle('on', on);
        button.setAttribute('aria-pressed', String(on));
      });
    };
    const picker = h('div', { class: 'book-format-picker', role: 'radiogroup', 'aria-label': i18n.t('book.format') },
      options.map(([id, label, desc]) => {
        const button = h('button', {
          type: 'button', class: 'book-format-option', dataset: { format: id },
          'aria-pressed': String(id === format), onclick: () => pick(id)
        }, h('strong', { text: i18n.t(label) }), h('span', { text: i18n.t(desc) }));
        buttons.push(button);
        return button;
      }));
    pick(format);
    const body = h('div', { class: 'book-export' },
      h('p', { class: 'small muted', text: i18n.t('book.export_desc') }),
      picker,
      h('p', { class: 'small muted', text: i18n.t('book.chapter_count', { count: bookChapterCount() }) }),
      h('p', { class: 'small muted', text: i18n.t('book.export_hint') }));
    const exportButton = h('button', {
      class: 'primary', text: i18n.t('common.export'), dataset: { noclose: '1' },
      onclick: async () => {
        exportButton.disabled = true;
        try {
          if (!await flushFile()) { exportButton.disabled = false; return; }
          const result = await api('/api/book/export', { method: 'POST', body: { format } });
          toast(i18n.t('manuscript.exported_size', {
            path: result.path, size: ((result.size || 0) / 1024).toFixed(1)
          }), 'ok');
          dialog.close();
        } catch (error) {
          toast(i18n.t('common.export_failed_reason', { reason: error.message }), 'err');
          exportButton.disabled = false;
        }
      }
    });
    const dialog = modal(i18n.t('book.export_title'), body, [
      h('button', { text: i18n.t('common.cancel'), onclick: () => dialog.close() }),
      exportButton
    ], null, { size: 'form' });
  };
  const toolbar = h('div', {class:'manuscript-toolbar'},
    h('button', {
      class: 'primary manuscript-ai-toggle' + (ui.assistant ? ' on' : ''),
      text: i18n.t('manuscript.ai_assist'), 'aria-pressed': String(!!ui.assistant),
      onclick: () => {
        ui.assistant = !ui.assistant;
        writeDraft(); touch('state', true);
        renderMain();
        if (ui.assistant && typeof document.querySelector === 'function') {
          requestAnimationFrame(() => document.querySelector('.manuscript-agent-input')?.focus());
        }
      }
    }),
    undoBtn,
    redoBtn,
    h('span', {class:'toolbar-sep'}),
    h('button', {text:i18n.t('common.save'), onclick:saveLocal}),
    h('button', {text:i18n.t('manuscript.export_txt_btn'), onclick:() => exportAs(ui.value)}),
    h('button', {text:i18n.t('book.export_title'), onclick:openBookExport}),
    h('button', {text:i18n.t('manuscript.to_chapter'), onclick:importToChapter}));
  const workspace = h('div', { class: 'manuscript-workspace' + (ui.assistant ? '' : ' assistant-off') },
    h('div', { class: 'manuscript-main' }, editBox),
    ui.assistant ? assistantPanel() : null);
  if (ui.assistant && ui.assistantHeight > 0 && workspace.style &&
      typeof workspace.style.setProperty === 'function') {
    const viewport = (typeof window !== 'undefined' && window.innerHeight) || 800;
    const height = Math.max(320, Math.min(Math.round(viewport * 0.9), ui.assistantHeight));
    workspace.style.setProperty('--agent-h', height + 'px');
  }
  const panel = h('div', {class:'card manuscript-editor-panel'},
    toolbar, cleanTools, h('div', {class:'manuscript-document-name'}, pathHint), workspace, statLine);
  main.appendChild(panel);

  area.scrollTop = ui.scrollTop || 0;
  refreshHint();
  updateStat();
  buildLayer();
  if (ui.dirty && ui.path) scheduleFileSave();   // 上次没写完的，回到本页就补上

  // 高亮层要跟正文完全重合：滚动、输入和窗口尺寸变化都重新对齐。
  if (typeof ResizeObserver !== 'undefined' && area.parentElement) {
    const observer = new ResizeObserver(() => syncLayer());
    observer.observe(area);
    state.ui.textObserver = observer;
  }

  // 生成期间：禁用全部控件，并盖一层全屏锁（模型/设定生成等会用到）。
  if (state.ui.busy) {
    main.querySelectorAll('input, textarea, select, button').forEach(el => { el.disabled = true; });
    main.appendChild(h('div', { class: 'work-lock' },
      h('div', { class: 'work-lock-box' },
        h('div', { class: 'spinner' }),
        h('strong', { text: i18n.t('manuscript.lock_title') }),
        h('div', { class: 'small muted', text: i18n.t('manuscript.lock_hint') }))));
  }

  // 切到别的栏目时（go()）把草稿和文件都立刻落盘
  state.ui.leave = { view: 'text', fn: () => {
    if (state.ui.textObserver) { state.ui.textObserver.disconnect(); state.ui.textObserver = null; }
    return flushNow();
  } };

  // 从 AI 工作站点「前往稿件处理」进来：直接打开那一章。
  const pendingChapter = state.ui.pendingChapter;
  if (pendingChapter && pendingChapter.novel === state.activeNovelId) {
    state.ui.pendingChapter = null;
    loadChapter(pendingChapter.rel, pendingChapter.name);
  }

  // 刷新页面后恢复修订会话：结构化的需求卡、diff、审核问题全部来自服务端。
  if (ui.assistant && ui.revisionId && !ui.revision) {
    api('/api/revision/session?id=' + encodeURIComponent(ui.revisionId)).then(r => {
      if (!r.session) { ui.revisionId = ''; writeDraft(); return; }
      if (r.session.doc.path && ui.path && r.session.doc.path !== ui.path) return;
      ui.revision = r.session;
      applyRevisionView(r.session);
      revisionPaint();
      persistNow();
    }).catch(() => { /* 会话已删除时保持空面板，等用户重新许愿 */ });
  }
}

// ═══════════════════════════════════════════
// 导出 / 打开文件（沿用原文本面板的工具）
// ═══════════════════════════════════════════
function exportAs(content) {
  let cwd = state.paths.export || '';
  const pathInput = h('input', { type: 'text', value: cwd });
  const nameInput = h('input', { type: 'text', placeholder: i18n.t('manuscript.filename_placeholder'), value: i18n.t('defaults.text.draft_prefix') + new Date().toISOString().slice(0, 10) + '.txt' });
  const encSel = h('select', null, [
    ['utf-8', i18n.t('manuscript.enc_utf8')], ['utf-8-sig', i18n.t('manuscript.enc_utf8_bom')], ['gbk', i18n.t('manuscript.enc_gbk')]
  ].map(([v, l]) => h('option', { value: v, text: l })));
  const dirList = h('div', { class: 'list scroll', style: { maxHeight: '240px' } });

  const load = async (path) => {
    try {
      const r = await api('/api/io/browse?path=' + encodeURIComponent(path || ''));
      cwd = r.path;
      pathInput.value = r.path;
      clear(dirList);
      if (r.parent) dirList.appendChild(h('div', { class: 'list-item', onclick: () => load(r.parent) }, h('div', { class: 'name', text: i18n.t('manuscript.up_level') })));
      if (r.shortcut) dirList.appendChild(h('div', { class: 'list-item', onclick: () => load(r.shortcut.path) }, h('div', { class: 'name', text: '🏠 ' + r.shortcut.name })));
      (r.dirs || []).forEach(d => dirList.appendChild(h('div', { class: 'list-item', onclick: () => load(d.path) }, h('div', { class: 'name', text: '📁 ' + d.name }))));
      (r.files || []).forEach(f => dirList.appendChild(h('div', { class: 'list-item' }, h('div', { class: 'name muted', text: f.name }), h('div', { class: 'meta', text: (f.size / 1024).toFixed(1) + 'KB' }))));
    } catch (e) { toast(i18n.t('manuscript.access_failed_reason', { reason: e.message }), 'err'); }
  };

  const body = h('div', null,
    h('div', { class: 'field' }, h('label', { text: i18n.t('manuscript.dir_label') }), pathInput),
    dirList,
    h('div', { class: 'inline', style: { marginTop: '10px' } },
      h('div', { class: 'field', style: { flex: '1' } }, h('label', { text: i18n.t('common.filename') }), nameInput),
      h('div', { class: 'field' }, h('label', { text: i18n.t('manuscript.encoding') }), encSel)));

  const m = modal(i18n.t('manuscript.export_txt'), body, [
    h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() }),
    h('button', {
      class: 'primary', text: i18n.t('common.export'), dataset: { noclose: '1' },
      onclick: async () => {
        let dir = pathInput.value.trim();
        let name = nameInput.value.trim() || 'untitled.txt';
        if (!/\.(txt|md)$/i.test(name)) name += '.txt';
        const full = dir.replace(/[\\/]+$/, '') + '/' + name;
        try {
          const request={path:full,content,encoding:encSel.value};
          let res=await api('/api/io/export',{method:'POST',body:request});
          if(res.exists){
            confirmDialog(i18n.t('common.export'),i18n.t('records.overwrite_confirm',{path:res.path}),async()=>{
              try{
                res=await api('/api/io/export',{method:'POST',body:{...request,overwrite:true}});
                toast(i18n.t('common.exported_to',{path:res.path}),'ok');m.close();
              }catch(error){toast(error.message,'err');}
            });
            return;
          }
          toast(i18n.t('manuscript.exported_size', { path: res.path, size: (res.size / 1024).toFixed(1) }), 'ok');
          m.close();
        } catch (e) { toast(i18n.t('common.export_failed_reason', { reason: e.message }), 'err'); }
      }
    })
  ]);
  load(cwd);
}

function browseOpen(onPick) {
  let cwd = state.paths.root || '';
  const pathInput = h('input', { type: 'text', value: cwd });
  const dirList = h('div', { class: 'list scroll', style: { maxHeight: '360px' } });
  const load = async (path) => {
    try {
      const r = await api('/api/io/browse?path=' + encodeURIComponent(path || ''));
      cwd = r.path;
      pathInput.value = r.path;
      clear(dirList);
      if (r.parent) dirList.appendChild(h('div', { class: 'list-item', onclick: () => load(r.parent) }, h('div', { class: 'name', text: i18n.t('manuscript.up_level') })));
      if (r.shortcut) dirList.appendChild(h('div', { class: 'list-item', onclick: () => load(r.shortcut.path) }, h('div', { class: 'name', text: '🏠 ' + r.shortcut.name })));
      (r.dirs || []).forEach(d => dirList.appendChild(h('div', { class: 'list-item', onclick: () => load(d.path) }, h('div', { class: 'name', text: '📁 ' + d.name }))));
      (r.files || []).forEach(f => dirList.appendChild(h('div', {
        class: 'list-item',
        onclick: () => { m.close(); onPick(f.path); }
      }, h('div', { class: 'name', text: '📄 ' + f.name }), h('div', { class: 'meta', text: (f.size / 1024).toFixed(1) + 'KB' }))));
    } catch (e) { toast(i18n.t('manuscript.access_failed_reason', { reason: e.message }), 'err'); }
  };
  const m = modal(i18n.t('manuscript.open_file'), h('div', null,
    h('div', { class: 'field' }, h('label', { text: i18n.t('manuscript.current_dir') }), pathInput),
    dirList), [h('button', { text: i18n.t('common.cancel'), onclick: () => m.close() })]);
  load(cwd);
}
