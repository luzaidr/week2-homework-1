/* =========================================================
   契约罗盘 · 合同解析与条款检索内核
   - Word 段落/表格、纯文本、Markdown 解析
   - 条款结构索引
   - 关键词 / 条款号 / 章节号 / 文本块直达
   - 同义扩展、近似词回退
   该文件不依赖第三方库（Word 解压由 JSZip 完成）。
   ========================================================= */
(function () {
  'use strict';

  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const RE_CHAPTER = /^(第[一二三四五六七八九十百零〇两\d]+[条章编])(?:[\s\u3000:：、.．\-]+(.*))?$/;
  const RE_ATTACH = /^(附件[一二三四五六七八九十百零〇两\d]+)(?:[\s\u3000:：、.．\-]+(.*))?$/;
  const RE_CLAUSE = /^(\d+(?:\.\d+){1,3})[\s\u3000:：、.．\-]+(\S.*)$/;
  const RE_PARAGRAPH = /^(第\s*\d+\s*段)\s*[（(]\s*([^）)]+?)\s*[）)]/;
  const RE_SECTION = /^([一二三四五六七八九十百]+)、[\s\u3000]*(.*)$/;
  const RE_SECTION_PAREN = /^[（(]([一二三四五六七八九十百]+)[)）][\s\u3000]*(.*)$/;
  const RE_TOC_SUFFIX = /(?:\t|\.{3,}|…{2,}|·{3,}|-{4,})\s*\d+\s*$/;
  const RE_TOC_LINK = /^\[[^\]]+\]\(#[^)]+\)\s*$/;

  const CN_NUMS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

  const SYNONYMS = {
    '违约金': ['违约责任', '逾期付款', '逾期交货', '赔偿损失'],
    '违约金上限': ['违约金累计上限', '累计上限', '违约金', '违约责任'],
    '违约金累计上限': ['违约金上限', '累计上限'],
    '违约责任': ['违约金', '赔偿损失', '损失赔偿'],
    '违约': ['违约责任', '违约金'],
    '逾期交货': ['逾期交付'],
    '逾期交付': ['逾期交货'],
    '逾期': ['逾期交货', '逾期交付', '逾期付款'],
    '质保期': ['质量保证期', '保修期', '保证期'],
    '质量保证期': ['质保期', '保修期', '保证期'],
    '保修期': ['质保期', '质量保证期', '保证期'],
    '保证期': ['质保期', '质量保证期', '保修期'],
    '质保金': ['质量保证金'],
    '质量保证金': ['质保金'],
    '付款': ['支付', '价款', '货款', '付款方式', '支付方式'],
    '支付': ['付款', '价款', '货款', '支付方式'],
    '付款方式': ['支付方式', '结算方式', '付款'],
    '支付方式': ['付款方式', '结算方式'],
    '结算方式': ['付款方式', '支付方式'],
    '合同价款': ['合同价格', '合同总价', '合同金额', '价款'],
    '合同价格': ['合同价款', '合同总价', '合同金额'],
    '合同总价': ['合同价款', '合同价格', '合同金额'],
    '价款': ['合同价款', '合同价格', '合同总价'],
    '验收': ['检验', '检测', '考核', '最终验收', '终验'],
    '检验': ['验收', '检测', '试验'],
    '交付': ['交货', '到货', '供货'],
    '交货': ['交付', '到货', '供货'],
    '交付期限': ['交货期', '交付时间', '交货期限', '工期'],
    '知识产权': ['著作权', '专利', '商标', '软件著作权', '许可'],
    '保密': ['商业秘密', '保密义务'],
    '争议': ['纠纷', '仲裁', '诉讼', '管辖'],
    '争议解决': ['纠纷解决', '仲裁', '诉讼', '管辖'],
    '不可抗力': ['免责', '顺延'],
    '解除': ['终止'],
    '终止': ['解除'],
    '发票': ['开票', '增值税专用发票', '增值税'],
    '培训': ['技术培训', '操作培训'],
    '质量': ['质量标准', '质量要求'],
    '包装': ['包装标准', '包装要求'],
    '运输': ['运输方式', '运输组织'],
    '保险': ['投保', '保险责任'],
    '通知': ['送达', '书面通知'],
    '送达': ['通知', '送达地址'],
    '所有权': ['所有权转移', '产权'],
    '风险': ['风险转移', '毁损灭失'],
    '工期': ['交付期限', '进度', '交货期'],
    '进度': ['工期', '交付期限']
  };

  const MAX_RESULTS = 60;

  /* ---------------- basic utilities ---------------- */

  function normalizeSpace(value) {
    return String(value == null ? '' : value)
      .replace(/\u00a0/g, ' ')
      .replace(/\r\n?/g, '\n');
  }

  function normalizeQuery(value) {
    return normalizeSpace(value).replace(/[ \t]+/g, ' ').trim();
  }

  function unique(list) {
    return Array.from(new Set(list));
  }

  function stripExtension(name) {
    return String(name || '').replace(/\.[^.]+$/, '');
  }

  function numberToChinese(num) {
    let n = Number(num);
    if (!Number.isFinite(n) || n < 0 || n > 99) return String(num);
    if (n < 10) return CN_NUMS[n];
    if (n === 10) return '十';
    if (n < 20) return '十' + CN_NUMS[n - 10];
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return CN_NUMS[tens] + '十' + (ones ? CN_NUMS[ones] : '');
  }

  function isTocText(text, style) {
    const t = String(text || '').trim();
    const s = String(style || '').toLowerCase();
    if (!t) return false;
    if (s === 'toc heading' || /^toc\s*\d+$/.test(s) || s.indexOf('目录') !== -1) return true;
    if (RE_TOC_SUFFIX.test(t) || RE_TOC_LINK.test(t)) return true;
    if (/^目\s*录$/.test(t.replace(/\s+/g, ''))) return true;
    return false;
  }

  function isHeadingStyle(style) {
    const s = String(style || '').toLowerCase().replace(/\s+/g, ' ').trim();
    return /^heading [1-9]$/.test(s) || /^标题 [1-9]$/.test(s) || /^heading[1-9]$/.test(s) || s === 'title' || s === '标题';
  }

  function headingLevel(style) {
    const m = String(style || '').toLowerCase().match(/(?:heading|标题)\s*([1-9])/);
    return m ? Number(m[1]) : 0;
  }

  function isBlankText(value) {
    return !String(value || '').trim();
  }

  /* ---------------- text parsing ---------------- */

  function expandLongLine(line) {
    if (line.length <= 850) return [line];
    let expanded = line
      .replace(/(第[一二三四五六七八九十百零〇两\d]+[条章编])/g, '\n$1')
      .replace(/(附件[一二三四五六七八九十百零〇两\d]+)/g, '\n$1')
      .replace(/(\d+\.\d+(?=[\s\u3000]))/g, '\n$1')
      .replace(/^\n+/, '');
    let pieces = expanded.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
    const output = [];
    for (const piece of pieces) {
      if (piece.length <= 900) {
        output.push(piece);
        continue;
      }
      let buffer = '';
      const sentences = piece.match(/[^。；;！？!?]+[。；;！？!?]?/g) || [piece];
      for (const sentence of sentences) {
        if (buffer && buffer.length + sentence.length > 650) {
          output.push(buffer.trim());
          buffer = '';
        }
        buffer += sentence;
      }
      if (buffer.trim()) output.push(buffer.trim());
    }
    return output;
  }

  function parsePlainText(text, options) {
    const markdown = !!(options && options.markdown);
    const rawLines = normalizeSpace(text).split('\n');
    const expanded = [];
    for (const rawLine of rawLines) {
      const line = rawLine.replace(/\t/g, '  ');
      if (line.length > 850) {
        const pieces = expandLongLine(line);
        for (let i = 0; i < pieces.length; i++) expanded.push(pieces[i]);
      } else {
        expanded.push(line);
      }
    }

    const blocks = [];
    let lineNo = 0;
    for (let raw of expanded) {
      let line = raw.trim();
      if (!line) continue;

      let style = 'Normal';
      if (markdown) {
        const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
        if (heading) {
          style = 'Heading ' + heading[1].length;
          line = heading[2].trim();
        } else {
          line = line
            .replace(/\*\*(.+?)\*\*/g, '$1')
            .replace(/__(.+?)__/g, '$1')
            .replace(/^\s*[-*+]\s+/, '· ')
            .replace(/^>\s?/, '');
        }
      }
      if (!line) continue;

      const tocHeading = /^目\s*录$/.test(line.replace(/\s+/g, ''));
      const toc = tocHeading || isTocText(line, style);
      lineNo += 1;
      blocks.push({
        line: lineNo,
        type: 'p',
        style: style,
        text: line,
        toc: toc,
        tocHeading: tocHeading
      });
    }
    return blocks;
  }

  /* ---------------- DOCX parsing ---------------- */

  function wAttr(node, attr) {
    if (!node) return '';
    const ns = node.getAttributeNS(W_NS, attr);
    if (ns != null) return ns;
    return node.getAttribute('w:' + attr) || node.getAttribute(attr) || '';
  }

  function directChildrenByLocalName(node, name) {
    const out = [];
    if (!node) return out;
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      if (children[i].localName === name) out.push(children[i]);
    }
    return out;
  }

  function extractParagraphText(paragraph) {
    const out = [];
    function walk(node) {
      const children = node.childNodes || [];
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.nodeType !== 1) continue;
        const name = child.localName;
        if (name === 't') {
          out.push(child.textContent || '');
        } else if (name === 'tab') {
          out.push('\t');
        } else if (name === 'br' || name === 'cr') {
          out.push('\n');
        } else if (name === 'instrText' || name === 'delText' || name === 'txbxContent') {
          /* field codes, deleted text and nested text boxes are not contract body */
        } else {
          walk(child);
        }
      }
    }
    walk(paragraph);
    return out.join('');
  }

  async function parseDocxBuffer(buffer) {
    if (!window.JSZip) throw new Error('缺少 Word 解析组件，无法读取 .docx 文件。');
    let zip;
    try {
      zip = await window.JSZip.loadAsync(buffer);
    } catch (error) {
      throw new Error('无法打开这个 Word 文件，文件可能已损坏。');
    }
    const docFile = zip.file('word/document.xml');
    if (!docFile) throw new Error('这不是有效的 Word 文档（缺少正文结构）。');
    const xmlText = await docFile.async('string');
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) {
      throw new Error('Word 文档正文解析失败。');
    }
    const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
    if (!body) throw new Error('Word 文档中没有可读取的正文。');

    const styleMap = {};
    const stylesFile = zip.file('word/styles.xml');
    if (stylesFile) {
      const stylesXml = await stylesFile.async('string');
      const stylesDoc = parser.parseFromString(stylesXml, 'application/xml');
      const styleNodes = stylesDoc.getElementsByTagNameNS(W_NS, 'style');
      for (let i = 0; i < styleNodes.length; i++) {
        const node = styleNodes[i];
        const id = wAttr(node, 'styleId');
        const nameNode = node.getElementsByTagNameNS(W_NS, 'name')[0];
        const name = nameNode ? wAttr(nameNode, 'val') : '';
        if (id) styleMap[id] = name || id;
      }
    }

    const blocks = [];
    let lineNo = 0;
    const bodyChildren = body.children || [];
    for (let i = 0; i < bodyChildren.length; i++) {
      const child = bodyChildren[i];
      if (child.localName === 'p') {
        let text = extractParagraphText(child);
        text = text.replace(/\u000b/g, '\n');
        const pPr = child.getElementsByTagNameNS(W_NS, 'pPr')[0];
        let styleId = '';
        if (pPr) {
          const pStyle = pPr.getElementsByTagNameNS(W_NS, 'pStyle')[0];
          if (pStyle) styleId = wAttr(pStyle, 'val');
        }
        const style = styleMap[styleId] || styleId || 'Normal';
        lineNo += 1;
        blocks.push({
          line: lineNo,
          type: 'p',
          style: style,
          text: text,
          toc: isTocText(text, style)
        });
      } else if (child.localName === 'tbl') {
        const trNodes = directChildrenByLocalName(child, 'tr');
        const rows = [];
        for (let r = 0; r < trNodes.length; r++) {
          const tcNodes = directChildrenByLocalName(trNodes[r], 'tc');
          if (!tcNodes.length) continue;
          const row = [];
          for (let c = 0; c < tcNodes.length; c++) {
            const paragraphs = directChildrenByLocalName(tcNodes[c], 'p');
            const cells = [];
            for (let p = 0; p < paragraphs.length; p++) {
              const cellText = extractParagraphText(paragraphs[p]).trim();
              if (cellText) cells.push(cellText);
            }
            row.push(cells.join(' / ').replace(/\n/g, ' / '));
          }
          if (row.some(function (cell) { return cell.trim(); })) rows.push(row);
        }
        if (rows.length) {
          lineNo += 1;
          blocks.push({
            line: lineNo,
            type: 'table',
            rows: rows
          });
        }
      }
    }
    return blocks;
  }

  /* ---------------- document structure ---------------- */

  function matchChapter(text) {
    const m = String(text || '').trim().match(RE_CHAPTER);
    if (!m) return null;
    return { no: m[1], title: (m[2] || '').trim() };
  }

  function matchAttachment(text) {
    const m = String(text || '').trim().match(RE_ATTACH);
    if (!m) return null;
    return { no: m[1], title: (m[2] || '').trim() };
  }

  function matchClause(text) {
    const m = String(text || '').trim().match(RE_CLAUSE);
    if (!m) return null;
    return { no: m[1], title: (m[2] || '').trim() };
  }

  function matchParagraph(text) {
    const m = String(text || '').trim().match(RE_PARAGRAPH);
    if (!m) return null;
    return {
      no: m[1].replace(/\s+/g, ''),
      title: (m[2] || '').trim()
    };
  }

  function matchSection(text) {
    const t = String(text || '').trim();
    let m = t.match(RE_SECTION);
    if (!m) m = t.match(RE_SECTION_PAREN);
    if (!m) return null;
    return { no: m[1], title: (m[2] || '').trim() };
  }

  function extractChapterNo(chapter) {
    const m = String(chapter || '').trim().match(/^(第[一二三四五六七八九十百零〇两\d]+[条章编])/);
    return m ? m[1] : '';
  }

  function buildContract(name, blocks, options) {
    const normalized = (blocks || []).map(function (block, index) {
      const copy = Object.assign({}, block);
      if (!copy.line) copy.line = index + 1;
      if (copy.type === 'p' && copy.toc === undefined) {
        copy.toc = isTocText(copy.text, copy.style);
      }
      return copy;
    });

    const records = [];
    let current = null;
    let chapter = null;
    let attachment = null;

    function newRecord(kind, no, title, chapterName, attachmentName, parentKey) {
      const rec = {
        id: kind + '-' + records.length,
        kind: kind,
        no: no,
        title: title,
        chapter: chapterName || null,
        attachment: attachmentName || null,
        parentKey: parentKey || null,
        start_line: null,
        end_line: null,
        blocks: []
      };
      records.push(rec);
      return rec;
    }

    for (const block of normalized) {
      let structural = null;
      if (block.type === 'p') {
        const text = String(block.text || '').trim();
        const style = block.style || '';
        const heading = isHeadingStyle(style);
        const toc = block.toc || isTocText(block.text, style);
        if (text && !toc) {
          const chapterMatch = matchChapter(text);
          const attachmentMatch = matchAttachment(text);
          const paragraphMatch = matchParagraph(text);
          const clauseMatch = matchClause(text);
          const sectionMatch = attachment && matchSection(text);
          if (chapterMatch) {
            attachment = null;
            current = newRecord('chapter', chapterMatch.no, chapterMatch.title, chapterMatch.no, null, null);
            chapter = current;
            structural = 'chapter';
          } else if (attachmentMatch) {
            attachment = attachmentMatch.no;
            chapter = null;
            current = newRecord('attachment', attachmentMatch.no, attachmentMatch.title, null, attachmentMatch.no, null);
            structural = 'attachment';
          } else if (paragraphMatch) {
            current = newRecord(
              'clause',
              paragraphMatch.no,
              paragraphMatch.title,
              chapter ? (chapter.no + '  ' + chapter.title).trim() : null,
              null,
              chapter ? chapter.no : null
            );
            current.inlineTitle = true;
            structural = 'paragraph';
          } else if (clauseMatch && !attachment) {
            current = newRecord(
              'clause',
              clauseMatch.no,
              clauseMatch.title,
              chapter ? (chapter.no + '  ' + chapter.title).trim() : null,
              null,
              chapter ? chapter.no : null
            );
            structural = 'clause';
          } else if (sectionMatch) {
            current = newRecord(
              'section',
              sectionMatch.no,
              sectionMatch.title,
              null,
              attachment,
              attachment
            );
            structural = 'section';
          } else if (heading) {
            attachment = null;
            chapter = null;
            current = newRecord('heading', '', text, null, null, null);
            structural = 'heading';
          }
        }
      }

      if (!current) {
        current = newRecord('preamble', '合同首部', '封面、目录与合同首部', null, null, null);
      }
      current.blocks.push(block);
      if (current.start_line == null) current.start_line = block.line;
      current.end_line = block.line;
    }

    if (!records.length) {
      current = newRecord('preamble', '合同首部', '合同首部', null, null, null);
    }

    return {
      name: name || '未命名合同',
      title: options && options.title,
      project: options && options.project,
      meta: (options && options.meta) || {},
      source: (options && options.source) || '本地文件',
      records: records
    };
  }

  function extractMeta(records) {
    const meta = {};
    const patterns = [
      /^(合同编号|项目名称|项目编号|买方|卖方|甲方|乙方|签订地点|签订日期|采购人|供应商)[：:]\s*(.+)$/,
      /^(合同编号|项目名称|项目编号|买方|卖方|甲方|乙方|签订地点|签订日期)[：:]\s*(.+)$/
    ];
    let scanned = 0;
    for (const rec of records) {
      if (!['preamble', 'heading'].includes(rec.kind)) break;
      for (const block of rec.blocks) {
        if (block.toc) continue;
        if (block.type === 'p') {
          const text = String(block.text || '').trim();
          for (const pattern of patterns) {
            const m = text.match(pattern);
            if (m && m[2]) {
              meta[m[1]] = m[2].trim();
              break;
            }
          }
        } else if (block.type === 'table') {
          for (const row of block.rows || []) {
            if (row.length >= 2) {
              const key = String(row[0] || '').replace(/[：:]\s*$/, '').trim();
              const value = String(row[1] || '').trim();
              if (key && value && key.length <= 20 && !meta[key]) meta[key] = value;
            }
          }
        }
      }
      scanned += 1;
      if (scanned >= 3) break;
    }
    return meta;
  }

  function deriveTitle(records, name) {
    for (const rec of records) {
      if (['chapter', 'attachment', 'clause', 'section'].includes(rec.kind)) break;
      for (const block of rec.blocks) {
        if (block.type !== 'p' || block.toc || block.tocHeading) continue;
        const text = String(block.text || '').trim();
        if (!text) continue;
        const pure = text.replace(/[：:].*$/, '').trim();
        if (text.length <= 40 && !/^(合同编号|项目名称|买方|卖方|甲方|乙方|签订|法定代表|注册地址|联系人|电话|邮箱|地址)/.test(pure)) {
          return text;
        }
      }
    }
    return stripExtension(name) || '未命名合同';
  }

  function getRecordDisplayTitle(rec) {
    if (!rec) return '';
    if (rec.kind === 'clause') return ((rec.no ? rec.no + ' ' : '') + rec.title).trim();
    if (rec.kind === 'section') return ((rec.no ? rec.no + '、' : '') + rec.title).trim();
    if (rec.kind === 'chapter' || rec.kind === 'attachment') return ((rec.no ? rec.no + ' ' : '') + rec.title).trim();
    if (rec.kind === 'preamble') return rec.title || '合同首部';
    return rec.title || rec.no || '条款';
  }

  function getRecordNo(rec) {
    if (!rec) return '';
    if (rec.kind === 'preamble') return rec.no || '合同首部';
    if (rec.kind === 'heading') return '';
    return rec.no || '';
  }

  function getKindLabel(rec) {
    if (!rec) return '';
    if (rec.kind === 'clause') return rec.inlineTitle ? '段落' : '条款';
    if (rec.kind === 'section') return '附件小节';
    if (rec.kind === 'chapter') return '章节';
    if (rec.kind === 'attachment') return '附件';
    if (rec.kind === 'heading') return '标题';
    return '合同首部';
  }

  function buildRecordPath(rec) {
    if (!rec) return '';
    if (rec.kind === 'clause') {
      return (rec.chapter ? rec.chapter + ' > ' : '') + rec.no + ' ' + rec.title;
    }
    if (rec.kind === 'section') {
      return (rec.attachment ? rec.attachment + ' > ' : '') + rec.no + '、' + rec.title;
    }
    if (rec.kind === 'chapter' || rec.kind === 'attachment') {
      return ((rec.no || '') + ' ' + (rec.title || '')).trim();
    }
    if (rec.kind === 'preamble') return rec.title || '合同首部';
    return rec.title || rec.no || '';
  }

  function finalizeContract(data) {
    const contract = Object.assign({}, data || {});
    const records = contract.records || [];
    contract.records = records;

    let maxLine = 0;
    for (const rec of records) {
      rec.blocks = rec.blocks || [];
      for (const block of rec.blocks) {
        if (!block.line) block.line = maxLine + 1;
        maxLine = Math.max(maxLine, block.line || 0);
        if (block.type === 'p' && block.toc === undefined) {
          block.toc = isTocText(block.text, block.style);
        }
        if (block.type === 'p' && block.tocHeading === undefined) {
          block.tocHeading = /^目\s*录$/.test(String(block.text || '').replace(/\s+/g, ''));
        }
        if (block.type === 'p' && block.tocHeading) block.toc = true;
      }
      if (rec.start_line == null) {
        const first = rec.blocks.find(function (b) { return b.line; });
        rec.start_line = first ? first.line : 0;
      }
      if (rec.end_line == null) {
        rec.end_line = rec.start_line || 0;
      }
      for (const block of rec.blocks) {
        if (block.line) rec.end_line = Math.max(rec.end_line, block.line);
      }
    }

    contract.total_lines = maxLine || records.reduce(function (sum, rec) { return sum + rec.blocks.length; }, 0);
    const meta = Object.assign({}, extractMeta(records), contract.meta || {});
    contract.meta = meta;
    contract.title = contract.title || deriveTitle(records, contract.name);
    contract.project = contract.project || meta['项目名称'] || meta['项目'] || '';
    contract.source = contract.source || '本地文件';

    for (const rec of records) {
      rec.path = buildRecordPath(rec);
      rec.title = rec.title || '';
      if (rec.kind === 'clause') {
        rec.parentKey = rec.parentKey || extractChapterNo(rec.chapter) || null;
      } else if (rec.kind === 'section') {
        rec.parentKey = rec.parentKey || rec.attachment || null;
      } else {
        rec.parentKey = null;
      }
    }

    const containers = records.filter(function (rec) {
      return rec.kind === 'chapter' || rec.kind === 'attachment' || rec.kind === 'heading';
    });
    const containerByNo = new Map();
    for (const rec of containers) {
      rec._children = [];
      if (rec.no && !containerByNo.has(rec.no)) containerByNo.set(rec.no, rec);
    }
    for (const rec of records) {
      rec._children = rec._children || [];
      rec._parent = null;
      if (rec.kind === 'clause' || rec.kind === 'section') {
        const parent = rec.parentKey ? containerByNo.get(rec.parentKey) : null;
        if (parent) {
          rec._parent = parent;
          parent._children.push(rec);
        }
      }
    }
    for (const container of containers) {
      container._children.sort(function (a, b) { return (a.start_line || 0) - (b.start_line || 0); });
      let spanEnd = container.end_line || container.start_line || 0;
      for (const child of container._children) {
        spanEnd = Math.max(spanEnd, child.end_line || 0);
      }
      container._spanEnd = spanEnd;
    }
    for (const rec of records) {
      rec._spanEnd = rec._spanEnd || rec.end_line;
    }

    const blockByLine = new Map();
    const corpusParts = [];
    const stats = {
      chapters: 0,
      attachments: 0,
      clauses: 0,
      sections: 0,
      headings: 0,
      preambles: 0,
      tables: 0,
      blocks: 0,
      chars: 0
    };
    for (const rec of records) {
      if (rec.kind === 'chapter') stats.chapters += 1;
      else if (rec.kind === 'attachment') stats.attachments += 1;
      else if (rec.kind === 'clause') stats.clauses += 1;
      else if (rec.kind === 'section') stats.sections += 1;
      else if (rec.kind === 'heading') stats.headings += 1;
      else if (rec.kind === 'preamble') stats.preambles += 1;
      corpusParts.push(rec.title || '', rec.no || '');
      for (const block of rec.blocks) {
        blockByLine.set(block.line, { block: block, record: rec });
        stats.blocks += 1;
        if (block.type === 'p') {
          const text = String(block.text || '');
          stats.chars += text.length;
          if (!block.toc && !block.tocHeading) corpusParts.push(text);
        } else if (block.type === 'table') {
          stats.tables += 1;
          for (const row of block.rows || []) {
            const rowText = row.join(' ');
            stats.chars += rowText.length;
            corpusParts.push(rowText);
          }
        }
      }
    }

    contract._containers = containers;
    contract._blockByLine = blockByLine;
    contract._searchCorpus = corpusParts.join('\n').toLowerCase();
    contract._stats = stats;
    contract._rawStats = stats;
    contract.stats = stats;
    return contract;
  }

  /* ---------------- query parsing ---------------- */

  function extractTerms(raw) {
    let text = normalizeQuery(raw);
    if (!text) return [];

    const stopPatterns = [
      /请问|请帮我|帮我|帮忙|麻烦|我想问一下|我想问|我想知道|我想|我要|请/g,
      /查一下|查一查|查找一下|查找|查查|查|查下|搜一下|搜索一下|搜索|搜|检索|找一下|找找|找到|找|看一下|看看|看|定位一下|定位/g,
      /这份合同里|这份合同|本合同中|本合同里|合同里|合同中|合同内|文本中|文件中|文档中/g,
      /在哪里|在哪儿|在哪一条|在哪一节|在哪一章|在哪|什么位置|位置|哪里|哪儿/g,
      /第几个条款|第几条|第几节|第几章|哪一条|哪一节|哪一章|哪个条款/g,
      /从什么时候开始|从何时开始|什么时候开始|何时开始|起算时间|起算/g,
      /怎么约定|如何约定|怎么规定|如何规定|是怎么约定|是怎么规定|怎么写的|如何表述|怎样约定|怎样规定/g,
      /有多少|有哪些|包括哪些|包括什么|是什么|是多少|多少钱|多久|多长时间|多少|几年|几个月|几天|何时|什么时候|哪些|什么/g,
      /是不是|是否|有没有/g,
      /条款内容|条款|内容|约定|规定/g,
      /如何计算|怎么计算|怎么算|如何确定|怎么确定|如何承担|怎样计算/g,
      /如何|怎么|怎样/g,
      /的/g
    ];

    for (const pattern of stopPatterns) {
      text = text.replace(pattern, ' ');
    }

    text = text.replace(/[，,、;；。.？?！!：:（）()\[\]【】《》<>“”"'`]/g, ' ');
    text = text.replace(/([\u4e00-\u9fff]{2})(?:以及|和|及|与)(?=[\u4e00-\u9fff]{2})/g, '$1 ');

    const chunks = text.split(/\s+/).map(function (chunk) {
      return chunk
        .trim()
        .replace(/^(?:是|有|关于|有关|针对|对于|在|对)+/, '')
        .replace(/(?:的|是|有|吗|呢|啊|吧|呀|么)+$/, '')
        .trim();
    }).filter(Boolean);

    return unique(chunks).slice(0, 8);
  }

  function buildForms(terms, synonymsEnabled) {
    const formMap = new Map();
    const expansions = [];

    function addForm(text, kind, source) {
      const clean = String(text || '').trim();
      if (!clean) return;
      const lower = clean.toLowerCase();
      const existing = formMap.get(lower);
      if (!existing) {
        formMap.set(lower, { text: clean, lower: lower, kind: kind, source: source || clean });
      } else if (kind === 'direct' && existing.kind !== 'direct') {
        existing.kind = 'direct';
        existing.source = source || existing.source;
      }
    }

    const keys = Object.keys(SYNONYMS).sort(function (a, b) { return b.length - a.length; });
    for (const term of terms) {
      addForm(term, 'direct', term);
      let matchedKeys = [];
      if (SYNONYMS[term]) {
        matchedKeys = [term];
      } else {
        matchedKeys = keys.filter(function (key) { return term.indexOf(key) !== -1; }).slice(0, 2);
      }
      if (!synonymsEnabled) continue;
      for (const key of matchedKeys) {
        const variants = SYNONYMS[key] || [];
        if (key !== term) addForm(key, 'synonym', term);
        for (const variant of variants) addForm(variant, 'synonym', key);
        if (variants.length) {
          expansions.push({ source: term, key: key, variants: variants.slice() });
        }
      }
    }

    return {
      forms: Array.from(formMap.values()),
      expansions: expansions
    };
  }

  function detectDirectTarget(raw, contract) {
    const q = normalizeQuery(raw);
    if (!q) return null;

    // “第N段（标题）”是合同正文中显式写出的段落编号；如果确实存在这样的条款，优先于“第N段=文本块N”的行号解释。
    let m = q.match(/第\s*(\d+)\s*段/);
    if (m) {
      const label = '第' + m[1] + '段';
      const paragraphRecord = contract.records.find(function (item) {
        return item.kind === 'clause' && item.inlineTitle && item.no === label;
      });
      if (paragraphRecord) return { kind: 'clause', record: paragraphRecord };
    }

    m = q.match(/(?:^|[\s，,。；;])(?:L|line)\s*(\d+)\b/i) || q.match(/第\s*(\d+)\s*(?:行|段|块|个文本块)/);
    if (m) {
      const line = Number(m[1]);
      const item = contract._blockByLine.get(line);
      if (item) return { kind: 'line', line: line, record: item.record, block: item.block };
    }

    m = q.match(/(?:第\s*)?(\d+(?:\.\d+){1,3})\s*(?:条|节|款)?/);
    if (m) {
      const rec = contract.records.find(function (item) {
        return item.no === m[1] && (item.kind === 'clause' || item.kind === 'section');
      });
      if (rec) return { kind: 'clause', record: rec };
    }

    m = q.match(/第\s*([0-9一二三四五六七八九十百零〇两]+)\s*([条章节编])/);
    if (m) {
      const number = m[1];
      const unit = m[2];
      const cn = /^\d+$/.test(number) ? numberToChinese(Number(number)) : number;
      const units = [];
      if (unit === '章') units.push('章', '条', '编');
      else if (unit === '条') units.push('条', '章', '编');
      else units.push(unit, '章', '条');
      const candidates = [];
      for (const no of [number, cn]) {
        for (const u of units) candidates.push('第' + no + u);
      }
      const rec = contract.records.find(function (item) {
        return (item.kind === 'chapter' || item.kind === 'attachment') && candidates.indexOf(item.no) !== -1;
      });
      if (rec) return { kind: 'chapter', record: rec };
    }

    m = q.match(/附件\s*([0-9一二三四五六七八九十百零〇两]+)/);
    if (m) {
      const number = m[1];
      const cn = /^\d+$/.test(number) ? numberToChinese(Number(number)) : number;
      const candidates = [number, cn].map(function (value) { return '附件' + value; });
      const rec = contract.records.find(function (item) {
        return item.kind === 'attachment' && candidates.indexOf(item.no) !== -1;
      });
      if (rec) return { kind: 'attachment', record: rec };
    }

    return null;
  }

  /* ---------------- matching ---------------- */

  function collectMatches(text, forms) {
    const source = String(text || '');
    const haystack = source.toLowerCase();
    const spans = [];
    let direct = 0;
    let synonym = 0;
    if (!source || !forms || !forms.length) {
      return { spans: spans, count: 0, direct: 0, synonym: 0 };
    }
    for (const form of forms) {
      const needle = form.lower;
      if (!needle) continue;
      let from = 0;
      while (from <= haystack.length) {
        const at = haystack.indexOf(needle, from);
        if (at < 0) break;
        spans.push({ start: at, end: at + needle.length, kind: form.kind });
        if (form.kind === 'direct') direct += 1;
        else synonym += 1;
        from = at + needle.length;
      }
    }
    spans.sort(function (a, b) {
      return a.start - b.start || b.end - a.end;
    });
    const merged = [];
    for (const span of spans) {
      const last = merged[merged.length - 1];
      if (last && span.start <= last.end) {
        last.end = Math.max(last.end, span.end);
      } else {
        merged.push({ start: span.start, end: span.end });
      }
    }
    return { spans: merged, count: merged.length, direct: direct, synonym: synonym };
  }

  function makeSnippet(text, spans, maxLength) {
    const source = String(text || '');
    const limit = maxLength || 190;
    if (source.length <= limit) {
      return {
        text: source,
        spans: (spans || []).filter(function (span) {
          return span.start < source.length && span.end > 0;
        }).map(function (span) {
          return { start: Math.max(0, span.start), end: Math.min(source.length, span.end) };
        })
      };
    }
    let focus = spans && spans.length ? spans[0].start : 0;
    let start = Math.max(0, focus - Math.floor(limit * 0.3));
    start = Math.min(start, Math.max(0, source.length - limit));
    const end = Math.min(source.length, start + limit);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < source.length ? '…' : '';
    const slice = source.slice(start, end);
    const offset = prefix.length;
    const rel = (spans || []).map(function (span) {
      return {
        start: Math.max(0, span.start - start) + offset,
        end: Math.min(end, span.end) - start + offset
      };
    }).filter(function (span) {
      return span.end > offset && span.start < offset + slice.length;
    });
    return {
      text: prefix + slice + suffix,
      spans: rel
    };
  }

  function getBlockSegments(block) {
    if (!block) return [];
    if (block.type === 'p') {
      const text = String(block.text || '');
      if (!text.trim() || block.toc || block.tocHeading) return [];
      return [{ text: text, row: null }];
    }
    if (block.type === 'table') {
      const segments = [];
      for (let i = 0; i < (block.rows || []).length; i++) {
        const row = block.rows[i] || [];
        const text = row.join(' ｜ ');
        if (text.trim()) segments.push({ text: text, row: i });
      }
      return segments;
    }
    return [];
  }

  function hasSearchableBody(rec) {
    if (rec.kind === 'chapter' || rec.kind === 'attachment') return true;
    if (rec.kind === 'heading') {
      return rec.blocks.some(function (block) {
        if (block.type === 'table') return true;
        const text = String(block.text || '').trim();
        if (!text || block.toc || block.tocHeading) return false;
        return block.line !== rec.start_line;
      });
    }
    return true;
  }

  function searchByTerms(contract, forms) {
    const results = [];
    let totalHits = 0;
    let totalRecords = 0;

    for (const rec of contract.records) {
      if (!hasSearchableBody(rec)) continue;
      let hitCount = 0;
      let score = 0;
      const hitBlocks = [];

      for (const block of rec.blocks) {
        if (block.line === rec.start_line && rec.kind !== 'preamble' && !rec.inlineTitle) continue;
        const segments = getBlockSegments(block);
        for (const segment of segments) {
          const matched = collectMatches(segment.text, forms);
          if (!matched.count) continue;
          hitCount += matched.count;
          score += matched.direct * 10 + matched.synonym * 4;
          hitBlocks.push({
            block: block,
            row: segment.row,
            text: segment.text,
            spans: matched.spans,
            direct: matched.direct,
            synonym: matched.synonym
          });
        }
      }

      const titleMatch = collectMatches(rec.title || '', forms);
      if (titleMatch.count) {
        hitCount += titleMatch.count;
        const titleWeight = (rec.kind === 'chapter' || rec.kind === 'attachment') ? 0.42 : (rec.kind === 'heading' ? 0.65 : 1);
        score += (titleMatch.direct * 30 + titleMatch.synonym * 11) * titleWeight;
      }
      if (!hitCount) continue;

      if (rec.kind === 'clause') score += 4;
      else if (rec.kind === 'section') score += 2;
      else if (rec.kind === 'preamble') score += 1;

      if (hitBlocks.length) {
        hitBlocks.sort(function (a, b) {
          const scoreA = a.direct * 10 + a.synonym * 4;
          const scoreB = b.direct * 10 + b.synonym * 4;
          return scoreB - scoreA || (a.block.line || 0) - (b.block.line || 0);
        });
      }
      const best = hitBlocks[0] || null;
      let snippet;
      if (best) {
        snippet = makeSnippet(best.text, best.spans, 180);
      } else {
        let contextBlock = rec.blocks.find(function (block) {
          if (block.line === rec.start_line && rec.kind !== 'preamble' && !rec.inlineTitle) return false;
          return block.type === 'table' || (block.type === 'p' && !block.toc && !block.tocHeading && String(block.text || '').trim());
        });
        if (!contextBlock && rec._children && rec._children.length) {
          contextBlock = getFirstContentBlock(rec._children[0]);
        }
        let contextText = '';
        if (contextBlock) {
          if (contextBlock.type === 'p') contextText = contextBlock.text;
          else contextText = (contextBlock.rows || []).map(function (row) { return row.join(' ｜ '); }).join(' / ');
        }
        snippet = makeSnippet(contextText || rec.title || '', [], 160);
      }

      totalHits += hitCount;
      totalRecords += 1;
      results.push({
        record: rec,
        score: score,
        hitCount: hitCount,
        best: best,
        snippet: snippet
      });
    }

    results.sort(function (a, b) {
      return b.score - a.score || (a.record.start_line || 0) - (b.record.start_line || 0);
    });

    return {
      results: results,
      totalHits: totalHits,
      totalRecords: totalRecords
    };
  }

  function fallbackTerms(terms, corpus) {
    const found = [];
    for (const term of terms) {
      if (!term || term.length <= 2) continue;
      let match = '';
      const maxLength = Math.min(term.length - 1, 12);
      for (let length = maxLength; length >= 3 && !match; length--) {
        for (let i = 0; i + length <= term.length; i++) {
          const candidate = term.slice(i, i + length).toLowerCase();
          if (corpus.indexOf(candidate) !== -1) {
            match = term.slice(i, i + length);
            break;
          }
        }
      }
      if (match) found.push(match);
    }
    return unique(found);
  }

  /* ---------------- direct results ---------------- */

  function getFirstContentBlock(rec) {
    if (!rec) return null;
    for (const block of rec.blocks) {
      if (block.type === 'table') return block;
      if (block.type === 'p' && !block.toc && !block.tocHeading && String(block.text || '').trim()) {
        if (block.line === rec.start_line && !rec.inlineTitle && (rec.kind === 'chapter' || rec.kind === 'attachment' || rec.kind === 'heading' || rec.kind === 'clause' || rec.kind === 'section')) {
          continue;
        }
        return block;
      }
    }
    return rec.blocks[0] || null;
  }

  function getBlockPlainText(block) {
    if (!block) return '';
    if (block.type === 'p') return String(block.text || '');
    return (block.rows || []).map(function (row) { return row.join(' ｜ '); }).join(' / ');
  }

  function makeDirectResult(contract, rec, focusLine, options) {
    const opts = options || {};
    let block = null;
    if (focusLine != null) {
      block = rec.blocks.find(function (item) { return item.line === focusLine; }) || null;
    }
    if (!block) block = getFirstContentBlock(rec) || rec.blocks[0] || null;
    let text = '';
    // 卡片摘录取“正文”而不是条款标题；定位仍回到标题或命中的文本块。
    let snippetBlock = opts.snippetBlock || null;
    if (!snippetBlock) {
      if (rec.kind === 'chapter' || rec.kind === 'attachment') {
        snippetBlock = block;
      } else {
        snippetBlock = getFirstContentBlock(rec) || block;
      }
    }
    if (snippetBlock) text = getBlockPlainText(snippetBlock);
    if (!text) text = getRecordDisplayTitle(rec);
    const lineRange = rec.kind === 'chapter' || rec.kind === 'attachment'
      ? { start: rec.start_line, end: rec._spanEnd || rec.end_line }
      : { start: rec.start_line, end: rec.end_line };
    return {
      key: rec.id,
      record: rec,
      no: getRecordNo(rec),
      title: rec.title || rec.no || '',
      displayTitle: getRecordDisplayTitle(rec),
      kindLabel: getKindLabel(rec),
      path: rec.path,
      lineRange: lineRange,
      focusLine: focusLine != null ? focusLine : rec.start_line,
      hitCount: 0,
      direct: true,
      snippet: makeSnippet(text, [], opts.snippetLength || 260),
      hitRow: null,
      sourceMode: opts.sourceMode || 'direct'
    };
  }

  function getChapterResults(contract, rec) {
    const results = [makeDirectResult(contract, rec, rec.start_line, { snippetLength: 180 })];
    const children = rec._children || [];
    if (children.length) {
      const label = rec.kind === 'attachment'
        ? '含 ' + children.length + ' 个小节：'
        : '含 ' + children.length + ' 个条款节：';
      const titles = children.map(function (child) { return getRecordDisplayTitle(child); }).join('、');
      results[0].snippet = makeSnippet(label + titles, [], 240);
    }
    for (const child of children) {
      results.push(makeDirectResult(contract, child, child.start_line, { snippetLength: 220 }));
    }
    return results;
  }

  function buildTrace(intent, options) {
    const opts = options || {};
    if (intent === 'clause') {
      const rec = opts.record;
      return [
        { tool: 'parse_query', label: rec.inlineTitle ? '识别段落号' : '识别条款号', detail: (rec.no || '') + ' ' + (rec.title || '') },
        { tool: 'search_clauses', label: '查找合同索引', detail: '定位到 ' + rec.path },
        { tool: 'locate_source', label: '回传原文位置', detail: 'L' + rec.start_line + '–L' + rec.end_line + ' · ' + (getKindLabel(rec)) }
      ];
    }
    if (intent === 'chapter' || intent === 'attachment') {
      const rec = opts.record;
      const count = (rec._children || []).length;
      return [
        { tool: 'parse_query', label: '识别' + (intent === 'attachment' ? '附件号' : '章节号'), detail: (rec.no || '') + ' ' + (rec.title || '') },
        { tool: 'search_clauses', label: '展开下属条款', detail: '找到 ' + count + ' 个下属' + (intent === 'attachment' ? '小节' : '条款节') },
        { tool: 'locate_source', label: '回传原文位置', detail: 'L' + rec.start_line + '–L' + (rec._spanEnd || rec.end_line) }
      ];
    }
    if (intent === 'line') {
      const block = opts.block || {};
      const rec = opts.record || {};
      return [
        { tool: 'parse_query', label: '识别文本块', detail: 'L' + (block.line || '') },
        { tool: 'search_clauses', label: '回查所属条款', detail: rec.path || '合同原文' },
        { tool: 'locate_source', label: '回传原文位置', detail: 'L' + (block.line || '') + ' · ' + (block.type === 'table' ? '表格' : '段落') }
      ];
    }
    if (intent === 'keyword') {
      const original = opts.originalTerms || [];
      const terms = opts.terms || original;
      const approximate = !!opts.approximate;
      const expansions = opts.expansions || [];
      const results = opts.results || [];
      const totalRecords = opts.totalRecords || results.length;
      const totalHits = opts.totalHits || 0;
      const exact = opts.exactResults || 0;
      let step1 = '关键词：' + original.join('、');
      if (approximate) {
        step1 += '；未找到完整表述，近似为：' + terms.join('、');
      } else if (expansions.length) {
        const labels = [];
        for (const expansion of expansions) {
          for (const variant of expansion.variants) {
            if (labels.indexOf(variant) === -1) labels.push(variant);
          }
        }
        if (labels.length) step1 += '；同义扩展：' + labels.slice(0, 5).join('、') + (labels.length > 5 ? '…' : '');
      }
      let step2 = '检索 ' + (opts.blocks || 0) + ' 个文本块 · ' + totalRecords + ' 个条款 / ' + totalHits + ' 处命中';
      if (!totalRecords && exact) step2 = '检索 ' + (opts.blocks || 0) + ' 个文本块 · 未命中';
      let step3 = '没有可回传的原文位置';
      if (results.length) {
        const first = results[0];
        step3 = '最佳位置：' + (first.record.path || '') + ' · L' + first.focusLine;
      }
      return [
        { tool: 'parse_query', label: '理解问题', detail: step1 },
        { tool: 'search_clauses', label: '检索合同索引', detail: step2 },
        { tool: 'locate_source', label: '回传原文位置', detail: step3 }
      ];
    }
    return [
      { tool: 'parse_query', label: '理解问题', detail: '没有识别到可检索的关键词或条款号' },
      { tool: 'search_clauses', label: '检索合同索引', detail: '未发起检索' },
      { tool: 'locate_source', label: '回传原文位置', detail: '没有可回传的位置' }
    ];
  }

  function finalizeResultContract(contract, results) {
    return results.map(function (result) {
      const rec = result.record;
      const block = result.best ? result.best.block : null;
      return {
        key: rec.id,
        record: rec,
        no: getRecordNo(rec),
        title: rec.title || '',
        displayTitle: getRecordDisplayTitle(rec),
        kindLabel: getKindLabel(rec),
        path: rec.path,
        lineRange: {
          start: rec.start_line,
          end: rec.kind === 'chapter' || rec.kind === 'attachment' ? (rec._spanEnd || rec.end_line) : rec.end_line
        },
        focusLine: result.best ? result.best.block.line : rec.start_line,
        hitCount: result.hitCount || 0,
        direct: false,
        snippet: result.snippet,
        hitRow: result.best ? result.best.row : null,
        hitBlockType: block ? block.type : null,
        best: (result.best && result.best.block) || null
      };
    });
  }

  /* ---------------- main query entry ---------------- */

  function analyzeQuery(contract, raw, options) {
    const settings = options || {};
    const synonymsEnabled = settings.synonyms !== false;
    const rawQuery = normalizeQuery(raw);
    const direct = detectDirectTarget(rawQuery, contract);

    if (direct) {
      let intent = direct.kind;
      let record = direct.record;
      let results;
      let title;
      let sub;
      let trace;

      if (intent === 'clause') {
        results = [makeDirectResult(contract, record, record.start_line, { snippetLength: 260 })];
        title = '已锁定' + (record.inlineTitle ? '段落 ' : '条款 ') + (record.no || '');
        sub = (record.title || '') + ' · 右侧已同步定位';
        trace = buildTrace('clause', { record: record });
      } else if (intent === 'chapter' || intent === 'attachment') {
        results = getChapterResults(contract, record);
        const childName = intent === 'attachment' ? '小节' : '条款节';
        title = '已锁定' + (intent === 'attachment' ? '附件 ' : '章节 ') + (record.no || '');
        sub = (record.title || '') + ' · 含 ' + (record._children || []).length + ' 个' + childName;
        trace = buildTrace(intent, { record: record });
      } else if (intent === 'line') {
        const line = direct.line;
        results = [makeDirectResult(contract, record, line, { snippetLength: 260, snippetBlock: direct.block })];
        results[0].focusLine = line;
        title = '已锁定文本块 L' + line;
        sub = (record.path || '') + ' · ' + (direct.block && direct.block.type === 'table' ? '表格' : '段落');
        trace = buildTrace('line', { record: record, block: direct.block });
      }

      return {
        id: 'r-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
        rawQuery: rawQuery,
        intent: intent,
        direct: direct,
        results: results,
        totalRecords: results.length,
        totalHits: 0,
        shown: results.length,
        truncated: false,
        approximate: false,
        title: title,
        sub: sub,
        trace: trace,
        query: {
          raw: rawQuery,
          intent: intent,
          originalTerms: [],
          terms: [],
          forms: [],
          expansions: [],
          approximate: false,
          termsSource: 'direct',
          direct: direct
        }
      };
    }

    let presetTerms = [];
    if (Array.isArray(settings.terms)) {
      presetTerms = settings.terms.map(function (term) {
        return String(term == null ? '' : term).replace(/\s+/g, ' ').trim();
      }).filter(function (term) {
        return term.length > 0 && term.length <= 40;
      }).slice(0, 8);
      presetTerms = unique(presetTerms);
    }
    let originalTerms = presetTerms.length ? presetTerms : extractTerms(rawQuery);
    const termsSource = presetTerms.length ? 'preset' : 'local';
    if (!originalTerms.length) {
      return {
        id: 'r-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
        rawQuery: rawQuery,
        intent: 'invalid',
        direct: null,
        results: [],
        totalRecords: 0,
        totalHits: 0,
        shown: 0,
        truncated: false,
        approximate: false,
        title: '请输入更具体的检索词',
        sub: '可以输入“违约金”“质保期”或直接输入条款号，例如 10.1',
        trace: buildTrace('invalid'),
        query: {
          raw: rawQuery,
          intent: 'invalid',
          originalTerms: [],
          terms: [],
          forms: [],
          expansions: [],
          approximate: false,
          termsSource: termsSource,
          direct: null
        }
      };
    }

    let terms = originalTerms;
    let formsInfo = buildForms(terms, synonymsEnabled);
    let search = searchByTerms(contract, formsInfo.forms);
    let approximate = false;
    let approximateFrom = [];

    if (!search.results.length) {
      const fallback = fallbackTerms(terms, contract._searchCorpus);
      if (fallback.length) {
        approximate = true;
        approximateFrom = originalTerms;
        terms = fallback;
        formsInfo = buildForms(terms, synonymsEnabled);
        search = searchByTerms(contract, formsInfo.forms);
      }
    }

    const totalRecords = search.totalRecords;
    const totalHits = search.totalHits;
    const shownResults = search.results.slice(0, MAX_RESULTS);
    const results = finalizeResultContract(contract, shownResults);
    const truncated = search.results.length > MAX_RESULTS;

    let title;
    let sub;
    if (totalRecords) {
      title = approximate
        ? '按近似词「' + terms.join('、') + '」找到 ' + totalRecords + ' 个条款'
        : '找到 ' + totalRecords + ' 个相关条款';
      sub = totalHits + ' 处命中 · 按相关度排序' + (truncated ? ' · 展示前 ' + MAX_RESULTS + ' 条' : '');
    } else {
      title = '没有找到匹配内容';
      sub = '已检索 ' + contract._stats.blocks + ' 个文本块，没有找到“' + originalTerms.join('、') + '”';
    }

    const trace = buildTrace('keyword', {
      originalTerms: originalTerms,
      terms: terms,
      expansions: formsInfo.expansions,
      approximate: approximate,
      results: results,
      totalRecords: totalRecords,
      totalHits: totalHits,
      exactResults: search.results.length,
      blocks: contract._stats.blocks
    });

    return {
      id: 'r-' + Date.now() + '-' + Math.floor(Math.random() * 100000),
      rawQuery: rawQuery,
      intent: 'keyword',
      direct: null,
      results: results,
      totalRecords: totalRecords,
      totalHits: totalHits,
      shown: results.length,
      truncated: truncated,
      approximate: approximate,
      approximateFrom: approximateFrom,
      title: title,
      sub: sub,
      trace: trace,
      query: {
        raw: rawQuery,
        intent: 'keyword',
        originalTerms: originalTerms,
        terms: terms,
        forms: formsInfo.forms,
        expansions: formsInfo.expansions,
        approximate: approximate,
        termsSource: termsSource,
        direct: null
      }
    };
  }

  function getSuggestions(contract, options) {
    const synonymsEnabled = !options || options.synonyms !== false;
    const candidateQueries = ['违约金', '质保期', '付款节点', '验收标准', '争议解决', '知识产权'];
    const suggestions = [];
    for (const candidate of candidateQueries) {
      const terms = extractTerms(candidate);
      if (!terms.length) continue;
      const forms = buildForms(terms, synonymsEnabled).forms;
      const search = searchByTerms(contract, forms);
      if (search.results.length) suggestions.push(candidate);
      if (suggestions.length >= 5) break;
    }
    const clauseRecords = contract.records.filter(function (rec) { return rec.kind === 'clause'; });
    let target = clauseRecords.find(function (rec) { return rec.no === '10.1'; }) || clauseRecords[0];
    if (target) {
      const label = '第' + target.no + '条';
      if (suggestions.indexOf(label) === -1) suggestions.push(label);
    }
    if (suggestions.length < 5) {
      for (const rec of clauseRecords.slice(0, 4)) {
        const label = '第' + rec.no + '条';
        if (suggestions.indexOf(label) === -1) suggestions.push(label);
        if (suggestions.length >= 5) break;
      }
    }
    return suggestions.slice(0, 6);
  }

  window.ContractEngine = {
    W_NS: W_NS,
    SYNONYMS: SYNONYMS,
    MAX_RESULTS: MAX_RESULTS,
    normalizeQuery: normalizeQuery,
    parsePlainText: parsePlainText,
    parseDocxBuffer: parseDocxBuffer,
    buildContract: buildContract,
    finalizeContract: finalizeContract,
    analyzeQuery: analyzeQuery,
    getSuggestions: getSuggestions,
    buildForms: buildForms,
    extractTerms: extractTerms,
    numberToChinese: numberToChinese,
    isTocText: isTocText,
    isHeadingStyle: isHeadingStyle,
    getRecordDisplayTitle: getRecordDisplayTitle,
    getRecordNo: getRecordNo,
    getKindLabel: getKindLabel,
    collectMatches: collectMatches
  };
})();
