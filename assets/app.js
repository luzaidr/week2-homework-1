/* =========================================================
   契约罗盘 · 页面交互
   ========================================================= */
(function () {
  'use strict';

  const E = window.ContractEngine;
  const AI = window.ContractAI;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const RESULT_VISIBLE_LIMIT = 5;

  const state = {
    contract: null,
    busy: false,
    querySeq: 0,
    responseSeq: 0,
    activeRecordId: null,
    activeBlockLine: null,
    activeResult: null,
    currentResponse: null,
    responses: new Map(),
    expandedGroups: new Set(),
    synonymsEnabled: true,
    modalPrevFocus: null,
    aiModalPrevFocus: null,
    toastTimer: null,
    ai: {
      serverAvailable: false,
      available: false,
      enabled: false,
      initialized: false,
      model: '',
      modelName: '',
      modelList: [],
      keyHint: ''
    }
  };

  const els = {};

  /* ---------------- tiny DOM helpers ---------------- */

  function $(id) {
    return document.getElementById(id);
  }

  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function append(parent, child) {
    if (child) parent.appendChild(child);
    return child;
  }

  function icon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.appendChild(use);
    return svg;
  }

  function clearNode(node) {
    if (node) node.replaceChildren();
  }

  function cloneData(value) {
    if (typeof window.structuredClone === 'function') return window.structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(String(value));
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function formatTime(date) {
    const d = date || new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function formatDateTime(date) {
    const d = date || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day + ' ' + formatTime(d);
  }

  function formatRange(range) {
    if (!range) return '';
    const start = range.start || 0;
    const end = range.end || start;
    return start === end ? 'L' + start : 'L' + start + '–L' + end;
  }

  function extractExtension(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function sanitizeFileName(name) {
    return String(name || '合同').replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || '合同';
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /* ---------------- boot ---------------- */

  async function init() {
    cacheElements();
    state.synonymsEnabled = els.synonymToggle ? els.synonymToggle.checked : true;
    if (els.outlineToggle) els.outlineToggle.setAttribute('aria-expanded', 'false');
    bindEvents();
    await refreshAIStatus();

    if (!E) {
      showEmptyState('检索内核未加载，请刷新页面重试。');
      return;
    }

    const demo = window.DEMO_CONTRACT;
    if (demo) {
      try {
        loadContractData(cloneData(demo), { demo: true });
        return;
      } catch (error) {
        console.error(error);
        showEmptyState('示例合同载入失败，请导入一份合同。');
        return;
      }
    }
    showEmptyState();
  }

  function cacheElements() {
    const ids = [
      'app', 'workspace', 'sidebar', 'sidebarBackdrop', 'outlineToggle', 'newChatBtn', 'openImportBtn',
      'changeContractBtn', 'contractCard', 'statGrid', 'outlineCount', 'outline', 'agentContractPill',
      'chat', 'quickChips', 'queryForm', 'queryInput', 'sendBtn', 'synonymToggle', 'docContractTitle',
      'clearActiveBtn', 'topBtn', 'docContext', 'docScroll', 'docBody', 'contextPath', 'contextLines',
      'contextRevealBtn', 'importModal', 'closeImportBtn', 'tabFileBtn', 'tabPasteBtn', 'tabFile',
      'tabPaste', 'dropZone', 'fileInput', 'pasteInput', 'pasteCount', 'pasteLoadBtn', 'loadDemoBtn',
      'aiStatusBtn', 'aiStatusText', 'aiToggle', 'aiToggleText', 'aiSwitchLabel', 'aiModal', 'closeAiBtn',
      'aiConnectionNote', 'aiKeyInput', 'aiKeyToggle', 'aiKeyHint', 'aiModelSelect', 'aiModelHint',
      'aiSaveBtn', 'aiCancelBtn', 'aiClearBtn', 'toast', 'statusChip', 'agentStatus'
    ];
    for (const id of ids) {
      els[id] = $(id);
    }
  }

  /* ---------------- AI status & settings ---------------- */

  function setAIServerUnavailable() {
    state.ai.serverAvailable = false;
    state.ai.available = false;
    state.ai.enabled = false;
    state.ai.initialized = true;
    applyAIState();
  }

  function applyAIStatus(api, options) {
    const settings = options || {};
    const beforeAvailable = state.ai.available;
    state.ai.serverAvailable = true;
    state.ai.available = !!(api && api.has_key);
    state.ai.model = (api && api.model) || state.ai.model || 'deepseek-flash';
    state.ai.modelName = (api && api.model_name) || (api && api.model) || state.ai.model;
    state.ai.modelList = api && Array.isArray(api.models) ? api.models : state.ai.modelList;
    state.ai.keyHint = api && api.key_hint ? api.key_hint : '';
    if (!state.ai.available) {
      state.ai.enabled = false;
    } else if (settings.forceEnable) {
      state.ai.enabled = true;
    } else if (!beforeAvailable) {
      state.ai.enabled = true;
    }
    state.ai.initialized = true;
    applyAIState();
  }

  async function refreshAIStatus() {
    if (!AI || window.location.protocol === 'file:') {
      setAIServerUnavailable();
      return;
    }
    try {
      const api = await AI.getStatus();
      applyAIStatus(api);
    } catch (error) {
      setAIServerUnavailable();
    }
  }

  function applyAIState() {
    if (!els.aiStatusBtn) return;
    const available = state.ai.available;
    if (els.aiToggle) {
      els.aiToggle.checked = available && state.ai.enabled;
    }
    if (els.aiSwitchLabel) els.aiSwitchLabel.classList.remove('is-disabled');
    if (els.aiToggleText) {
      if (!state.ai.serverAvailable) els.aiToggleText.textContent = 'AI 不可用';
      else if (!available) els.aiToggleText.textContent = 'AI 未配置';
      else els.aiToggleText.textContent = 'AI 解读';
    }

    els.aiStatusBtn.classList.remove('is-connected', 'is-paused', 'is-local');
    let label = '本地规则';
    let stateClass = 'is-local';
    if (!state.ai.serverAvailable) {
      label = '本地规则';
      stateClass = 'is-local';
    } else if (!available) {
      label = 'AI 未配置';
      stateClass = 'is-local';
    } else if (!state.ai.enabled) {
      label = 'AI 已暂停';
      stateClass = 'is-paused';
    } else {
      label = 'AI 已连接';
      stateClass = 'is-connected';
    }
    els.aiStatusText.textContent = label;
    els.aiStatusBtn.classList.add(stateClass);
    els.aiStatusBtn.title = available
      ? ('DeepSeek · ' + state.ai.modelName + '。点击设置；AI 开启时会发送问题、合同目录和命中条款片段。')
      : (state.ai.serverAvailable
        ? '点击配置 DeepSeek API；当前为本地规则模式。'
        : '未连接本地服务；当前为本地规则模式。请通过启动.cmd打开页面。');
  }

  function openAISettingsModal() {
    state.aiModalPrevFocus = document.activeElement;
    renderAIModal();
    els.aiModal.hidden = false;
    window.requestAnimationFrame(function () {
      if (state.ai.serverAvailable) els.aiKeyInput.focus();
      else els.closeAiBtn.focus();
    });
  }

  function closeAISettingsModal() {
    if (els.aiModal.hidden) return;
    els.aiModal.hidden = true;
    els.aiKeyInput.value = '';
    els.aiKeyInput.type = 'password';
    els.aiKeyToggle.textContent = '显示';
    if (state.aiModalPrevFocus && typeof state.aiModalPrevFocus.focus === 'function') {
      try { state.aiModalPrevFocus.focus(); } catch (error) { /* ignore */ }
    }
  }

  function renderAIModal() {
    if (!els.aiModal) return;
    const server = state.ai.serverAvailable;
    const hasKey = state.ai.available;
    els.aiConnectionNote.textContent = '';
    els.aiConnectionNote.className = 'ai-connection';
    if (!server) {
      els.aiConnectionNote.classList.add('is-error');
      els.aiConnectionNote.textContent = '未连接到本地服务。请先双击“启动.cmd”打开页面，再在这里配置 AI；当前仍可使用本地条款检索与定位。';
    } else if (hasKey) {
      els.aiConnectionNote.classList.add('is-ok');
      els.aiConnectionNote.textContent = 'DeepSeek API 已连接，当前模型：' + (state.ai.modelName || state.ai.model) +
        '。如需更换密钥，填写新值后保存；留空则保留现有密钥。';
    } else {
      els.aiConnectionNote.classList.add('is-warn');
      els.aiConnectionNote.textContent = '尚未配置 DeepSeek API Key。填写密钥并点击“保存并测试”，验证通过后才会启用 AI。';
    }

    els.aiKeyInput.value = '';
    els.aiKeyInput.type = 'password';
    els.aiKeyInput.disabled = !server;
    els.aiKeyInput.placeholder = hasKey ? '留空保持当前密钥，输入新值可替换' : 'sk-...';
    els.aiKeyToggle.textContent = '显示';
    els.aiKeyToggle.disabled = !server;
    els.aiKeyHint.textContent = hasKey
      ? ('当前已保存：尾号 ' + (state.ai.keyHint || '****') + '（留空不修改）')
      : '当前：未配置';

    const fallbackModels = [
      { id: 'deepseek-flash', name: 'DeepSeek V4.1 Flash' },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' }
    ];
    const models = state.ai.modelList && state.ai.modelList.length ? state.ai.modelList : fallbackModels;
    clearNode(els.aiModelSelect);
    for (const model of models) {
      const option = make('option', '', model.name || model.id);
      option.value = model.id;
      els.aiModelSelect.appendChild(option);
    }
    const modelExists = models.some(function (model) { return model.id === state.ai.model; });
    els.aiModelSelect.value = modelExists ? state.ai.model : (models[0] ? models[0].id : '');
    els.aiModelSelect.disabled = !server;
    els.aiSaveBtn.disabled = !server;
    els.aiClearBtn.hidden = !(server && hasKey);
  }

  async function saveAISettings() {
    if (!state.ai.serverAvailable) {
      showToast('请先通过“启动.cmd”打开本地服务，再保存 AI 设置。', true);
      return;
    }
    const key = els.aiKeyInput.value.trim();
    const model = els.aiModelSelect.value || state.ai.model;
    if (!key && !state.ai.available) {
      showToast('请填写 DeepSeek API Key。', true);
      els.aiKeyInput.focus();
      return;
    }
    const oldLabel = els.aiSaveBtn.textContent;
    els.aiSaveBtn.disabled = true;
    els.aiSaveBtn.textContent = '正在验证…';
    try {
      const api = await AI.saveSettings({ api_key: key, model: model });
      applyAIStatus(api, { forceEnable: true });
      closeAISettingsModal();
      showToast('DeepSeek 已连接：' + (state.ai.modelName || state.ai.model) + (key ? '（密钥已验证）' : '（保留现有密钥）'));
      focusQuery();
    } catch (error) {
      showToast(error && error.message ? error.message : 'AI 设置保存失败。', true);
    } finally {
      els.aiSaveBtn.textContent = oldLabel;
      els.aiSaveBtn.disabled = !state.ai.serverAvailable;
    }
  }

  async function clearAISettings() {
    if (!state.ai.available) return;
    if (!window.confirm('确定移除本机保存的 DeepSeek API Key？移除后 AI 解读将关闭，本地检索仍可使用。')) return;
    const oldLabel = els.aiClearBtn.textContent;
    els.aiClearBtn.disabled = true;
    try {
      const api = await AI.saveSettings({ clear_key: true, model: state.ai.model });
      applyAIStatus(api, { forceEnable: false });
      renderAIModal();
      showToast('已移除本机保存的 DeepSeek API Key，AI 已关闭。');
    } catch (error) {
      showToast(error && error.message ? error.message : '移除密钥失败。', true);
    } finally {
      els.aiClearBtn.textContent = oldLabel;
      els.aiClearBtn.disabled = false;
    }
  }

  function toggleAIKeyVisibility() {
    if (els.aiKeyInput.disabled) return;
    const show = els.aiKeyInput.type === 'password';
    els.aiKeyInput.type = show ? 'text' : 'password';
    els.aiKeyToggle.textContent = show ? '隐藏' : '显示';
  }

  /* ---------------- contract loading ---------------- */

  function loadContractData(data, options) {
    if (!data || !Array.isArray(data.records)) throw new Error('合同数据不完整。');
    const contract = E.finalizeContract(data);
    if (!contract.stats.blocks) throw new Error('合同中没有可检索的文本。');
    const hasText = contract.records.some(function (rec) {
      return rec.blocks.some(function (block) {
        if (block.type === 'table') return (block.rows || []).some(function (row) { return row.join('').trim(); });
        return !block.toc && String(block.text || '').trim();
      });
    });
    if (!hasText) throw new Error('没有从合同里提取到文字。请检查文件是否为可复制的文本。');

    contract.isDemo = !!(options && options.demo);

    state.querySeq += 1;
    state.busy = false;
    state.contract = contract;
    state.currentResponse = null;
    state.activeRecordId = null;
    state.activeBlockLine = null;
    state.activeResult = null;
    state.responses.clear();
    state.expandedGroups = new Set();

    const firstGroup = contract._containers.find(function (container) {
      return container._children && container._children.length;
    });
    if (firstGroup) state.expandedGroups.add(firstGroup.id);

    resetConversation();
    renderAll();

    if (options && options.toast) {
      showToast('已载入《' + contract.title + '》，建立 ' + contract.stats.blocks + ' 个文本块索引。');
    }
  }

  function resetConversation() {
    state.querySeq += 1;
    state.busy = false;
    state.currentResponse = null;
    state.activeResult = null;
    state.responses.clear();
    setBusy(false);
    clearNode(els.chat);
    if (state.contract) {
      appendGreeting();
      renderQuickChips();
    } else {
      appendEmptyGreeting();
      clearNode(els.quickChips);
      els.quickChips.hidden = true;
    }
    els.queryInput.value = '';
    resizeInput();
  }

  function showEmptyState(message) {
    state.querySeq += 1;
    state.busy = false;
    state.contract = null;
    state.currentResponse = null;
    state.activeRecordId = null;
    state.activeBlockLine = null;
    state.activeResult = null;
    state.responses.clear();
    state.expandedGroups = new Set();

    clearNode(els.chat);
    els.queryInput.value = '';
    resizeInput();
    renderAll();
    appendEmptyGreeting();
    clearNode(els.quickChips);
    els.quickChips.hidden = true;
    setBusy(false);
    showToast(message || '请先导入一份合同。', true);
  }

  function renderAll() {
    renderContractCard();
    renderStats();
    renderOutline();
    renderDocument();
    updateContext();
    updateDocumentTitles();
  }

  function updateDocumentTitles() {
    const contract = state.contract;
    if (!contract) {
      els.docContractTitle.textContent = '尚未载入合同';
      els.docContractTitle.removeAttribute('title');
      els.agentContractPill.textContent = '尚未载入';
      els.agentContractPill.removeAttribute('title');
      document.title = '契约罗盘 · 长合同检索 Agent';
      return;
    }
    els.docContractTitle.textContent = contract.title || contract.name;
    els.docContractTitle.title = contract.name;
    els.agentContractPill.textContent = contract.name;
    els.agentContractPill.title = contract.name;
    document.title = (contract.title || '合同') + ' · 契约罗盘';
  }

  /* ---------------- sidebar: contract card & stats ---------------- */

  function renderContractCard() {
    clearNode(els.contractCard);
    const contract = state.contract;

    if (!contract) {
      const glyph = make('div', 'file-glyph', '—');
      const copy = make('div', 'contract-card-copy');
      copy.appendChild(make('p', 'contract-file-name', '尚未载入合同'));
      copy.appendChild(make('p', 'contract-project', '导入 Word / TXT / Markdown，或直接粘贴合同文本。'));
      const tags = make('div', 'contract-tags');
      tags.appendChild(make('span', 'tag', '等待输入'));
      copy.appendChild(tags);
      els.contractCard.appendChild(glyph);
      els.contractCard.appendChild(copy);
      return;
    }

    const ext = extractExtension(contract.name);
    let glyphText = 'TXT';
    if (ext === 'docx') glyphText = 'DOC';
    else if (ext === 'md' || ext === 'markdown') glyphText = 'MD';
    else if (!ext) glyphText = 'TXT';

    const glyph = make('div', 'file-glyph', glyphText);
    const copy = make('div', 'contract-card-copy');
    const name = make('p', 'contract-file-name', contract.name);
    name.title = contract.name;
    copy.appendChild(name);

    const projectText = contract.project || (contract.meta && (contract.meta['项目名称'] || contract.meta['合同编号'])) || '已建立条款级索引';
    copy.appendChild(make('p', 'contract-project', projectText));

    const tags = make('div', 'contract-tags');
    const sourceLabel = contract.isDemo ? '示例合同' : (contract.source === '粘贴文本' ? '粘贴文本' : '本地文件');
    tags.appendChild(make('span', 'tag ' + (contract.isDemo ? 'tag-accent' : 'tag-jade'), sourceLabel));
    if (ext) tags.appendChild(make('span', 'tag', ext.toUpperCase()));
    if (contract.stats.attachments) tags.appendChild(make('span', 'tag', contract.stats.attachments + ' 个附件'));
    if (contract.stats.sections) tags.appendChild(make('span', 'tag', contract.stats.sections + ' 个小节'));
    if (contract.stats.tables) tags.appendChild(make('span', 'tag', contract.stats.tables + ' 张表'));
    copy.appendChild(tags);

    els.contractCard.appendChild(glyph);
    els.contractCard.appendChild(copy);
  }

  function renderStats() {
    clearNode(els.statGrid);
    const contract = state.contract;
    const stats = contract ? contract.stats : { chapters: 0, clauses: 0, sections: 0, blocks: 0, attachments: 0 };
    const items = [
      {
        value: stats.chapters,
        label: '章 / 条',
        title: (stats.chapters || 0) + ' 个章/条' + (stats.attachments ? ' · ' + stats.attachments + ' 个附件' : '')
      },
      {
        value: (stats.clauses || 0) + (stats.sections || 0),
        label: '条款节',
        title: (stats.clauses || 0) + ' 个条款' + (stats.sections ? ' · ' + stats.sections + ' 个附件小节' : '')
      },
      {
        value: stats.blocks || 0,
        label: '文本块',
        title: '段落与表格合计'
      }
    ];
    for (const item of items) {
      const box = make('div', 'stat');
      box.title = item.title;
      box.appendChild(make('span', 'stat-number', Number(item.value || 0).toLocaleString('zh-CN')));
      box.appendChild(make('span', 'stat-label', item.label));
      els.statGrid.appendChild(box);
    }
  }

  /* ---------------- outline ---------------- */

  function getRecordById(id) {
    if (!state.contract) return null;
    return state.contract.records.find(function (rec) { return rec.id === id; }) || null;
  }

  function getOutlineLabelParts(rec) {
    let no = rec.no || '';
    const title = rec.title || '';
    if (rec.kind === 'section' && no) no += '、';
    if (rec.kind === 'preamble') no = '';
    if (rec.kind === 'heading') no = '';
    return { no: no, title: title || (rec.kind === 'preamble' ? '合同首部' : '') };
  }

  function makeOutlineRow(rec, hasChildren, isChild) {
    const row = make('button', 'outline-row ' + (isChild ? 'child-row' : (hasChildren ? 'group-row' : 'plain-row')));
    row.type = 'button';
    row.dataset.outlineRecord = rec.id;
    if (hasChildren) row.dataset.hasChildren = '1';
    if (hasChildren) row.setAttribute('aria-expanded', state.expandedGroups.has(rec.id) ? 'true' : 'false');
    if (state.activeRecordId === rec.id) {
      row.classList.add('is-active');
      row.setAttribute('aria-current', 'true');
    }

    if (hasChildren) {
      const chevron = make('span', 'outline-chevron');
      chevron.appendChild(icon('chevron'));
      row.appendChild(chevron);
    }

    const parts = getOutlineLabelParts(rec);
    const main = make('span', 'outline-row-main');
    if (parts.no) main.appendChild(make('span', 'outline-no', parts.no));
    if (parts.title) main.appendChild(make('span', 'outline-title', parts.title));
    if (!parts.no && !parts.title) main.appendChild(make('span', 'outline-title', '未命名条款'));
    row.appendChild(main);

    if (hasChildren) {
      row.appendChild(make('span', 'outline-badge', String(rec._children.length)));
    }
    return row;
  }

  function renderOutline() {
    const contract = state.contract;
    clearNode(els.outline);
    if (!contract) {
      els.outlineCount.textContent = '';
      els.outline.appendChild(make('div', 'outline-empty', '导入合同后生成条款目录。'));
      return;
    }
    els.outlineCount.textContent = contract.records.length + ' 项';

    const fragment = document.createDocumentFragment();
    for (const rec of contract.records) {
      if (rec._parent) continue;
      const children = rec._children || [];
      const hasChildren = children.length > 0;
      const group = make('div', 'outline-group');
      const expanded = hasChildren && state.expandedGroups.has(rec.id);
      if (hasChildren && expanded) group.classList.add('is-open');

      const row = makeOutlineRow(rec, hasChildren, false);
      group.appendChild(row);

      if (hasChildren && expanded) {
        const childBox = make('div', 'outline-children');
        for (const child of children) {
          childBox.appendChild(makeOutlineRow(child, false, true));
        }
        group.appendChild(childBox);
      }
      fragment.appendChild(group);
    }
    els.outline.appendChild(fragment);

    const active = els.outline.querySelector('.is-active');
    if (active) {
      const mobile = window.matchMedia && window.matchMedia('(max-width: 1080px)').matches;
      if (!mobile || els.sidebar.classList.contains('is-open')) {
        window.requestAnimationFrame(function () {
          active.scrollIntoView({ block: 'nearest' });
        });
      }
    }
  }

  function ensureGroupExpanded(rec, includeSelf) {
    if (!rec) return;
    if (rec._parent) state.expandedGroups.add(rec._parent.id);
    if (includeSelf && rec._children && rec._children.length) state.expandedGroups.add(rec.id);
  }

  function setActiveFromOutline(rec) {
    state.activeResult = null;
    state.activeRecordId = rec.id;
    state.activeBlockLine = null;
    clearActiveCards();
    ensureGroupExpanded(rec);
    applyActiveClasses();
    renderOutline();
    updateContext();
    scrollToLocation(rec.id, null);
  }

  function handleOutlineClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const row = target.closest('.outline-row');
    if (!row) return;
    const rec = getRecordById(row.dataset.outlineRecord);
    if (!rec) return;

    const hasChildren = rec._children && rec._children.length > 0;
    if (hasChildren) {
      if (state.expandedGroups.has(rec.id)) state.expandedGroups.delete(rec.id);
      else state.expandedGroups.add(rec.id);
    }
    state.activeResult = null;
    state.activeRecordId = rec.id;
    state.activeBlockLine = null;
    clearActiveCards();
    ensureGroupExpanded(rec);
    applyActiveClasses();
    renderOutline();
    updateContext();
    scrollToLocation(rec.id, null);
    if (window.matchMedia && window.matchMedia('(max-width: 1080px)').matches) closeSidebar();
  }

  /* ---------------- document rendering ---------------- */

  function getBlockClasses(rec, block, index, totalBlocks) {
    const classes = [];
    if (block.type !== 'p') return classes;
    const text = String(block.text || '');
    if (block.toc) classes.push('is-toc');
    if (block.tocHeading) classes.push('is-toc-heading');
    if (block.toc || block.tocHeading) return classes;

    if (rec.kind === 'preamble' && index === 0 && text.trim() === (state.contract.title || '')) {
      classes.push('is-doc-title');
    } else if ((rec.kind === 'chapter' || rec.kind === 'attachment') && block.line === rec.start_line) {
      classes.push('is-doc-heading');
    } else if (rec.kind === 'heading' && block.line === rec.start_line) {
      classes.push('is-sub-heading');
    } else if (rec.kind === 'clause' && block.line === rec.start_line && !rec.inlineTitle) {
      classes.push('is-clause-title');
    } else if (rec.kind === 'section' && block.line === rec.start_line) {
      classes.push('is-section-title');
    }
    return classes;
  }

  function appendTextWithSpans(container, text, spans, markClass) {
    const source = String(text || '');
    if (!spans || !spans.length) {
      container.appendChild(document.createTextNode(source));
      return;
    }
    const sorted = spans.slice().sort(function (a, b) {
      return a.start - b.start || b.end - a.end;
    });
    let cursor = 0;
    for (const span of sorted) {
      const start = Math.max(0, Math.min(source.length, span.start));
      const end = Math.max(0, Math.min(source.length, span.end));
      if (end <= cursor) continue;
      if (start > cursor) container.appendChild(document.createTextNode(source.slice(cursor, start)));
      const mark = make('mark', markClass || 'match', source.slice(Math.max(start, cursor), end));
      container.appendChild(mark);
      cursor = end;
    }
    if (cursor < source.length) container.appendChild(document.createTextNode(source.slice(cursor)));
  }

  function appendHighlighted(container, text, forms) {
    if (!forms || !forms.length) {
      container.appendChild(document.createTextNode(String(text || '')));
      return;
    }
    const matched = E.collectMatches(String(text || ''), forms);
    appendTextWithSpans(container, text, matched.spans, 'match');
  }

  function renderDocument() {
    clearNode(els.docBody);
    const contract = state.contract;
    if (!contract) {
      els.docBody.appendChild(make('div', 'doc-empty', '导入合同后，原文会显示在这里。'));
      return;
    }

    const forms = state.currentResponse && state.currentResponse.query ? state.currentResponse.query.forms : [];
    const fragment = document.createDocumentFragment();

    for (const rec of contract.records) {
      const section = make('section', 'doc-record kind-' + rec.kind);
      section.dataset.record = rec.id;
      section.id = 'doc-record-' + rec.id;

      for (let index = 0; index < rec.blocks.length; index++) {
        const block = rec.blocks[index];
        const row = make('div', 'doc-block');
        row.dataset.line = String(block.line || '');
        const classes = getBlockClasses(rec, block, index, rec.blocks.length);
        if (classes.length) row.classList.add(...classes);

        row.appendChild(make('span', 'line-no', String(block.line || '')));

        if (block.type === 'table') {
          const wrapper = make('div', 'doc-table-wrap');
          const table = make('table', 'doc-table');
          const tbody = make('tbody');
          const rows = block.rows || [];
          for (const rowCells of rows) {
            const tr = make('tr');
            for (const cell of rowCells) {
              const td = make('td');
              appendHighlighted(td, cell, forms);
              tr.appendChild(td);
            }
            tbody.appendChild(tr);
          }
          table.appendChild(tbody);
          wrapper.appendChild(table);
          row.appendChild(wrapper);
        } else {
          const content = make('div', 'block-text');
          if (classes.length) content.classList.add(...classes);
          appendHighlighted(content, block.text, forms);
          row.appendChild(content);
        }
        section.appendChild(row);
      }
      fragment.appendChild(section);
    }

    els.docBody.appendChild(fragment);
    applyActiveClasses();
  }

  function applyActiveClasses() {
    if (!state.contract) return;
    const records = els.docBody.querySelectorAll('.doc-record.is-active');
    for (const el of records) el.classList.remove('is-active');
    const focuses = els.docBody.querySelectorAll('.doc-block.is-focus');
    for (const el of focuses) el.classList.remove('is-focus');

    if (!state.activeRecordId) return;
    const recordEl = els.docBody.querySelector('.doc-record[data-record="' + cssEscape(state.activeRecordId) + '"]');
    if (!recordEl) return;
    recordEl.classList.add('is-active');

    if (state.activeBlockLine != null) {
      const lineEl = recordEl.querySelector('.doc-block[data-line="' + cssEscape(state.activeBlockLine) + '"]');
      if (lineEl) lineEl.classList.add('is-focus');
    }
  }

  function scrollToLocation(recordId, line, options) {
    const opts = options || {};
    const recordEl = els.docBody.querySelector('.doc-record[data-record="' + cssEscape(recordId) + '"]');
    if (!recordEl) return;
    let target = recordEl;
    if (line != null) {
      const lineEl = recordEl.querySelector('.doc-block[data-line="' + cssEscape(line) + '"]');
      if (lineEl) {
        if (opts.focusOnly) {
          target = lineEl;
        } else {
          // 通常把条款标题一起带进视野；只有命中位置离标题很远时才直接跳到命中行。
          const recordTop = recordEl.getBoundingClientRect().top;
          const lineTop = lineEl.getBoundingClientRect().top;
          target = (lineTop - recordTop > 340) ? lineEl : recordEl;
        }
      }
    }
    const scroller = els.docScroll;
    const targetRect = target.getBoundingClientRect();
    const scrollRect = scroller.getBoundingClientRect();
    const offset = target === recordEl ? 0 : 18;
    const targetTop = Math.max(0, scroller.scrollTop + (targetRect.top - scrollRect.top) - offset);
    const distance = Math.abs(targetTop - scroller.scrollTop);
    // 长合同动辄数万像素，远程平滑滚动会让人“穿过”整份合同；远距离直接跳转，近距离保留过渡。
    const smooth = !prefersReducedMotion() && distance < 1200;
    scroller.scrollTo({
      top: targetTop,
      behavior: smooth ? 'smooth' : 'auto'
    });
  }

  /* ---------------- contextual bar ---------------- */

  function updateContext() {
    const contract = state.contract;
    const rec = state.activeRecordId ? getRecordById(state.activeRecordId) : null;
    if (!contract || !rec) {
      els.contextPath.textContent = '尚未定位';
      els.contextLines.textContent = contract ? '输入问题后，命中的条款会在这里高亮' : '导入合同后开始定位';
      els.docContext.classList.remove('has-active');
      els.contextRevealBtn.hidden = true;
      return;
    }

    const activeResult = state.activeResult && state.currentResponse
      ? state.currentResponse.results.find(function (item) { return item.key === state.activeResult.key; })
      : null;

    let rangeStart = rec.start_line;
    let rangeEnd = rec.end_line;
    if ((rec.kind === 'chapter' || rec.kind === 'attachment') && rec._spanEnd) {
      rangeEnd = rec._spanEnd;
    }

    let extra = '来自结构目录';
    if (activeResult) {
      rangeStart = activeResult.lineRange.start;
      rangeEnd = activeResult.lineRange.end;
      extra = activeResult.direct ? '直接定位' : ('命中 ' + activeResult.hitCount + ' 处');
      if (activeResult.hitRow != null) extra += ' · 表格第 ' + (activeResult.hitRow + 1) + ' 行';
    }

    els.contextPath.textContent = rec.path || rec.title || '当前条款';
    els.contextLines.textContent = (rangeStart === rangeEnd ? 'L' + rangeStart : 'L' + rangeStart + '–L' + rangeEnd) + ' · ' + extra;
    els.docContext.classList.add('has-active');
    els.contextRevealBtn.hidden = false;
  }

  /* ---------------- result activation ---------------- */

  function clearActiveCards() {
    const cards = els.chat.querySelectorAll('.result-item.is-active');
    for (const card of cards) card.classList.remove('is-active');
  }

  function markActiveCard(msgId, key) {
    const msg = els.chat.querySelector('.msg[data-msg-id="' + cssEscape(msgId) + '"]');
    if (!msg) return;
    const card = msg.querySelector('.result-item[data-result-key="' + cssEscape(key) + '"]');
    if (card) card.classList.add('is-active');
  }

  function activateResult(msgId, key) {
    const response = state.responses.get(String(msgId));
    if (!response) return;
    const result = response.results.find(function (item) { return item.key === key; });
    if (!result) return;

    state.activeResult = { msgId: String(msgId), key: key };
    state.activeRecordId = result.record.id;
    state.activeBlockLine = result.focusLine;
    clearActiveCards();
    markActiveCard(msgId, key);

    const queryChanged = state.currentResponse !== response;
    state.currentResponse = response;

    if (queryChanged) renderDocument();
    else applyActiveClasses();

    ensureGroupExpanded(result.record, true);
    renderOutline();
    updateContext();
    scrollToLocation(result.record.id, result.focusLine, { focusOnly: response.intent === 'line' });
  }

  /* ---------------- conversation messages ---------------- */

  function createAssistantMessage() {
    const msg = make('div', 'msg assistant');
    msg.appendChild(make('div', 'msg-avatar', '契'));
    const main = make('div', 'msg-main');
    const meta = make('div', 'msg-meta');
    meta.appendChild(make('strong', '', '契约罗盘 Agent'));
    meta.appendChild(make('span', 'msg-time', formatTime()));
    main.appendChild(meta);
    msg.appendChild(main);
    return { msg: msg, main: main };
  }

  function appendGreeting() {
    const contract = state.contract;
    if (!contract) {
      appendEmptyGreeting();
      return;
    }
    const stats = contract.stats;
    const aiOn = !!(state.ai.available && state.ai.enabled);
    const created = createAssistantMessage();
    const bubble = make('div', 'bubble');

    bubble.appendChild(make('p', 'greeting-title', contract.isDemo ? '示例合同已就位，直接问条款位置。' : '合同已就位，直接问条款位置。'));
    bubble.appendChild(make('p', 'greeting-copy',
      '已载入《' + contract.title + '》，共 ' + stats.blocks + ' 个文本块、' +
      (stats.clauses + stats.sections) + ' 个条款节。输入关键词或条款号，我会把位置和原文一起给你' +
      (aiOn ? '，并让 DeepSeek 基于命中的条款给出解读' : '') + '。'
    ));

    const caps = make('div', 'greeting-caps');
    const capItems = [
      ['search', '关键词定位'],
      ['locate', '条款号直达'],
      ['sparkle', '同义扩展'],
      ['shield', '仅依据原文']
    ];
    if (aiOn) capItems.push(['sparkle', 'DeepSeek 解读']);
    for (const item of capItems) {
      const cap = make('span', 'cap-chip');
      cap.appendChild(icon(item[0]));
      cap.appendChild(make('span', '', item[1]));
      caps.appendChild(cap);
    }
    bubble.appendChild(caps);
    created.main.appendChild(bubble);
    els.chat.appendChild(created.msg);
  }

  function appendEmptyGreeting() {
    const created = createAssistantMessage();
    const bubble = make('div', 'bubble');
    bubble.appendChild(make('p', 'greeting-title', '把长合同变成可检索的条款地图。'));
    bubble.appendChild(make('p', 'greeting-copy',
      '导入一份 Word / TXT / Markdown 合同，或直接粘贴合同全文。之后只要输入关键词或条款号，就能定位到具体条款并在原文高亮。'
    ));
    const actions = make('div', 'no-result-actions');
    const importBtn = make('button', 'no-result-suggestion', '导入合同');
    importBtn.type = 'button';
    importBtn.dataset.action = 'open-import';
    actions.appendChild(importBtn);
    if (window.DEMO_CONTRACT) {
      const demoBtn = make('button', 'no-result-suggestion', '载入示例合同');
      demoBtn.type = 'button';
      demoBtn.dataset.action = 'load-demo';
      actions.appendChild(demoBtn);
    }
    bubble.appendChild(actions);
    created.main.appendChild(bubble);
    els.chat.appendChild(created.msg);
  }

  function appendUserMessage(text) {
    const msg = make('div', 'msg msg-user');
    const main = make('div', 'msg-main');
    const meta = make('div', 'msg-meta');
    meta.appendChild(make('strong', '', '你'));
    meta.appendChild(make('span', 'msg-time', formatTime()));
    main.appendChild(meta);
    const bubble = make('div', 'bubble');
    bubble.textContent = text;
    main.appendChild(bubble);
    msg.appendChild(main);
    els.chat.appendChild(msg);
    scrollChatToBottom();
  }

  function appendTypingMessage(label) {
    const created = createAssistantMessage();
    const bubble = make('div', 'bubble typing-bubble');
    const dots = make('span', 'typing-dots');
    dots.appendChild(make('span'));
    dots.appendChild(make('span'));
    dots.appendChild(make('span'));
    bubble.appendChild(dots);
    const labelEl = make('span', 'typing-label', label || '正在检索合同索引…');
    bubble.appendChild(labelEl);
    created.main.appendChild(bubble);
    els.chat.appendChild(created.msg);
    scrollChatToBottom();
    return {
      msg: created.msg,
      labelEl: labelEl,
      setLabel: function (text) {
        if (text) labelEl.textContent = text;
      }
    };
  }

  function scrollChatToBottom() {
    window.requestAnimationFrame(function () {
      els.chat.scrollTo({
        top: els.chat.scrollHeight,
        behavior: prefersReducedMotion() ? 'auto' : 'smooth'
      });
    });
  }

  function scrollChatToMessage(msg) {
    window.requestAnimationFrame(function () {
      const previous = msg.previousElementSibling;
      const anchor = previous && previous.classList.contains('msg-user') ? previous : msg;
      const top = Math.max(0, anchor.offsetTop - 8);
      els.chat.scrollTo({ top: top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });
  }

  /* ---------------- result message ---------------- */

  function buildResultMessage(response) {
    const created = createAssistantMessage();
    const msg = created.msg;
    msg.dataset.msgId = response.id;

    const shell = make('div', 'result-shell');
    const aiBlock = buildAIAnswerBlock(response);
    if (aiBlock) shell.appendChild(aiBlock);
    shell.appendChild(buildTrace(response.trace, !aiBlock));
    const aiFallback = buildAIFallbackNote(response);
    if (aiFallback) shell.appendChild(aiFallback);

    const head = make('div', 'result-head');
    const copy = make('div', 'result-head-copy');
    copy.appendChild(make('div', 'result-kicker', response.results.length ? '定位结果' : '检索结果'));
    copy.appendChild(make('h3', 'result-title', response.title));
    copy.appendChild(make('div', 'result-sub', response.sub));
    head.appendChild(copy);

    if (response.results.length) {
      const actions = make('div', 'result-actions');
      actions.appendChild(makeResultAction('copy', '复制定位结果', 'copy'));
      actions.appendChild(makeResultAction('export', '导出 Markdown 报告', 'download'));
      head.appendChild(actions);
    }
    shell.appendChild(head);

    const badges = buildQueryBadges(response);
    if (badges.childNodes.length) shell.appendChild(badges);

    if (response.results.length) {
      shell.appendChild(buildResultList(response));
    } else {
      shell.appendChild(buildEmptyResult(response));
    }

    created.main.appendChild(shell);
    return msg;
  }

  function makeResultAction(action, label, iconName) {
    const button = make('button', 'result-action-btn');
    button.type = 'button';
    button.dataset.action = action;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.appendChild(icon(iconName));
    return button;
  }

  function confidenceLabel(confidence) {
    if (confidence === 'high') return '依据充分';
    if (confidence === 'low') return '依据有限，请核对';
    return '建议核对原文';
  }

  function appendCitationLine(container, line, candidateKeys) {
    const pattern = /\[(\d{1,2})\]|【(\d{1,2})】/g;
    let cursor = 0;
    let match;
    while ((match = pattern.exec(line))) {
      if (match.index > cursor) {
        container.appendChild(document.createTextNode(line.slice(cursor, match.index)));
      }
      const number = Number(match[1] || match[2]);
      const key = candidateKeys[number - 1];
      if (key) {
        const button = make('button', 'ai-citation', '[' + number + ']');
        button.type = 'button';
        button.dataset.resultKey = key;
        button.title = '定位到第 ' + number + ' 个引用条款';
        button.setAttribute('aria-label', '定位到第 ' + number + ' 个引用条款');
        container.appendChild(button);
      } else {
        container.appendChild(document.createTextNode(match[0]));
      }
      cursor = pattern.lastIndex;
    }
    if (cursor < line.length) container.appendChild(document.createTextNode(line.slice(cursor)));
  }

  function appendAIAnswerText(container, text, candidateKeys) {
    const lines = String(text || '').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.replace(/\*\*(.+?)\*\*/g, '$1').trim();
      if (!line) continue;
      const paragraph = make('p');
      appendCitationLine(paragraph, line, candidateKeys);
      container.appendChild(paragraph);
    }
  }

  function buildAIAnswerBlock(response) {
    const ai = response.ai;
    if (!ai || !ai.answer) return null;
    const answer = ai.answer;
    const block = make('div', 'ai-answer');
    const head = make('div', 'ai-answer-head');
    const orb = make('span', 'ai-answer-orb');
    orb.appendChild(icon('sparkle'));
    head.appendChild(orb);
    head.appendChild(make('span', 'ai-answer-label', 'AI 解读'));
    head.appendChild(make('span', 'ai-model-tag', ai.modelName || 'DeepSeek'));
    block.appendChild(head);

    const text = make('div', 'ai-answer-text');
    appendAIAnswerText(text, answer.answer, ai.candidateKeys || []);
    block.appendChild(text);

    const foot = make('div', 'ai-answer-foot');
    foot.appendChild(make('span', '', 'AI 生成 · 点击引用可回看条款 · 请以原文为准'));
    const confidence = answer.confidence === 'high' ? '' : (answer.confidence === 'low' ? 'is-low' : 'is-medium');
    const confidenceEl = make('span', 'ai-confidence' + (confidence ? ' ' + confidence : ''));
    confidenceEl.textContent = confidenceLabel(answer.confidence);
    foot.appendChild(confidenceEl);
    block.appendChild(foot);
    return block;
  }

  function remapCitationMarkers(text, mapping) {
    return String(text || '').replace(/\[(\d{1,2})\]|【(\d{1,2})】/g, function (match, ascii, full) {
      const number = Number(ascii || full);
      const mapped = mapping[number];
      if (!mapped) return match;
      return full !== undefined ? '【' + mapped + '】' : '[' + mapped + ']';
    });
  }

  function promoteAIResult(response, ai) {
    if (!ai || !ai.answer) return;
    const answer = ai.answer;
    const best = answer.bestIndex;
    const count = Math.min(answer.candidateCount || 0, response.results.length);
    if (!best || best <= 1 || best > count) return;

    // 把 AI 推荐候选提升到首位，同时重排引用编号，保证界面序号、AI 回答 [n] 与报告引用一致。
    const candidates = response.results.slice(0, count);
    const chosen = candidates[best - 1];
    const reordered = [chosen].concat(candidates.filter(function (item, index) {
      return index !== best - 1;
    }));
    response.results = reordered.concat(response.results.slice(count));

    const mapping = {};
    mapping[best] = 1;
    for (let index = 1; index <= count; index++) {
      if (index !== best) mapping[index] = index < best ? index + 1 : index;
    }
    answer.answer = remapCitationMarkers(answer.answer, mapping);
    answer.citations = (answer.citations || []).map(function (index) {
      return mapping[index] || index;
    });
    answer.bestIndex = 1;
    ai.candidateKeys = reordered.map(function (item) { return item.key; });
  }

  function getAIRecommendedResult(response) {
    const ai = response.ai;
    if (!ai || !ai.answer) return null;
    const index = ai.answer.bestIndex;
    if (!index || index < 1) return null;
    if (ai.answer.candidateCount && index > ai.answer.candidateCount) return null;
    return response.results[index - 1] || null;
  }

  function buildAIFallbackNote(response) {
    const ai = response.ai;
    if (!ai) return null;
    let message = '';
    if (ai.answerError) message = ai.answerError;
    else if (ai.understandingError && !ai.answer) message = ai.understandingError;
    if (!message) return null;
    const clean = String(message).replace(/\s+/g, ' ').trim();
    const note = make('div', 'ai-fallback-note');
    note.appendChild(icon('sparkle'));
    const copy = make('span');
    copy.appendChild(make('strong', '', 'AI 暂不可用，已返回本地检索结果。'));
    copy.appendChild(document.createTextNode(' ' + clean.slice(0, 180)));
    note.appendChild(copy);
    return note;
  }

  function buildTrace(steps, openDefault) {
    const details = make('details', 'agent-trace');
    details.open = openDefault !== false;
    const summary = make('summary');
    summary.appendChild(icon('sparkle'));
    const label = make('span', 'trace-summary-label');
    label.appendChild(document.createTextNode('定位过程 · '));
    const strong = make('b', '', (steps && steps.length ? steps.length : 0) + ' 步');
    label.appendChild(strong);
    summary.appendChild(label);
    details.appendChild(summary);

    const rows = make('ol', 'trace-rows');
    for (const step of steps || []) {
      const row = make('li', 'trace-row');
      const dot = make('span', 'trace-step-icon');
      dot.appendChild(icon('check'));
      row.appendChild(dot);

      const text = make('div');
      text.appendChild(make('code', 'trace-tool', step.tool || 'tool'));
      text.appendChild(make('b', '', step.label || ''));
      const detail = make('span', 'trace-detail', step.detail || '');
      text.appendChild(detail);
      row.appendChild(text);
      rows.appendChild(row);
    }
    details.appendChild(rows);
    return details;
  }

  function appendQueryChip(container, label, value, extraClass) {
    const chip = make('span', 'query-chip' + (extraClass ? ' ' + extraClass : ''));
    chip.appendChild(make('span', 'query-chip-label', label));
    chip.appendChild(document.createTextNode(value));
    container.appendChild(chip);
  }

  function buildQueryBadges(response) {
    const badges = make('div', 'result-badges');
    const query = response.query || {};

    if (query.intent === 'clause' || query.intent === 'chapter' || query.intent === 'attachment' || query.intent === 'line') {
      const target = query.direct || {};
      if (query.intent === 'clause') appendQueryChip(badges, target.record && target.record.inlineTitle ? '段落号' : '条款号', target.record ? target.record.no : '');
      else if (query.intent === 'chapter') appendQueryChip(badges, '章节号', target.record ? target.record.no : '');
      else if (query.intent === 'attachment') appendQueryChip(badges, '附件号', target.record ? target.record.no : '');
      else if (query.intent === 'line') appendQueryChip(badges, '文本块', 'L' + target.line);
    } else if (query.intent === 'keyword') {
      if (query.approximate) {
        appendQueryChip(badges, '近似检索', query.originalTerms.join('、') + ' → ' + query.terms.join('、'), 'is-approximate');
      } else {
        const termLabel = query.termsSource === 'ai' || query.termsSource === 'preset' ? 'AI 检索词' : '关键词';
        const termClass = query.termsSource === 'ai' || query.termsSource === 'preset' ? 'is-ai' : '';
        for (const term of (query.originalTerms || []).slice(0, 5)) {
          appendQueryChip(badges, termLabel, term, termClass);
        }
      }

      if (query.forms && query.forms.length) {
        const synonyms = [];
        for (const form of query.forms) {
          if (form.kind === 'synonym' && synonyms.indexOf(form.text) === -1) synonyms.push(form.text);
        }
        if (synonyms.length) {
          appendQueryChip(badges, '同义扩展',
            synonyms.slice(0, 5).join('、') + (synonyms.length > 5 ? '…' : ''),
            'is-synonym'
          );
        }
      }

      if (response.truncated) {
        appendQueryChip(badges, '结果较多', '共 ' + response.totalRecords + ' 条，展示前 ' + response.results.length + ' 条', 'is-approximate');
      }
    }
    return badges;
  }

  function buildResultList(response) {
    const list = make('div', 'result-list');
    const isChapterDirect = response.intent === 'chapter' || response.intent === 'attachment';
    const limit = isChapterDirect ? Math.min(response.results.length, 8) : RESULT_VISIBLE_LIMIT;
    let shownExtra = 0;

    response.results.forEach(function (result, index) {
      const card = buildResultCard(result, response, index);
      if (index >= limit) {
        card.classList.add('extra');
        shownExtra += 1;
      }
      list.appendChild(card);
    });

    if (shownExtra > 0) {
      const button = make('button', 'result-show-more');
      button.type = 'button';
      button.dataset.action = 'show-more';
      button.dataset.collapsedText = '展开其余 ' + shownExtra + ' 个结果';
      button.dataset.expandedText = '收起结果';
      button.appendChild(icon('chevron'));
      const label = make('span', '', button.dataset.collapsedText);
      label.dataset.showMoreLabel = '1';
      button.appendChild(label);
      list.appendChild(button);
    }
    return list;
  }

  function buildResultCard(result, response, index) {
    const course = result.record;
    const card = make('div', 'result-item');
    card.setAttribute('role', 'button');
    card.tabIndex = 0;
    card.dataset.resultKey = result.key;
    card.title = '定位到 ' + result.displayTitle;
    card.setAttribute('aria-label', '定位到 ' + result.displayTitle + '，' + result.path);

    const top = make('div', 'result-item-top');
    const topLeft = make('span', 'result-top-left');
    topLeft.appendChild(make('span', 'result-rank', String(index + 1)));
    topLeft.appendChild(make('span', 'result-path', result.path || result.title || ''));
    top.appendChild(topLeft);
    const aiAnswer = response.ai && response.ai.answer;
    const recommended = getAIRecommendedResult(response);
    if (aiAnswer && recommended) {
      if (recommended.key === result.key) top.appendChild(make('span', 'best-badge', 'AI 推荐'));
    } else if (index === 0 && response.intent === 'keyword' && response.results.length > 1) {
      top.appendChild(make('span', 'best-badge', '最相关'));
    }
    card.appendChild(top);

    let noText = result.no || course.no || '';
    let titleText = result.title || course.title || '';
    if (course.kind === 'section' && noText) noText += '、';
    if (course.kind === 'preamble') {
      noText = '合同首部';
      titleText = titleText || '封面、目录与合同首部';
    }
    if (course.kind === 'heading') noText = '';

    const name = make('div', 'result-name');
    if (noText) name.appendChild(make('span', 'result-no', noText));
    if (titleText) name.appendChild(make('span', 'result-name-text', titleText));
    if (!noText && !titleText) name.appendChild(make('span', 'result-name-text', result.displayTitle || '条款'));
    card.appendChild(name);

    const location = make('div', 'result-location');
    const linePill = make('span', 'location-pill');
    linePill.title = '条款范围 ' + formatRange(result.lineRange);
    linePill.appendChild(icon('locate'));
    linePill.appendChild(make('span', '', 'L' + result.focusLine));
    location.appendChild(linePill);
    location.appendChild(make('span', '', '范围 ' + formatRange(result.lineRange)));
    if (result.direct) {
      location.appendChild(make('span', '', '· 直接定位'));
    } else {
      location.appendChild(make('span', '', '· 命中 ' + result.hitCount + ' 处'));
      if (result.hitRow != null) location.appendChild(make('span', '', '· 表格第 ' + (result.hitRow + 1) + ' 行'));
    }
    card.appendChild(location);

    const snippet = make('div', 'snippet');
    appendTextWithSpans(snippet, result.snippet.text, result.snippet.spans, 'match');
    card.appendChild(snippet);

    const foot = make('div', 'result-item-foot');
    let footLeft = '来自合同原文';
    if (!result.direct) {
      footLeft = result.hitRow != null ? '命中表格行' : '命中段落';
    }
    foot.appendChild(make('span', '', footLeft));
    const link = make('span', 'locate-link');
    link.appendChild(icon('locate'));
    link.appendChild(make('span', '', '定位原文'));
    foot.appendChild(link);
    card.appendChild(foot);

    return card;
  }

  function buildEmptyResult(response) {
    const empty = make('div', 'result-empty');
    const mark = make('div', 'empty-mark');
    mark.appendChild(icon(response.intent === 'invalid' ? 'sparkle' : 'search'));
    empty.appendChild(mark);
    empty.appendChild(make('h3', '', response.title || '没有找到匹配内容'));

    let copy = response.sub || '';
    if (response.intent === 'keyword' && response.totalRecords === 0) {
      copy += '。可以尝试更短的关键词，或直接输入条款号（如 10.1）。';
    } else if (response.intent === 'invalid') {
      copy += '。例如：违约金在哪一条？ / 质保期 / 第10.1条。';
    }
    empty.appendChild(make('p', '', copy));

    const actions = make('div', 'no-result-actions');
    const suggestions = state.contract ? E.getSuggestions(state.contract, { synonyms: state.synonymsEnabled }) : [];
    for (const suggestion of suggestions.slice(0, 4)) {
      const button = make('button', 'no-result-suggestion', suggestion);
      button.type = 'button';
      button.dataset.suggestion = suggestion;
      actions.appendChild(button);
    }
    if (actions.childNodes.length) empty.appendChild(actions);
    return empty;
  }

  /* ---------------- query flow ---------------- */

  function isDirectIntent(intent) {
    return intent === 'clause' || intent === 'chapter' || intent === 'attachment' || intent === 'line';
  }

  function looksLikeQuestion(text) {
    return /[？?]|怎么|如何|为什么|为何|多久|何时|什么|哪些|哪一|是否|能否|多少|规定|约定|风险|责任|有利|不利|条件|后果|计算|处理/.test(text);
  }

  function wait(ms) {
    return new Promise(function (resolve) { window.setTimeout(resolve, ms); });
  }

  function buildAITrace(response, ai) {
    const base = response.trace || [];
    const baseSearch = base[1] || null;
    const baseLocate = base[2] || null;
    const steps = [];

    if (ai.understanding) {
      const parts = [];
      if (ai.understanding.rewritten) parts.push('改写：' + ai.understanding.rewritten);
      if (ai.usedTerms) {
        parts.push('检索词：' + (ai.understanding.keywords || []).join('、'));
      } else {
        parts.push('AI 检索词未命中，回退本地检索：' + ((response.query && response.query.originalTerms) || []).join('、'));
      }
      steps.push({ tool: 'ai_understand', label: 'AI 理解问题', detail: parts.join('；') });
    } else if (ai.understandingError) {
      steps.push({
        tool: 'ai_understand',
        label: 'AI 理解问题',
        detail: 'AI 理解暂不可用，使用本地检索词：' + (((response.query && response.query.originalTerms) || []).join('、') || '—')
      });
    } else if (base[0]) {
      steps.push(base[0]);
    }

    if (baseSearch) steps.push(baseSearch);
    if (ai.answer) {
      steps.push({
        tool: 'ai_answer',
        label: 'AI 解读条款',
        detail: '基于 ' + (ai.answer.candidateCount || ai.candidateKeys.length) + ' 个命中条款生成回答'
      });
    } else if (ai.answerError) {
      steps.push({ tool: 'ai_answer', label: 'AI 解读条款', detail: 'AI 解读暂不可用' });
    }
    if (baseLocate) {
      const topResult = response.results && response.results[0];
      if (topResult) {
        steps.push({
          tool: baseLocate.tool || 'locate_source',
          label: baseLocate.label || '回传原文位置',
          detail: '最佳位置：' + (topResult.record.path || topResult.path || '') + ' · L' + topResult.focusLine
        });
      } else {
        steps.push(baseLocate);
      }
    }
    return steps;
  }

  async function runQuery(raw) {
    if (!state.contract) {
      openImportModal('file');
      return;
    }
    const text = String(raw || '').trim();
    if (!text) {
      focusQuery();
      return;
    }
    if (state.busy) return;

    const contractAtStart = state.contract;
    const seq = ++state.querySeq;
    state.busy = true;
    setBusy(true);

    els.queryInput.value = '';
    resizeInput();
    appendUserMessage(text);

    const initial = E.analyzeQuery(state.contract, text, { synonyms: state.synonymsEnabled });
    const direct = isDirectIntent(initial.intent);
    const useAI = !!(AI && state.ai.available && state.ai.enabled && (!direct || looksLikeQuestion(text)));
    const useUnderstanding = useAI && !direct;
    const typing = appendTypingMessage(
      useUnderstanding ? 'AI 正在理解问题…' : (direct && useAI ? '正在定位条款…' : '正在检索合同索引…')
    );
    const startedAt = Date.now();
    let finalResponse = initial;
    let aiInfo = null;

    function stillCurrent() {
      return seq === state.querySeq && state.contract === contractAtStart;
    }

    if (useAI) {
      aiInfo = {
        attempted: true,
        model: state.ai.model,
        modelName: state.ai.modelName,
        understanding: null,
        understandingError: null,
        answer: null,
        answerError: null,
        usedTerms: false,
        candidateKeys: []
      };

      if (useUnderstanding) {
        try {
          typing.setLabel('AI 正在理解问题…');
          const understanding = await AI.understandQuery(state.contract, text);
          if (!stillCurrent()) return;
          aiInfo.understanding = understanding;
          typing.setLabel('正在按 AI 检索词匹配条款…');
          if (understanding.keywords && understanding.keywords.length) {
            // AI 已经给出语义检索词，先做精确匹配；精确命中太少时，才按用户开关启用本地同义扩展，避免把检索范围无限放大。
            const exactResponse = E.analyzeQuery(state.contract, text, {
              synonyms: false,
              terms: understanding.keywords
            });
            let chosen = exactResponse;
            if (exactResponse.results.length < 3 && state.synonymsEnabled) {
              const expandedResponse = E.analyzeQuery(state.contract, text, {
                synonyms: true,
                terms: understanding.keywords
              });
              if (expandedResponse.results.length > exactResponse.results.length) chosen = expandedResponse;
            }
            if (chosen.results.length > 0 || initial.results.length === 0) {
              finalResponse = chosen;
              aiInfo.usedTerms = true;
              if (chosen.query) chosen.query.termsSource = 'ai';
            }
          }
        } catch (error) {
          aiInfo.understandingError = error && error.message ? error.message : 'AI 理解失败';
        }
      }

      if (!stillCurrent()) return;

      if (finalResponse.results.length > 0) {
        typing.setLabel('AI 正在解读命中条款…');
        try {
          const candidateResults = finalResponse.results.slice(0, 5);
          const answer = await AI.answerQuery(text, candidateResults);
          if (!stillCurrent()) return;
          aiInfo.answer = answer;
          aiInfo.candidateKeys = candidateResults.map(function (result) { return result.key; });
        } catch (error) {
          aiInfo.answerError = error && error.message ? error.message : 'AI 解读失败';
        }
      }
    }

    const elapsed = Date.now() - startedAt;
    if (elapsed < 320) {
      await wait(320 - elapsed);
      if (!stillCurrent()) return;
    }
    if (!stillCurrent()) return;

    try {
      if (aiInfo) {
        if (aiInfo.answer) promoteAIResult(finalResponse, aiInfo);
        finalResponse.ai = aiInfo;
        finalResponse.trace = buildAITrace(finalResponse, aiInfo);
      }

      const message = buildResultMessage(finalResponse);
      typing.msg.replaceWith(message);
      state.responses.set(finalResponse.id, finalResponse);
      state.currentResponse = finalResponse;
      state.busy = false;
      setBusy(false);

      clearActiveCards();
      state.activeResult = null;
      state.activeRecordId = null;
      state.activeBlockLine = null;

      if (finalResponse.results.length) {
        const top = getAIRecommendedResult(finalResponse) || finalResponse.results[0];
        state.activeResult = { msgId: finalResponse.id, key: top.key };
        state.activeRecordId = top.record.id;
        state.activeBlockLine = top.focusLine;
        markActiveCard(finalResponse.id, top.key);
        ensureGroupExpanded(top.record, true);
        renderDocument();
        renderOutline();
        updateContext();
        scrollToLocation(top.record.id, top.focusLine, { focusOnly: finalResponse.intent === 'line' });
      } else {
        renderDocument();
        renderOutline();
        updateContext();
      }

      scrollChatToMessage(message);
    } catch (error) {
      console.error(error);
      if (!stillCurrent()) return;
      const errorMessage = buildErrorMessage();
      typing.msg.replaceWith(errorMessage);
      state.busy = false;
      setBusy(false);
      scrollChatToMessage(errorMessage);
    }
  }

  function buildErrorMessage() {
    const created = createAssistantMessage();
    const bubble = make('div', 'bubble');
    bubble.appendChild(make('p', 'greeting-title', '定位时遇到了一点问题。'));
    bubble.appendChild(make('p', 'greeting-copy', '请稍后重试；如果问题持续出现，可以重新导入合同。'));
    created.main.appendChild(bubble);
    return created.msg;
  }

  function setBusy(busy) {
    if (els.statusChip) els.statusChip.classList.toggle('is-busy', !!busy);
    if (els.agentStatus) els.agentStatus.textContent = busy ? '定位中' : '就绪';
    if (els.sendBtn) els.sendBtn.disabled = !!busy;
    if (els.queryInput) els.queryInput.setAttribute('aria-busy', busy ? 'true' : 'false');
    if (els.queryForm) els.queryForm.classList.toggle('is-busy', !!busy);
  }

  function focusQuery() {
    if (!els.queryInput) return;
    els.queryInput.focus();
  }

  function resizeInput() {
    if (!els.queryInput) return;
    els.queryInput.style.height = 'auto';
    const next = Math.min(els.queryInput.scrollHeight, 120);
    els.queryInput.style.height = Math.max(35, next) + 'px';
  }

  function handleChatClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const citation = target.closest('.ai-citation');
    if (citation) {
      const msgEl = citation.closest('.msg');
      if (msgEl && msgEl.dataset.msgId && citation.dataset.resultKey) {
        activateResult(msgEl.dataset.msgId, citation.dataset.resultKey);
      }
      return;
    }

    const actionEl = target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      const msgEl = actionEl.closest('.msg');
      if (action === 'copy' || action === 'export') {
        const response = msgEl ? state.responses.get(msgEl.dataset.msgId) : null;
        if (!response) return;
        if (action === 'copy') {
          copyText(buildReportMarkdown(response)).then(function (ok) {
            showToast(ok ? '定位结果已复制到剪贴板' : '复制失败，请手动选择文本', !ok);
          });
        } else {
          const report = buildReportMarkdown(response);
          const stamp = formatDateTime(new Date()).replace(/[-: ]/g, '').slice(0, 12);
          downloadFile('条款定位报告-' + sanitizeFileName(state.contract.title) + '-' + stamp + '.md', report);
          showToast('已导出 Markdown 定位报告');
        }
        return;
      }
      if (action === 'show-more') {
        const shell = actionEl.closest('.result-shell');
        const list = shell ? shell.querySelector('.result-list') : null;
        if (!list) return;
        const expanded = list.classList.toggle('is-expanded');
        actionEl.classList.toggle('is-expanded', expanded);
        const label = actionEl.querySelector('[data-show-more-label]');
        if (label) {
          label.textContent = expanded ? (actionEl.dataset.expandedText || '收起结果') : (actionEl.dataset.collapsedText || '展开');
        }
        return;
      }
      if (action === 'open-import') {
        openImportModal('file');
        return;
      }
      if (action === 'load-demo') {
        loadDemoContract();
        return;
      }
    }

    const suggestion = target.closest('[data-suggestion]');
    if (suggestion) {
      runQuery(suggestion.dataset.suggestion || suggestion.textContent);
      return;
    }

    const card = target.closest('.result-item');
    if (card) {
      const msgEl = card.closest('.msg');
      if (msgEl && msgEl.dataset.msgId) {
        activateResult(msgEl.dataset.msgId, card.dataset.resultKey);
      }
    }
  }

  function handleChatKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const card = target.closest('.result-item');
    if (!card) return;
    if (target.closest('button, a, input, textarea')) return;
    event.preventDefault();
    const msgEl = card.closest('.msg');
    if (msgEl && msgEl.dataset.msgId) activateResult(msgEl.dataset.msgId, card.dataset.resultKey);
  }

  /* ---------------- quick chips & suggestions ---------------- */

  function renderQuickChips() {
    clearNode(els.quickChips);
    if (!state.contract) {
      els.quickChips.hidden = true;
      return;
    }
    let suggestions = E.getSuggestions(state.contract, { synonyms: state.synonymsEnabled });
    if (!suggestions.length) {
      els.quickChips.hidden = true;
      return;
    }
    els.quickChips.hidden = false;
    for (const suggestion of suggestions) {
      const chip = make('button', 'quick-chip', suggestion);
      chip.type = 'button';
      chip.dataset.query = suggestion;
      chip.title = '向 Agent 提问：' + suggestion;
      els.quickChips.appendChild(chip);
    }
  }

  /* ---------------- outline / sidebar interactions ---------------- */

  function openSidebar() {
    els.sidebar.classList.add('is-open');
    els.sidebarBackdrop.classList.add('is-visible');
    els.outlineToggle.setAttribute('aria-expanded', 'true');
  }

  function closeSidebar() {
    els.sidebar.classList.remove('is-open');
    els.sidebarBackdrop.classList.remove('is-visible');
    els.outlineToggle.setAttribute('aria-expanded', 'false');
  }

  function toggleSidebar() {
    if (els.sidebar.classList.contains('is-open')) closeSidebar();
    else openSidebar();
  }

  /* ---------------- import modal ---------------- */

  function setImportTab(tab) {
    const isPaste = tab === 'paste';
    els.tabFileBtn.classList.toggle('is-active', !isPaste);
    els.tabPasteBtn.classList.toggle('is-active', isPaste);
    els.tabFileBtn.setAttribute('aria-selected', String(!isPaste));
    els.tabPasteBtn.setAttribute('aria-selected', String(isPaste));
    els.tabFile.hidden = isPaste;
    els.tabPaste.hidden = !isPaste;
  }

  function openImportModal(tab) {
    state.modalPrevFocus = document.activeElement;
    els.importModal.hidden = false;
    setImportTab(tab || 'file');
    window.requestAnimationFrame(function () {
      if (tab === 'paste') els.pasteInput.focus();
      else els.tabFileBtn.focus();
    });
  }

  function closeImportModal() {
    if (els.importModal.hidden) return;
    els.importModal.hidden = true;
    setDropLoading(false);
    if (state.modalPrevFocus && document.activeElement !== state.modalPrevFocus && typeof state.modalPrevFocus.focus === 'function') {
      try { state.modalPrevFocus.focus(); } catch (error) { /* ignore */ }
    }
  }

  function setDropLoading(loading) {
    if (!els.dropZone) return;
    const strong = els.dropZone.querySelector('strong');
    if (!strong) return;
    if (loading) {
      if (!els.dropZone.dataset.originalStrong) els.dropZone.dataset.originalStrong = strong.textContent;
      strong.textContent = '正在解析合同，请稍候…';
      els.dropZone.classList.add('is-loading');
    } else {
      if (els.dropZone.dataset.originalStrong) {
        strong.textContent = els.dropZone.dataset.originalStrong;
        delete els.dropZone.dataset.originalStrong;
      }
      els.dropZone.classList.remove('is-loading');
    }
  }

  function updatePasteCount() {
    const value = els.pasteInput.value || '';
    els.pasteCount.textContent = value.length.toLocaleString('zh-CN') + ' 字';
  }

  async function handlePasteLoad() {
    const text = els.pasteInput.value.trim();
    if (text.length < 20) {
      showToast('请先粘贴合同全文（至少 20 个字符）。', true);
      els.pasteInput.focus();
      return;
    }
    try {
      const blocks = E.parsePlainText(text, { markdown: false });
      const hasText = blocks.some(function (block) { return String(block.text || '').trim(); });
      if (!hasText) throw new Error('粘贴的内容里没有可检索的文字。');
      const data = E.buildContract('粘贴的合同.txt', blocks, { source: '粘贴文本' });
      loadContractData(data, { demo: false, toast: true });
      els.pasteInput.value = '';
      updatePasteCount();
      closeImportModal();
      focusQuery();
    } catch (error) {
      showToast(error.message || '解析粘贴文本时出错，请检查内容。', true);
    }
  }

  async function handleFile(file) {
    if (!file) return;
    try {
      setDropLoading(true);
      await importFile(file);
    } catch (error) {
      showToast(error.message || '导入失败，请检查文件。', true);
    } finally {
      setDropLoading(false);
      els.fileInput.value = '';
    }
  }

  async function importFile(file) {
    if (file.size > 20 * 1024 * 1024) {
      throw new Error('文件超过 20 MB，请拆分合同后再导入。');
    }
    const ext = extractExtension(file.name);
    if (ext === 'pdf') {
      throw new Error('暂不支持直接读取 PDF。请用 Word 打开并另存为 .docx，或复制正文后使用“粘贴文本”。');
    }
    if (ext === 'doc') {
      throw new Error('暂不支持旧版 .doc 文件。请另存为 .docx 后再导入。');
    }
    if (['docx', 'txt', 'md', 'markdown'].indexOf(ext) === -1) {
      throw new Error('仅支持 .docx / .txt / .md 文件。');
    }

    let blocks;
    if (ext === 'docx') {
      blocks = await E.parseDocxBuffer(await file.arrayBuffer());
    } else {
      const buffer = await file.arrayBuffer();
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      } catch (error) {
        try {
          text = new TextDecoder('gb18030').decode(buffer);
        } catch (fallbackError) {
          text = new TextDecoder('utf-8').decode(buffer);
        }
      }
      text = text.replace(/^\uFEFF/, '');
      const markdown = ext === 'md' || ext === 'markdown';
      blocks = E.parsePlainText(text, { markdown: markdown });
    }

    const hasText = blocks.some(function (block) {
      if (block.type === 'table') return (block.rows || []).some(function (row) { return row.join('').trim(); });
      return String(block.text || '').trim();
    });
    if (!hasText) {
      throw new Error('没有从文件中提取到文字。若为扫描件，请先做 OCR 或改用可复制的文字。');
    }

    const data = E.buildContract(file.name, blocks, { source: '本地文件' });
    loadContractData(data, { demo: false, toast: true });
    closeImportModal();
    focusQuery();
  }

  function loadDemoContract() {
    if (!window.DEMO_CONTRACT) {
      showToast('示例合同数据不可用。', true);
      return;
    }
    try {
      loadContractData(cloneData(window.DEMO_CONTRACT), { demo: true, toast: true });
      closeImportModal();
      focusQuery();
    } catch (error) {
      console.error(error);
      showToast('示例合同载入失败。', true);
    }
  }

  /* ---------------- report & clipboard ---------------- */

  function buildReportMarkdown(response) {
    const contract = state.contract;
    const lines = [];
    lines.push('# 条款定位报告');
    lines.push('');
    lines.push('- 合同：' + (contract ? contract.title + '（' + contract.name + '）' : ''));
    lines.push('- 问题：' + (response.rawQuery || ''));
    lines.push('- 生成时间：' + formatDateTime(new Date()));
    if (response.intent === 'keyword') {
      lines.push('- 命中：' + response.totalRecords + ' 个条款 / ' + response.totalHits + ' 处');
      if (response.approximate) {
        lines.push('- 说明：未找到完整表述，按近似词「' + (response.query.terms || []).join('、') + '」检索。');
      }
    } else if (response.results.length) {
      lines.push('- 命中：直接定位 ' + response.results.length + ' 个条款');
    } else {
      lines.push('- 命中：未找到');
    }
    lines.push('');

    if (response.ai && response.ai.answer) {
      lines.push('## AI 解读');
      lines.push('');
      lines.push(response.ai.answer.answer);
      lines.push('');
      lines.push('> AI 生成：由 ' + (response.ai.modelName || 'DeepSeek') +
        ' 基于以下命中的条款生成，请以原文为准；[n] 对应下方定位结果序号。');
      lines.push('');
    }

    lines.push('## 定位结果');
    lines.push('');

    if (!response.results.length) {
      lines.push('未找到匹配内容。');
      lines.push('');
    } else {
      response.results.forEach(function (result, index) {
        lines.push('### ' + (index + 1) + '. ' + result.displayTitle);
        lines.push('');
        lines.push('- 位置：' + (result.path || ''));
        lines.push('- 文本块范围：' + formatRange(result.lineRange));
        if (result.direct) {
          lines.push('- 方式：直接定位');
        } else {
          lines.push('- 命中：' + result.hitCount + ' 处' + (result.hitRow != null ? '（表格第 ' + (result.hitRow + 1) + ' 行）' : ''));
          lines.push('- 命中文本块：L' + result.focusLine);
        }
        lines.push('');
        lines.push('> ' + String(result.snippet.text || '').replace(/\n/g, ' '));
        lines.push('');
      });
    }
    lines.push('---');
    lines.push('');
    lines.push('本报告由契约罗盘在本机生成，仅回传合同原文位置，不构成法律意见。');
    return lines.join('\n');
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) { /* fall through */ }

    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return !!ok;
    } catch (error) {
      return false;
    }
  }

  function downloadFile(filename, content) {
    const blob = new Blob(['\uFEFF' + content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }

  /* ---------------- toast ---------------- */

  function showToast(message, isError) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.toggle('is-error', !!isError);
    els.toast.classList.add('is-visible');
    if (state.toastTimer) window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, 2900);
  }

  /* ---------------- global events ---------------- */

  function getOpenModal() {
    if (els.aiModal && !els.aiModal.hidden) return els.aiModal;
    if (els.importModal && !els.importModal.hidden) return els.importModal;
    return null;
  }

  function trapFocus(event, modal) {
    const focusable = Array.from(modal.querySelectorAll('button, [href], input, textarea, select, [tabindex]:not([tabindex="-1"])'))
      .filter(function (el) { return !el.disabled && el.offsetParent !== null; });
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleGlobalKeydown(event) {
    if (event.key === 'Escape') {
      const modal = getOpenModal();
      if (modal === els.aiModal) {
        closeAISettingsModal();
        return;
      }
      if (modal === els.importModal) {
        closeImportModal();
        return;
      }
      if (els.sidebar.classList.contains('is-open')) {
        closeSidebar();
        return;
      }
    }

    const openModal = getOpenModal();
    if (openModal && event.key === 'Tab') {
      trapFocus(event, openModal);
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      if (openModal) return;
      event.preventDefault();
      focusQuery();
    }
  }

  function bindEvents() {
    els.queryForm.addEventListener('submit', function (event) {
      event.preventDefault();
      runQuery(els.queryInput.value);
    });

    els.queryInput.addEventListener('input', resizeInput);
    els.queryInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        els.queryForm.requestSubmit();
      }
    });

    els.quickChips.addEventListener('click', function (event) {
      const target = event.target instanceof Element ? event.target : null;
      const chip = target ? target.closest('.quick-chip') : null;
      if (!chip) return;
      runQuery(chip.dataset.query);
    });

    els.synonymToggle.addEventListener('change', function () {
      state.synonymsEnabled = !!els.synonymToggle.checked;
      renderQuickChips();
    });

    els.aiToggle.addEventListener('change', function () {
      if (!state.ai.available) {
        els.aiToggle.checked = false;
        applyAIState();
        openAISettingsModal();
        return;
      }
      state.ai.enabled = !!els.aiToggle.checked;
      applyAIState();
    });

    els.aiStatusBtn.addEventListener('click', openAISettingsModal);
    els.aiSwitchLabel.addEventListener('click', function (event) {
      if (!state.ai.available) {
        event.preventDefault();
        openAISettingsModal();
      }
    });
    els.closeAiBtn.addEventListener('click', closeAISettingsModal);
    els.aiCancelBtn.addEventListener('click', closeAISettingsModal);
    els.aiModal.addEventListener('click', function (event) {
      if (event.target === els.aiModal) closeAISettingsModal();
    });
    els.aiKeyToggle.addEventListener('click', toggleAIKeyVisibility);
    els.aiSaveBtn.addEventListener('click', saveAISettings);
    els.aiClearBtn.addEventListener('click', clearAISettings);

    els.chat.addEventListener('click', handleChatClick);
    els.chat.addEventListener('keydown', handleChatKeydown);
    els.outline.addEventListener('click', handleOutlineClick);

    els.outlineToggle.addEventListener('click', toggleSidebar);
    els.sidebarBackdrop.addEventListener('click', closeSidebar);

    els.openImportBtn.addEventListener('click', function () { openImportModal('file'); });
    els.changeContractBtn.addEventListener('click', function () { openImportModal('file'); });
    els.closeImportBtn.addEventListener('click', closeImportModal);
    els.importModal.addEventListener('click', function (event) {
      if (event.target === els.importModal) closeImportModal();
    });

    els.tabFileBtn.addEventListener('click', function () { setImportTab('file'); });
    els.tabPasteBtn.addEventListener('click', function () { setImportTab('paste'); els.pasteInput.focus(); });

    els.dropZone.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        els.fileInput.click();
      }
    });
    els.dropZone.addEventListener('dragover', function (event) {
      event.preventDefault();
      els.dropZone.classList.add('is-dragover');
    });
    els.dropZone.addEventListener('dragleave', function () {
      els.dropZone.classList.remove('is-dragover');
    });
    els.dropZone.addEventListener('drop', function (event) {
      event.preventDefault();
      els.dropZone.classList.remove('is-dragover');
      const files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) handleFile(files[0]);
    });

    els.fileInput.addEventListener('change', function () {
      const file = els.fileInput.files && els.fileInput.files[0];
      if (file) handleFile(file);
    });

    els.pasteInput.addEventListener('input', updatePasteCount);
    els.pasteLoadBtn.addEventListener('click', handlePasteLoad);
    els.loadDemoBtn.addEventListener('click', loadDemoContract);

    els.newChatBtn.addEventListener('click', function () {
      if (!state.contract) return;
      state.activeRecordId = null;
      state.activeBlockLine = null;
      resetConversation();
      renderDocument();
      renderOutline();
      updateContext();
      els.docScroll.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      focusQuery();
    });

    els.clearActiveBtn.addEventListener('click', function () {
      if (!state.contract) return;
      state.currentResponse = null;
      state.activeResult = null;
      state.activeRecordId = null;
      state.activeBlockLine = null;
      clearActiveCards();
      renderDocument();
      renderOutline();
      updateContext();
      showToast('已清除当前定位与高亮');
    });

    els.topBtn.addEventListener('click', function () {
      els.docScroll.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });

    els.contextRevealBtn.addEventListener('click', function () {
      if (!state.activeRecordId) return;
      scrollToLocation(state.activeRecordId, state.activeBlockLine, { focusOnly: true });
    });

    document.addEventListener('keydown', handleGlobalKeydown);

    window.addEventListener('resize', function () {
      if (window.innerWidth > 1080) closeSidebar();
    });
  }

  /* ---------------- start ---------------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
