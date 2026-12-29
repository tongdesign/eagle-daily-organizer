#!/usr/bin/env node
'use strict';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PLUGIN_DIR = path.join(ROOT, 'plugin');
const GUIDE_DIR = path.join(ROOT, 'guide');
const RULES_DIR = path.join(ROOT, 'rules');
const INSTALLED_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'Eagle', 'Plugins', 'eagle-daily-organizer-share');
const RELEASES_DIR = path.resolve(ROOT, '../releases');

const manifest = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'manifest.json'), 'utf8'));
const VERSION = manifest.version;
const PACKAGE_DIR_NAME = `每日整理安装包-${VERSION}`;
const EAGLEPLUGIN_NAME = `${PACKAGE_DIR_NAME}.eagleplugin`;
const ZIP_PATH = path.join(RELEASES_DIR, `Eagle-Daily-Organizer-v${VERSION}.zip`);

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function removeDsStore(dir) {
  let removed = 0;
  function walk(cur) {
    if (!fs.existsSync(cur)) return;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name === '.DS_Store') {
        fs.unlinkSync(full);
        removed += 1;
      }
    }
  }
  walk(dir);
  return removed;
}

function syncCanonicalRules() {
  const canonicalJsonPath = path.join(RULES_DIR, 'Eagle每日整理规则.json');
  const canonicalMdPath = path.join(RULES_DIR, '设计规则V7.md');
  const canonical = JSON.parse(fs.readFileSync(canonicalJsonPath, 'utf8'));
  const canonicalText = JSON.stringify(canonical, null, 2) + '\n';

  // 1. Sync plugin/action.json from canonical rules
  const actionPath = path.join(PLUGIN_DIR, 'action.json');
  const action = JSON.parse(fs.readFileSync(actionPath, 'utf8'));
  const map = { AI_ADD_NAME: 'name', AI_ADD_DESC: 'annotation', AI_ADD_TAGS: 'tags' };
  for (const rule of action.rules) {
    const key = map[rule.action];
    if (key && typeof canonical.rules[key] === 'string') {
      rule.value.customPrompt = canonical.rules[key];
    }
  }
  fs.writeFileSync(actionPath, JSON.stringify(action, null, 2) + '\n', 'utf8');

  // 2. Sync guide/其他资料/ copies
  const guideOtherDir = path.join(GUIDE_DIR, '其他资料');
  fs.mkdirSync(guideOtherDir, { recursive: true });
  fs.writeFileSync(path.join(guideOtherDir, 'Eagle每日整理规则.json'), canonicalText, 'utf8');
  fs.copyFileSync(canonicalMdPath, path.join(guideOtherDir, '设计规则V7.md'));

  // 3. Inject canonical JSON into guide/设计规则编辑器.html #defaultRules
  const editorPath = path.join(GUIDE_DIR, '设计规则编辑器.html');
  const editorHtml = fs.readFileSync(editorPath, 'utf8');
  const inlineJson = JSON.stringify(canonical).replace(/<\//g, '<\\/');
  const updatedHtml = editorHtml.replace(
    /<script id="defaultRules" type="application\/json">[\s\S]*?<\/script>/,
    `<script id="defaultRules" type="application/json">${inlineJson}</script>`
  );
  if (!updatedHtml.includes('<script id="defaultRules" type="application/json">')) {
    throw new Error('设计规则编辑器.html 缺少 #defaultRules 挂载点');
  }
  fs.writeFileSync(editorPath, updatedHtml, 'utf8');

  // 4. Copy project root MIT LICENSE into plugin/LICENSE
  fs.copyFileSync(path.join(ROOT, 'LICENSE'), path.join(PLUGIN_DIR, 'LICENSE'));
}

function walkFiles(dir) {
  const out = [];
  function walk(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name !== '.DS_Store') out.push(path.relative(dir, full));
    }
  }
  walk(dir);
  return out.sort();
}

