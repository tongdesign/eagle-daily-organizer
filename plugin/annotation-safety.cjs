'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const START = '\n\n【AI 设计分析】\n';
const END = '\n【AI 设计分析结束】';
const POLICY = 'EAGLE_DESIGN_SAFE_V4';
const REVISION = 'plain-annotation-v3-20261228';
const STALE_LOCK_MS = 60000;
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');

function sleepSync(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(1, ms));
  } catch (_) {
    const until = Date.now() + Math.max(1, ms);
    while (Date.now() < until) { /* fallback */ }
  }
}

function acquireLock(lockPath, staleMs = STALE_LOCK_MS) {
  const delays = [25, 50, 100, 150];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return fs.openSync(lockPath, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs >= staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch (statErr) {
        if (statErr.code === 'ENOENT') continue;
      }
      if (attempt === delays.length) {
        throw new Error('注释追踪锁被占用，请稍后重试');
      }
      sleepSync(delays[attempt]);
    }
  }
  throw new Error('无法获取注释追踪锁');
}

function renameWithRetry(src, dst) {
  const delays = [30, 60, 120, 200];
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      fs.renameSync(src, dst);
      return;
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || attempt === delays.length) {
        throw error;
      }
      sleepSync(delays[attempt]);
    }
  }
}

function trackingPath(context) {
  if (!context || !context.libraryPath || !/^[A-Za-z0-9_-]+$/.test(String(context.itemId || ''))) {
    throw new Error('缺少注释追踪所需的素材库或素材 ID，已保留原注释');
  }
  return path.join(context.libraryPath, '.eagle-ai-safety', 'annotations', context.itemId + '.json');
}

