(function () {
  'use strict';
  const keys = ['name', 'annotation', 'tags'];
  const filename = 'Eagle每日整理规则.json';
  const LEGACY_PROTOCOL_RE = /^资料保留协议\s+EAGLE_DESIGN_SAFE_V4[：:][^\n]*(?:\r?\n){1,2}/;

  const AI_META_PROMPT = [
    '请你帮我为 Eagle 插件「每日整理」生成一套自定义素材整理规则。',
    '',
    '我的行业 / 素材库方向：【在这里填写，例如：商业摄影 / UI 界面设计 / 插画概念 / 建筑空间 / 工业产品】',
    '我平时找参考最常按哪些维度检索：【例如：景别构图、光线色调、材质风格、场景类型、界面模式等】',
    '命名偏好：【例如：简洁自然短语，突出主体 + 核心视觉特征】',
    '标签偏好：【例如：每张 5–8 个纯中文短词，不使用冒号前缀】',
    '',
    '请严格按以下三段输出（我可以直接分别复制粘贴进「设计规则编辑器」对应的三个文本框；不需要写 JSON 格式要求或原注释保留协议，插件会自动注入保护外壳）：',
    '',
    '### 1. 名称规则',
    '（明确命名结构、优先级、字数与禁止项）',
    '',
    '### 2. 注释规则',
    '（明确需要拆解的可见视觉要素、描述顺序与段落篇幅，要求事实直述、避免空洞形容词与套话）',
    '',
    '### 3. 标签规则',
    '（给出贴合本行业的常用词维度、禁用泛化词、单张标签数量与去重原则）'
  ].join('\n');

  function stripLegacyHeader(text) {
    return String(text || '').replace(LEGACY_PROTOCOL_RE, '').trim();
  }

  function validate(value) {
    if (!value || value.version !== 1 || !value.rules || Array.isArray(value.rules)) {
      throw new Error('请选择本编辑器导出的规则 JSON 文件');
    }
    for (const key of keys) {
      if (typeof value.rules[key] !== 'string' || !value.rules[key].trim() || value.rules[key].length > 20000) {
        throw new Error('三段规则都需要填写，每段不超过 20000 字符');
      }
    }
    return {
      version: 1,
      rules: Object.fromEntries(keys.map((key) => [key, stripLegacyHeader(value.rules[key])]))
    };
  }

  function parse(text) {
    return validate(JSON.parse(String(text || '').replace(/^\uFEFF/, '')));
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { validate, parse, stripLegacyHeader, AI_META_PROMPT };
  }
  if (typeof document === 'undefined') return;

  const get = (id) => document.getElementById(id);
  const defaults = parse(get('defaultRules').textContent);
  let dirty = false;

  function status(text, tone) {
    const el = get('editorStatus');
    if (!el) return;
    el.textContent = text;
    el.dataset.tone = tone || 'neutral';
  }

  function fill(value) {
    for (const key of keys) get(key + 'Rule').value = value.rules[key];
    dirty = false;
  }

  function mayReplace() {
    return !dirty || window.confirm('当前修改尚未导出，确定替换编辑区内容吗？');
  }

  fill(defaults);

  for (const key of keys) {
    get(key + 'Rule').addEventListener('input', () => {
      dirty = true;
      status('有未导出的修改。导出后需放入当前 .library 素材库才能生效。');
    });
  }

  const copyPromptBtn = get('copyAiPrompt');
  if (copyPromptBtn) {
    copyPromptBtn.addEventListener('click', () => {
      copyToClipboard(AI_META_PROMPT).then(() => {
        const orig = copyPromptBtn.textContent;
        copyPromptBtn.textContent = '已复制提示词';
        status('已复制 AI 生成提示词。发给任意 AI 并填好你的行业，再将生成的三段规则贴入下方导出即可。', 'success');
        setTimeout(() => { copyPromptBtn.textContent = orig; }, 1800);
      }).catch(() => {
        status('复制失败，请检查浏览器剪贴板权限。', 'error');
      });
    });
  }

  get('importRules').addEventListener('click', () => {
    if (mayReplace()) get('ruleFile').click();
  });

  get('ruleFile').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 256000) throw new Error('规则文件超过 256 KB，请选择正确的规则文件');
      fill(parse(await file.text()));
      status('已导入 ' + file.name + '（旧版协议头已自动剥离，运行时仍由插件自动注入）。修改后重新导出并替换素材库中的文件。', 'success');
    } catch (error) {
      status('导入失败：' + error.message, 'error');
    } finally {
      event.target.value = '';
    }
  });

  get('resetRules').addEventListener('click', () => {
    if (mayReplace()) {
      fill(defaults);
      status('已载入内置品牌与平面设计规则。此操作只改变编辑区，尚未修改素材库。');
    }
  });

  get('exportRules').addEventListener('click', () => {
    try {
      const value = validate({
        version: 1,
        rules: Object.fromEntries(keys.map((key) => [key, get(key + 'Rule').value]))
      });
      const blob = new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      dirty = false;
      status('已发起下载。请将文件放入当前 .library 素材库，与 images 同级；仅下载尚未生效。', 'success');
    } catch (error) {
      status('无法导出：' + error.message, 'error');
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (dirty) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
})();