function syncInstalledPlugin() {
  if (!fs.existsSync(INSTALLED_DIR)) {
    fs.mkdirSync(INSTALLED_DIR, { recursive: true });
  }
  const preserveNames = new Set(['window-state.json']);
  const srcFiles = new Set(walkFiles(PLUGIN_DIR));

  // Remove stale files from installed dir while preserving window-state.json
  function prune(cur) {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      const rel = path.relative(INSTALLED_DIR, full);
      if (preserveNames.has(rel)) continue;
      if (entry.isDirectory()) {
        prune(full);
        if (fs.readdirSync(full).length === 0) fs.rmdirSync(full);
      } else if (!srcFiles.has(rel)) {
        fs.unlinkSync(full);
      }
    }
  }
  prune(INSTALLED_DIR);

  for (const rel of srcFiles) {
    const src = path.join(PLUGIN_DIR, rel);
    const dst = path.join(INSTALLED_DIR, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
}

function buildReleaseZipAndVerify() {
  fs.mkdirSync(RELEASES_DIR, { recursive: true });
  const pyScript = `
import io, os, sys, time, hashlib, zipfile

root, plugin_dir, guide_dir, installed_dir, zip_path, pkg_dir, ep_name = sys.argv[1:8]
now_tuple = time.localtime(time.time())[:6]

def walk_clean(base):
    res = []
    for dp, dns, fns in os.walk(base):
        dns.sort()
        for fn in sorted(fns):
            if fn in ('.DS_Store', 'window-state.json'):
                continue
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, base).replace(os.sep, '/')
            res.append((rel, full))
    return res

def add_file(zf, arcname, data, dt):
    info = zipfile.ZipInfo(arcname, date_time=dt)
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    zf.writestr(info, data)

# 1. Build .eagleplugin in memory with real timestamps
ep_buf = io.BytesIO()
plugin_files = walk_clean(plugin_dir)
with zipfile.ZipFile(ep_buf, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as epz:
    for rel, full in plugin_files:
        dt = time.localtime(os.path.getmtime(full))[:6]
        add_file(epz, rel, open(full, 'rb').read(), dt)
ep_bytes = ep_buf.getvalue()

# 2. Build outer release zip (includes project root LICENSE + README.md + .eagleplugin + guide/)
guide_files = walk_clean(guide_dir)
tmp_zip = zip_path + '.tmp'
with zipfile.ZipFile(tmp_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as outz:
    add_file(outz, f'{pkg_dir}/{ep_name}', ep_bytes, now_tuple)
    for top_doc in ('LICENSE', 'README.md'):
        full = os.path.join(root, top_doc)
        dt = time.localtime(os.path.getmtime(full))[:6]
        add_file(outz, f'{pkg_dir}/{top_doc}', open(full, 'rb').read(), dt)
    for rel, full in guide_files:
        dt = time.localtime(os.path.getmtime(full))[:6]
        add_file(outz, f'{pkg_dir}/{rel}', open(full, 'rb').read(), dt)
os.replace(tmp_zip, zip_path)

# 3. Three-way SHA-256 verification
def hash_map_dir(base, exclude=()):
    m = {}
    for dp, _, fns in os.walk(base):
        for fn in fns:
            rel = os.path.relpath(os.path.join(dp, fn), base).replace(os.sep, '/')
            if fn in exclude:
                continue
            m[rel] = hashlib.sha256(open(os.path.join(dp, fn), 'rb').read()).hexdigest()
    return m

oss_plugin_map = hash_map_dir(plugin_dir)
inst_plugin_map = hash_map_dir(installed_dir, exclude=('window-state.json',))

with zipfile.ZipFile(zip_path) as zf:
    names = zf.namelist()
    bad_entries = [n for n in names if '.DS_Store' in n or '__MACOSX' in n or 'window-state.json' in n]
    if bad_entries:
        raise SystemExit(f'Forbidden entries in zip: {bad_entries}')
    if f'{pkg_dir}/LICENSE' not in names:
        raise SystemExit('Missing root LICENSE in release zip')
    for info in zf.infolist():
        if info.date_time[0] < 2020:
            raise SystemExit(f'Invalid epoch timestamp in zip: {info.filename} {info.date_time}')
    with zipfile.ZipFile(io.BytesIO(zf.read(f'{pkg_dir}/{ep_name}'))) as epz:
        ep_map = {}
        for info in epz.infolist():
            if info.date_time[0] < 2020:
                raise SystemExit(f'Invalid epoch timestamp in .eagleplugin: {info.filename} {info.date_time}')
            ep_map[info.filename] = hashlib.sha256(epz.read(info.filename)).hexdigest()

if oss_plugin_map != inst_plugin_map:
    raise SystemExit(f'OSS plugin != installed: {set(oss_plugin_map.items()) ^ set(inst_plugin_map.items())}')
if oss_plugin_map != ep_map:
    raise SystemExit(f'OSS plugin != .eagleplugin: {set(oss_plugin_map.items()) ^ set(ep_map.items())}')

print(f'VERIFIED 3-WAY PARITY: {len(oss_plugin_map)} plugin files 100% SHA-256 identical across OSS / installed / .eagleplugin')
print(f'VERIFIED ZIP: {zip_path} ({os.path.getsize(zip_path)} bytes, {len(names)} entries, root LICENSE included)')
print(f'WINDOW-STATE PRESERVED: {os.path.exists(os.path.join(installed_dir, "window-state.json"))}')
`;
  execFileSync('python3', ['-c', pyScript, ROOT, PLUGIN_DIR, GUIDE_DIR, INSTALLED_DIR, ZIP_PATH, PACKAGE_DIR_NAME, EAGLEPLUGIN_NAME], {
    stdio: 'inherit'
  });
}

const dsRemoved = removeDsStore(ROOT);
console.log(`Cleaned .DS_Store files in OSS dir: ${dsRemoved}`);
syncCanonicalRules();
console.log('Synced canonical rules & root LICENSE');
syncInstalledPlugin();
console.log(`Synced installed plugin at: ${INSTALLED_DIR}`);
buildReleaseZipAndVerify();
