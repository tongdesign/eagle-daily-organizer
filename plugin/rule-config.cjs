'use strict';
const fs = require('fs');
const path = require('path');

const FILE_NAME = 'Eagle每日整理规则.json';
const FIELDS = { name: 'AI_ADD_NAME', annotation: 'AI_ADD_DESC', tags: 'AI_ADD_TAGS' };
const LEGACY_PROTOCOL_RE = /^资料保留协议\s+EAGLE_DESIGN_SAFE_V4[：:][^\n]*(?:\r?\n){1,2}/;

function stripLegacyProtocolHeader(text) {
  return String(text || '').replace(LEGACY_PROTOCOL_RE, '').trim();
}

function validate(config) {
  if (!config || config.version !== 1 || !config.rules || Array.isArray(config.rules)) {
    throw new Error('规则文件版本或格式不正确，请使用独立规则编辑器重新导出');
  }
  for (const key of Object.keys(FIELDS)) {
    if (typeof config.rules[key] !== 'string' || !config.rules[key].trim()
      || config.rules[key].length > 20000) {
      throw new Error('规则中的 ' + key + ' 必须填写文字，且不超过 20000 字符');
    }
  }
  return config;
}

function load(builtin, libraryPath) {
  const file = path.join(libraryPath, FILE_NAME);
  let raw;
  try {
    if (fs.statSync(file).size > 256000) throw new Error('规则文件超过 256 KB，请精简后重新导出');
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { action: builtin, custom: false };
    throw new Error(FILE_NAME + ' 无法读取：' + error.message);
  }
  let config;
  try { config = validate(JSON.parse(raw.replace(/^\uFEFF/, ''))); }
  catch (error) { throw new Error(FILE_NAME + ' 无效，本次未开始分析。' + error.message); }
  const action = JSON.parse(JSON.stringify(builtin));
  for (const [key, type] of Object.entries(FIELDS)) {
    const rule = action.rules.find((r) => r.action === type);
    if (rule && rule.value) {
      rule.value.customPrompt = stripLegacyProtocolHeader(config.rules[key]);
      if (key === 'tags' && Number.isFinite(Number(config.maxTagCount))) {
        rule.value.maxTagCount = Math.max(1, Math.min(50, Math.floor(Number(config.maxTagCount))));
      }
    }
  }
  return { action, custom: true };
}

module.exports = { FILE_NAME, LEGACY_PROTOCOL_RE, stripLegacyProtocolHeader, validate, load };
