/* =========================================================
   契约罗盘 · DeepSeek 客户端
   - 只与同源本地服务 /api/* 通信
   - AI 仅用于：查询理解、基于本地命中条款的解读
   - API Key 始终保存在服务端用户配置中
   ========================================================= */
(function () {
  'use strict';

  function apiRequest(path, options) {
    return fetch('/api' + path, options).then(function (response) {
      return response.text().then(function (text) {
        let data = null;
        try {
          data = text ? JSON.parse(text) : {};
        } catch (error) {
          throw new Error('本地 AI 服务返回了无法解析的数据。');
        }
        if (!response.ok) {
          const message = data && data.error && data.error.message
            ? data.error.message
            : ('本地 AI 服务请求失败（' + response.status + '）。');
          throw new Error(message);
        }
        return data;
      });
    }, function () {
      throw new Error('无法连接本地 AI 服务。请通过“启动.cmd”打开页面。');
    });
  }

  function getStatus() {
    return apiRequest('/health').then(function (data) { return data.api || {}; });
  }

  function saveSettings(payload) {
    return apiRequest('/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {})
    }).then(function (data) { return data.api || {}; });
  }

  function chat(messages, options) {
    const settings = options || {};
    const payload = {
      messages: messages,
      max_tokens: settings.maxTokens || 800,
      temperature: settings.temperature == null ? 0 : settings.temperature,
      reasoning_effort: settings.reasoningEffort || 'low',
      response_format: { type: 'json_object' }
    };
    return apiRequest('/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (data) {
      const choice = data && data.choices && data.choices[0];
      const message = choice && choice.message;
      const content = message && typeof message.content === 'string' ? message.content : '';
      if (!content.trim()) {
        if (choice && choice.finish_reason === 'length') {
          throw new Error('AI 输出被截断，请稍后再试。');
        }
        throw new Error('AI 没有返回文本内容。');
      }
      return content;
    });
  }

  function parseJsonContent(content) {
    let text = String(content || '').trim();
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    try {
      return JSON.parse(text);
    } catch (error) {
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(text.slice(start, end + 1));
        } catch (innerError) {
          /* fall through */
        }
      }
    }
    throw new Error('AI 返回了无法解析的结构化结果。');
  }

  function cleanKeyword(value) {
    return String(value == null ? '' : value)
      .replace(/\s+/g, ' ')
      .replace(/^[，,。.;；:：、\s]+/, '')
      .replace(/[，,。.;；:：、\s]+$/, '')
      .trim();
  }

  function sanitizeKeywords(list, fallback) {
    const output = [];
    if (Array.isArray(list)) {
      for (const item of list) {
        const keyword = cleanKeyword(item);
        if (!keyword || keyword.length > 30) continue;
        if (output.indexOf(keyword) === -1) output.push(keyword);
        if (output.length >= 4) break;
      }
    }
    if (!output.length && fallback) {
      const keyword = cleanKeyword(fallback);
      if (keyword && keyword.length <= 40) output.push(keyword);
    }
    return output;
  }

  function buildContractMenu(contract) {
    const lines = [];
    let chars = 0;
    let truncated = false;
    for (const rec of contract.records) {
      let line = '';
      if (rec.kind === 'chapter' || rec.kind === 'attachment') {
        line = (rec.no || '') + ' ' + (rec.title || '');
      } else if (rec.kind === 'clause') {
        line = '  ' + (rec.no || '') + ' ' + (rec.title || '');
      } else if (rec.kind === 'section') {
        line = '    ' + (rec.no || '') + '、' + (rec.title || '');
      } else if (rec.kind === 'heading' && rec.title) {
        line = rec.title;
      } else {
        continue;
      }
      line = line.trim();
      if (!line) continue;
      if (chars + line.length > 60000 || lines.length >= 1600) {
        truncated = true;
        break;
      }
      lines.push(line);
      chars += line.length + 1;
    }
    return { text: lines.join('\n'), truncated: truncated };
  }

  function understandQuery(contract, question) {
    const menu = buildContractMenu(contract);
    const system = [
      '你是“契约罗盘”的合同检索查询理解器。你只负责把用户问题转成适合在合同条款索引中检索的词语，不回答法律问题。',
      '只输出一个 JSON 对象，不要 Markdown、不要解释：',
      '{"rewritten":"用一句话复述用户要查的内容","keywords":["检索词1","检索词2"]}',
      '规则：',
      '1. rewritten 不超过 60 字，保留用户原意。',
      '2. keywords 给 2-4 个合同目录中真实出现的核心检索词，按重要性排序；不要罗列大量同义词，优先使用具体条款标题里的核心名词，去掉“怎么、如何、在哪、请问、多久、什么”等问句词。',
      '3. 如果目录里没有直接对应的词，再给最接近的合同用语。',
      '4. 不要编造条款号、金额、日期或合同中不存在的概念。'
    ].join('\n');
    const prompt = [
      '合同标题：' + (contract.title || contract.name || ''),
      '合同目录：',
      menu.text,
      menu.truncated ? '（目录较长，以上只是前一部分。）' : '',
      '',
      '用户问题：',
      String(question || '').trim()
    ].filter(function (line, index, array) {
      return !(line === '' && array[index - 1] === '');
    }).join('\n');

    return chat([
      { role: 'system', content: system },
      { role: 'user', content: prompt }
    ], { maxTokens: 700, reasoningEffort: 'low' }).then(function (content) {
      const data = parseJsonContent(content);
      const rewritten = String(data.rewritten || '').trim();
      const keywords = sanitizeKeywords(data.keywords, rewritten);
      if (!keywords.length) throw new Error('AI 没有给出可用的检索词。');
      return {
        keywords: keywords,
        rewritten: rewritten,
        raw: data
      };
    });
  }

  function blockPlainText(block) {
    if (!block) return '';
    if (block.type === 'p') {
      if (block.toc || block.tocHeading) return '';
      return String(block.text || '').trim();
    }
    if (block.type === 'table') {
      return (block.rows || []).map(function (row) {
        return (row || []).map(function (cell) { return String(cell || '').trim(); }).join(' | ');
      }).filter(Boolean).join('\n');
    }
    return '';
  }

  function recordTextLength(rec) {
    let total = 0;
    for (const block of (rec.blocks || [])) {
      total += blockPlainText(block).length;
    }
    return total;
  }

  function recordWindow(rec, focusLine, limit) {
    const blocks = rec.blocks || [];
    if (!blocks.length) return '';
    let index = blocks.findIndex(function (block) { return block.line === focusLine; });
    if (index < 0) index = 0;
    const start = Math.max(0, index - 2);
    const end = Math.min(blocks.length - 1, index + 2);
    const maxChars = limit || 4400;
    const pieces = [];
    let total = 0;
    for (let i = start; i <= end; i++) {
      const text = blockPlainText(blocks[i]);
      if (!text) continue;
      const available = maxChars - total;
      if (available <= 0) break;
      if (text.length <= available) {
        pieces.push(text);
        total += text.length;
      } else {
        pieces.push(text.slice(0, available));
        break;
      }
    }
    if (!pieces.length) return '';
    return '……（长条款/长合同，以下为命中段落及其相邻上下文）\n' + pieces.join('\n');
  }

  function recordContent(rec, limit) {
    const maxChars = limit || 6000;
    const parts = [];
    if (rec.kind === 'chapter' || rec.kind === 'attachment') {
      parts.push('标题：' + ((rec.no || '') + ' ' + (rec.title || '')).trim());
      const children = rec._children || [];
      if (children.length) {
        parts.push('下属条款：' + children.slice(0, 18).map(function (child) {
          return ((child.no || '') + ' ' + (child.title || '')).trim();
        }).join('；'));
      }
      return parts.join('\n').slice(0, maxChars);
    }

    for (const block of rec.blocks || []) {
      const text = blockPlainText(block);
      if (text) parts.push(text);
    }
    let result = parts.join('\n');
    if (result.length > maxChars) result = result.slice(0, maxChars) + '\n……（内容已截断）';
    return result;
  }

  function answerQuery(question, candidates) {
    const list = (candidates || []).slice(0, 5).filter(Boolean);
    if (!list.length) {
      return Promise.reject(new Error('没有可供 AI 解读的候选条款。'));
    }

    const candidateBlocks = [];
    for (let i = 0; i < list.length; i++) {
      const result = list[i];
      const rec = result.record || result;
      // 正常条款直接给全文；整份合同被识别成一个长记录时，必须给出命中段落附近的上下文，
      // 否则从记录开头截断会让模型看不到第 120 段这样的关键内容。
      const hugeRecord = (rec.blocks || []).length > 15 || recordTextLength(rec) > 6500;
      const content = hugeRecord && result.focusLine != null
        ? recordWindow(rec, result.focusLine, 4400)
        : recordContent(rec, 5200);
      const header = '[' + (i + 1) + '] ' + (result.path || rec.path || ((rec.no || '') + ' ' + (rec.title || '')).trim());
      const range = result.lineRange
        ? ('L' + result.lineRange.start + (result.lineRange.end !== result.lineRange.start ? '–L' + result.lineRange.end : ''))
        : '';
      const block = header + (range ? '（' + range + '）' : '') + '\n内容：\n' + (content.trim() || '（该条没有可读正文）');
      candidateBlocks.push(block);
    }

    const system = [
      '你是合同条款解读助手。用户的问题已经由本地索引检索到下面的候选条款。你只能依据候选条款回答，不能使用候选以外的知识。',
      '只输出一个 JSON 对象，不要 Markdown、不要解释：',
      '{"answer":"中文回答","citations":["1"],"best":"1","confidence":"high|medium|low"}',
      '规则：',
      '1. answer 使用简体中文，尽量不超过 200 字；有多个要点时可以分成短句。每个结论后用 [1] 这样的标记引用候选编号。',
      '2. 数字、日期、比例、期限、前提条件、例外情形必须与候选原文一致。',
      '3. 候选条款不足以回答时，直接说“根据已检索到的条款无法确定”，citations 留空，confidence 填 low。',
      '4. 不提供法律意见、诉讼建议或对条款效力的判断。',
      '5. 只输出 JSON。'
    ].join('\n');
    const prompt = [
      '用户问题：' + String(question || '').trim(),
      '',
      '候选条款：',
      candidateBlocks.join('\n\n')
    ].join('\n');

    return chat([
      { role: 'system', content: system },
      { role: 'user', content: prompt }
    ], { maxTokens: 1600, reasoningEffort: 'low' }).then(function (content) {
      const data = parseJsonContent(content);
      const answer = String(data.answer || '').trim();
      if (!answer) throw new Error('AI 没有给出解读内容。');
      const maxIndex = candidateBlocks.length;
      const citations = [];
      if (Array.isArray(data.citations)) {
        for (const raw of data.citations) {
          const index = Number(String(raw).replace(/[^\d]/g, ''));
          if (Number.isInteger(index) && index >= 1 && index <= maxIndex && citations.indexOf(index) === -1) {
            citations.push(index);
          }
        }
      }
      let bestIndex = 0;
      if (data.best != null && data.best !== '') {
        const index = Number(String(data.best).replace(/[^\d]/g, ''));
        if (Number.isInteger(index) && index >= 1 && index <= maxIndex) bestIndex = index;
      }
      const confidence = ['high', 'medium', 'low'].indexOf(data.confidence) !== -1 ? data.confidence : 'medium';
      return {
        answer: answer.slice(0, 4000),
        citations: citations,
        bestIndex: bestIndex,
        confidence: confidence,
        candidateCount: maxIndex
      };
    });
  }

  window.ContractAI = {
    getStatus: getStatus,
    saveSettings: saveSettings,
    understandQuery: understandQuery,
    answerQuery: answerQuery,
    buildContractMenu: buildContractMenu,
    recordContent: recordContent,
    chat: chat
  };
})();