function readTracking(context) {
  if (!context) return null;
  const filename = trackingPath(context);
  let raw;
  try { raw = fs.readFileSync(filename, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  const value = JSON.parse(raw);
  if (value.version !== 1 || value.itemId !== context.itemId || !Array.isArray(value.entries)
      || value.sha256 !== hash(JSON.stringify(value.entries))
      || value.entries.some((e) => typeof e.block !== 'string' || !e.block || !Number.isInteger(e.offset) || e.offset < 0
        || typeof e.analysis !== 'string' || !e.block.endsWith(e.analysis) || !/^[a-f0-9]{64}$/.test(e.renderedHash))) {
    throw new Error('注释追踪记录损坏，已保留当前内容，请从备份核对后重试');
  }
  return value;
}

function writeTracking(context, entry) {
  const filename = trackingPath(context);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const lock = filename + '.lock';
  const fd = acquireLock(lock, context && context.staleLockMs);
  let temp;
  try {
    const prior = readTracking(context);
    const entries = [...(prior ? prior.entries : []).filter((e) => e.renderedHash !== entry.renderedHash), entry].slice(-64);
    const data = { version: 1, itemId: context.itemId, revision: REVISION, entries, sha256: hash(JSON.stringify(entries)) };
    temp = filename + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    const file = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n'); fs.fsyncSync(file); }
    finally { fs.closeSync(file); }
    renameWithRetry(temp, filename);
    const checked = readTracking(context);
    if (checked.entries.at(-1).renderedHash !== entry.renderedHash) throw new Error('注释追踪保存验证失败');
  } finally {
    try { fs.closeSync(fd); } catch (_) {}
    try { fs.unlinkSync(lock); } catch (_) {}
    try { if (temp && fs.existsSync(temp)) fs.unlinkSync(temp); } catch (_) {}
  }
}

function legacySection(value) {
  const text = String(value || '');
  const start = text.lastIndexOf(START);
  if (start < 0) return null;
  const end = text.indexOf(END, start + START.length);
  if (end < 0 || text.indexOf(START) !== start || text.indexOf(END, end + END.length) >= 0) {
    return null;
  }
  return { source: text.slice(0, start) + text.slice(end + END.length), analysis: text.slice(start + START.length, end) };
}

function splitAnnotation(value, context) {
  const text = String(value || '').replace(/\r\n/g, '\n');
  const old = legacySection(text);
  if (old) return old;
  const tracking = readTracking(context);
  if (!tracking || !text) return { source: text, analysis: '' };
  const exact = tracking.entries.slice().reverse().find((e) => e.renderedHash === hash(text));
  if (exact) {
    if (text.slice(exact.offset, exact.offset + exact.block.length) === exact.block) {
      return { source: text.slice(0, exact.offset) + text.slice(exact.offset + exact.block.length), analysis: exact.analysis };
    }
  }
  // Manual text before or after the AI block is preserved byte for byte.
  const matches = [];
  for (const entry of tracking.entries.slice().reverse()) {
    const start = text.indexOf(entry.block);
    if (start < 0) continue;
    if (text.indexOf(entry.block, start + 1) >= 0) {
      return { source: text, analysis: '' };
    }
    const end = start + entry.block.length;
    if (!matches.some((m) => m.end === end && m.analysis === entry.analysis)) matches.push({ start, end, analysis: entry.analysis });
  }
  if (matches.length === 1) {
    const m = matches[0];
    return { source: text.slice(0, m.start) + text.slice(m.end), analysis: m.analysis };
  }
  if (tracking.entries.some((e) => e.sourceHash === hash(text) || e.beforeHash === hash(text))) {
    return { source: text, analysis: '' };
  }
  // If the user manually edited the previous AI analysis, preserve the entire current text as protected source
  // and safely append the new analysis after a blank line instead of deadlocking future re-runs.
  return { source: text, analysis: '' };
}

function sourceAnnotation(value, context) {
  const source = splitAnnotation(value, context).source;
  if (source.length > 100000) throw new Error('原注释超过十万字符；已停止本项处理，没有截断或覆盖，请单独处理长文。');
  return source;
}

function compose(previous, source, analysis, context) {
  if (!analysis) throw new Error('AI 注释为空，保留原注释');
  if (analysis.includes(START.trim()) || analysis.includes(END.trim())) throw new Error('AI 输出包含保留段落标记，已拒绝写入');
  const block = (source ? '\n\n' : '') + analysis;
  const rendered = source + block;
  writeTracking(context, {
    analysis,
    block,
    offset: source.length,
    sourceHash: hash(source),
    beforeHash: hash(String(previous || '').replace(/\r\n/g, '\n')),
    renderedHash: hash(rendered)
  });
  return rendered;
}

function mergeAnnotation(previous, generated, context) {
  const analysis = String(generated || '').trim();
  return compose(previous, splitAnnotation(previous, context).source, analysis, context);
}

function snapshot(item) {
  const copy = {};
  for (const key of ['id', 'name', 'annotation', 'tags', 'folders', 'url', 'ext', 'star']) {
    const value = item[key];
    copy[key] = value === undefined ? (['tags', 'folders'].includes(key) ? [] : '') : value;
  }
  return copy;
}

function backupItem(libraryPath, item, workflow) {
  if (!libraryPath || !item || !/^[A-Za-z0-9_-]+$/.test(String(item.id || ''))) {
    throw new Error('缺少安全备份所需的素材库路径或素材 ID，未修改素材');
  }
  const before = snapshot(item);
  const serialized = JSON.stringify(before);
  const digest = crypto.createHash('sha256').update(serialized).digest('hex');
  const directory = path.join(libraryPath, '.eagle-ai-safety', 'items', item.id);
  fs.mkdirSync(directory, { recursive: true });
  const filename = path.join(directory, digest + '.json');
  const payload = { version: 1, at: new Date().toISOString(), workflow, sha256: digest, before };
  try {
    const fd = fs.openSync(filename, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(payload, null, 2) + '\n'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const readback = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (readback.sha256 !== digest || JSON.stringify(readback.before) !== serialized) {
    throw new Error('原始资料备份校验失败，未修改素材');
  }
  return filename;
}

function readBackup(backupFile) {
  const raw = fs.readFileSync(backupFile, 'utf8');
  const payload = JSON.parse(raw);
  if (!payload || payload.version !== 1 || !payload.before || typeof payload.before !== 'object') {
    throw new Error('备份文件格式无效');
  }
  const serialized = JSON.stringify(payload.before);
  if (payload.sha256 && hash(serialized) !== payload.sha256) {
    throw new Error('备份文件校验和不匹配');
  }
  return payload.before;
}

function readLatestBackup(libraryPath, itemId) {
  if (!libraryPath || !/^[A-Za-z0-9_-]+$/.test(String(itemId || ''))) {
    throw new Error('缺少素材库路径或素材 ID');
  }
  const directory = path.join(libraryPath, '.eagle-ai-safety', 'items', itemId);
  const files = fs.readdirSync(directory)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const full = path.join(directory, f);
      return { full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (!files.length) throw new Error('未找到该素材的备份记录');
  return { file: files[0].full, before: readBackup(files[0].full) };
}

module.exports = {
  POLICY,
  REVISION,
  START,
  END,
  STALE_LOCK_MS,
  splitAnnotation,
  sourceAnnotation,
  mergeAnnotation,
  backupItem,
  readBackup,
  readLatestBackup,
  snapshot,
  readTracking
};
