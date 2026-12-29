import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PLUGIN = path.join(ROOT, 'plugin');
const require = createRequire(import.meta.url);

const Core = require(path.join(PLUGIN, 'core.js'));
const Folder = require(path.join(PLUGIN, 'folder-context.cjs'));
const Opt = require(path.join(PLUGIN, 'input-optimizer.cjs'));
const Safety = require(path.join(PLUGIN, 'annotation-safety.cjs'));
const ImageInput = require(path.join(PLUGIN, 'image-input.cjs'));
const Rules = require(path.join(PLUGIN, 'rule-config.cjs'));
const vocab = require(path.join(PLUGIN, 'input-vocabulary.json'));
const actionJson = require(path.join(PLUGIN, 'action.json'));
const ruleEditor = require(path.join(ROOT, 'guide/界面资源/rule-editor.js'));

test('core.js: classifyApiError covers Chinese billing/rate-limit, 404, 400 temperature, and AI_RetryError', () => {
  assert.equal(Core.classifyApiError({ message: '余额不足，请充值' }).fatal, true);
  assert.equal(Core.classifyApiError({ message: '余额不足，请充值' }).code, 'billing');
  assert.equal(Core.classifyApiError({ message: '请求频率超限' }).rateLimit, true);
  assert.equal(Core.classifyApiError({ statusCode: 404, message: 'Not Found' }).fatal, true);
  assert.equal(
    Core.classifyApiError({ statusCode: 400, message: 'Unsupported parameter: temperature is not supported' }).fatal,
    true
  );
  assert.equal(
    Core.classifyApiError({
      message: 'Failed after 3 attempts',
      lastError: { statusCode: 429, message: 'Too Many Requests' }
    }).rateLimit,
    true
  );
  assert.equal(Core.classifyApiError({ message: 'DataInspectionFailed' }).fatal, false);
});

test('core.js: parseAnalysisResponse handles fenced JSON and leading {note} braces', () => {
  const fromLeadingBrace = Core.parseAnalysisResponse(
    'Note: {ignored} here is the result: {"name":"字标","annotation":"几何骨架","tags":["字标"]}'
  );
  assert.equal(fromLeadingBrace.name, '字标');

  const fromFence = Core.parseAnalysisResponse(
    '分析如下：\n```json\n{"name":"茶盒","annotation":"表单式排版","tags":["纸盒"]}\n```'
  );
  assert.equal(fromFence.name, '茶盒');
  assert.throws(() => Core.parseAnalysisResponse('no json at all'), /未返回 JSON/);
});

test('core.js: validateAnalysis caps builtin new tags to 1 but allows unlimited new tags in custom mode', () => {
  const builtinRes = Core.validateAnalysis(
    { name: '测试', annotation: '描述', tags: ['词1', '词2', '词3'] },
    { id: '1', tags: [] },
    ['已有'],
    { maxGeneratedTags: 8, maxNewTags: 1 }
  );
  assert.deepEqual(builtinRes.tagsToAdd, ['词1']);

  const customRes = Core.validateAnalysis(
    { name: '东京雨夜', annotation: '低机位广角街拍', tags: ['街拍', '胶片', '徕卡', '长曝光', '夜景', 'AI-已处理'] },
    { id: '2', tags: [] },
    [],
    { maxGeneratedTags: 8, maxNewTags: null }
  );
  assert.deepEqual(customRes.tagsToAdd, ['街拍', '胶片', '徕卡', '长曝光', '夜景']);
});

test('core.js: formatUsageSummary includes Token unit and cache percentage', () => {
  const line = Core.formatUsageSummary({ inputTokens: 12400, outputTokens: 1900, cachedInputTokens: 9548, calls: 10 });
  assert.match(line, /^Token：输入 12\.4k（缓存 77%）· 输出 1\.9k · 10 次$/);
});

test('folder-context.cjs: explicit exclusion overrides inclusion for multi-folder items and excludes work folders by default', () => {
  const tree = Folder.createTree([
    { id: 'p1', name: '项目文件', children: [{ id: 'p1a', name: '客户A' }] },
    { id: 'p2', name: 'Projects', children: [] },
    { id: 'p3', name: '工作项目', children: [] },
    { id: 'w1', name: '包装', children: [] }
  ]);
  const def = Folder.createDefaultScope(tree);
  assert.deepEqual(def.excludedIds.sort(), ['p1', 'p2', 'p3']);

  // Multi-folder item in BOTH excluded 项目文件 (or child) and included 包装 MUST be excluded
  assert.equal(Folder.isItemInScope({ folders: ['p1', 'w1'] }, tree, def), false);
  assert.equal(Folder.isItemInScope({ folders: ['p1a', 'w1'] }, tree, def), false);
  assert.equal(Folder.isItemInScope({ folders: ['w1'] }, tree, def), true);

  // Whitelist mode (clear all + include 包装): item in [unselected_other, 包装] is included unless explicitly excluded
  const cleared = Folder.clearAllFolders();
  const wl = Folder.toggleFolder(tree, cleared, 'w1', true);
  assert.equal(Folder.isItemInScope({ folders: ['p2', 'w1'] }, tree, wl), true);
});

test('input-optimizer.cjs: built-in mode preserves V7 rules from action.json and matches broad CH/EN high-precision folders', () => {
  const cat = Opt.createCatalog([{ name: '字标', count: 5 }]);
  const sys = Opt.buildSystemPrompt(actionJson, cat, false);
  assert.ok(sys.includes('EAGLE_DESIGN_SAFE_V4'));
  assert.ok(sys.includes('表单式排版'));
  assert.equal(vocab.length, 304);
  for (const term of vocab) {
    assert.ok(sys.includes(term), `Missing controlled term in built-in system prompt: ${term}`);
  }

  for (const p of ['设计语言 / 字体', '字体参考', '包装设计', 'Logo / 图形设计', 'Typography', 'Packaging', '品牌案例']) {
    assert.equal(Opt.isHighPrecisionItem({ folderPaths: [p] }), true, `Expected highPrecision for ${p}`);
  }
  assert.equal(Opt.needsReview('tongyi::qwen3.8-flash'), true);
  assert.equal(Opt.needsReview('openai-compatible::qwen3.8-flash'), true);
  assert.deepEqual(Opt.buildProviderOptions('tongyi::qwen3.8-flash'), { tongyi: { enable_thinking: false } });
  assert.equal(Opt.buildProviderOptions('openai-compatible::qwen3.8-flash').openaiCompatible.enable_thinking, false);
  assert.equal(Opt.buildProviderOptions('openai::gpt-4o'), undefined);

  // Cliche ending removal
  const cleaned = Opt.normalizeProposals(
    {
      name: '示例',
      annotation: '该图形由四个等宽圆弧单元环绕方框负形构成，交界处保留清晰等距负空间避免小尺寸糊连，整体平衡紧凑。值得设计师在标志构型时参考！',
      tags: ['包装', '天地盖', '英文', '现代感']
    },
    cat,
    { isCustomRules: false }
  );
  assert.ok(!cleaned.annotation.includes('值得设计师'));
  assert.deepEqual(cleaned.tags, ['天地盖', '拉丁字母']);
});

test('input-optimizer.cjs: custom rules mode is a pure clean engine with zero graphic-design pollution', () => {
  const photoAction = {
    name: 'Photography',
    rules: [
      { action: 'AI_ADD_NAME', value: { customPrompt: '资料保留协议 EAGLE_DESIGN_SAFE_V4：旧头\n\n摄影作品简洁命名' } },
      { action: 'AI_ADD_DESC', value: { customPrompt: '分析构图、机位与光线氛围' } },
      { action: 'AI_ADD_TAGS', value: { customPrompt: '输出摄影标签如 街拍、胶片、现代、英文', maxTagCount: 8 } }
    ]
  };
  const customCat = Opt.createCatalog([{ name: '已有摄影标签', count: 3 }], [], { isCustomRules: true });
  const sys = Opt.buildSystemPrompt(photoAction, customCat, true);
  assert.ok(!sys.includes('品牌、字体、图形与包装设计师'));
  assert.ok(!sys.includes('天地盖'));
  assert.ok(!sys.includes('墨水陷阱'));
  assert.ok(sys.includes('已有摄影标签'));
  // Legacy duplicate protocol header inside user rule was stripped so EAGLE_DESIGN_SAFE_V4 appears once in wrapper
  assert.equal((sys.match(/EAGLE_DESIGN_SAFE_V4/g) || []).length, 1);

  const profile = Opt.getAnalysisProfile({ folderPaths: ['字体'] }, 'tongyi::qwen3.8-flash', { isCustomRules: true });
  assert.equal(profile.review, false);
  assert.equal(Opt.buildReviewSystemPrompt(photoAction, true), '');

  const meta = Opt.sourceMetadata({ name: 'IMG_01', folderPaths: ['包装', 'UI'] }, '', { isCustomRules: true });
  assert.equal(meta.collectionFocus, undefined);

  const norm = Opt.normalizeProposals(
    { name: '东京雨夜', annotation: '低机位广角。适合作为街拍参考。', tags: ['英文', '现代', '质感', '包装', '天地盖', 'AI-已处理'] },
    customCat,
    { isCustomRules: true }
  );
  // Preserves user's own tags & wording without graphic-design rewriting, only strips process tag
  assert.deepEqual(norm.tags, ['英文', '现代', '质感', '包装', '天地盖']);
  assert.ok(norm.annotation.includes('适合作为街拍参考'));
});

test('annotation-safety.cjs: manual edit inside AI text no longer deadlocks, stale lock recovers, and backup restores', () => {
  const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'edo-safety-'));
  try {
    const ctx = { libraryPath: tmpLib, itemId: 'ITEM_01' };
    const first = Safety.mergeAnnotation('原备注', '第一版AI分析文字', ctx);
    assert.equal(first, '原备注\n\n第一版AI分析文字');

    // User manually modifies the middle of AI text, deletes AI-已处理, and re-runs
    const manuallyEdited = first.replace('第一版AI', '用户微调后的');
    const second = Safety.mergeAnnotation(manuallyEdited, '第二版AI分析文字', ctx);
    assert.equal(second, '原备注\n\n用户微调后的分析文字\n\n第二版AI分析文字');

    // Stale lock recovery (> 60s old)
    const lockFile = path.join(tmpLib, '.eagle-ai-safety', 'annotations', 'ITEM_01.json.lock');
    fs.writeFileSync(lockFile, '');
    const oldTime = new Date(Date.now() - 120000);
    fs.utimesSync(lockFile, oldTime, oldTime);
    const third = Safety.mergeAnnotation(second, '第三版AI分析文字', ctx);
    assert.ok(third.endsWith('第三版AI分析文字'));
    assert.equal(fs.existsSync(lockFile), false);

    // Backup & verified readback
    const backupFile = Safety.backupItem(
      tmpLib,
      { id: 'ITEM_01', name: '原名', annotation: '原备注', tags: ['旧标签'] },
      'daily-organizer-v2.5.1'
    );
    const before = Safety.readBackup(backupFile);
    assert.equal(before.name, '原名');
    assert.deepEqual(before.tags, ['旧标签']);
  } finally {
    fs.rmSync(tmpLib, { recursive: true, force: true });
  }
});

test('image-input.cjs: detects white-on-transparent -> dark backdrop #1C1C1E and enforces decode timeout', async () => {
  // White foreground on transparent background
  const makeEnv = (rgbaPixel) => {
    let lastFill = null;
    return {
      timeoutMs: 500,
      getLastFill: () => lastFill,
      createImage: () => ({
        naturalWidth: 10,
        naturalHeight: 10,
        set src(v) {
          if (v) setTimeout(() => this.onload && this.onload(), 5);
        }
      }),
      createCanvas: () => ({
        width: 0,
        height: 0,
        getContext: () => ({
          clearRect() {},
          drawImage() {},
          getImageData: (x, y, w, h) => {
            const arr = new Uint8ClampedArray(w * h * 4);
            for (let i = 0; i < w * h; i += 1) {
              const p = i < (w * h) / 2 ? [0, 0, 0, 0] : rgbaPixel;
              arr.set(p, i * 4);
            }
            return { data: arr };
          },
          set fillStyle(v) { lastFill = v; },
          fillRect() {}
        }),
        toDataURL: () => 'data:image/jpeg;base64,AAAA'
      })
    };
  };

  const whiteEnv = makeEnv([250, 250, 250, 255]);
  const whiteRes = await ImageInput.renderImage('file:///white.png', 1024, 0.88, whiteEnv);
  assert.equal(whiteRes.backdrop, '#1C1C1E');
  assert.equal(whiteEnv.getLastFill(), '#1C1C1E');

  const darkEnv = makeEnv([20, 20, 20, 255]);
  const darkRes = await ImageInput.renderImage('file:///black.png', 1024, 0.88, darkEnv);
  assert.equal(darkRes.backdrop, '#ffffff');
  assert.equal(darkEnv.getLastFill(), '#ffffff');

  // Timeout check on hanging Image
  await assert.rejects(
    () => ImageInput.renderImage('file:///hang.png', 1024, 0.88, {
      timeoutMs: 120,
      createImage: () => ({ set src(_) {} }),
      createCanvas: () => ({ width: 0, height: 0 })
    }),
    /图片解码超时/
  );
});

test('rule-config.cjs & rule-editor.js: strip legacy protocol header on import and provide AI meta prompt', () => {
  const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'edo-rules-'));
  try {
    const legacy = {
      version: 1,
      maxTagCount: 10,
      rules: {
        name: '资料保留协议 EAGLE_DESIGN_SAFE_V4：旧头\n\n新命名规则',
        annotation: '新注释规则',
        tags: '新标签规则'
      }
    };
    fs.writeFileSync(path.join(tmpLib, Rules.FILE_NAME), JSON.stringify(legacy), 'utf8');
    const loaded = Rules.load(actionJson, tmpLib);
    assert.equal(loaded.custom, true);
    assert.equal(loaded.action.rules.find((r) => r.action === 'AI_ADD_NAME').value.customPrompt, '新命名规则');
    assert.equal(loaded.action.rules.find((r) => r.action === 'AI_ADD_TAGS').value.maxTagCount, 10);

    const parsedByEditor = ruleEditor.parse(JSON.stringify(legacy));
    assert.equal(parsedByEditor.rules.name, '新命名规则');
    assert.ok(ruleEditor.AI_META_PROMPT.includes('名称规则'));
    assert.ok(ruleEditor.AI_META_PROMPT.includes('注释规则'));
    assert.ok(ruleEditor.AI_META_PROMPT.includes('标签规则'));
  } finally {
    fs.rmSync(tmpLib, { recursive: true, force: true });
  }
});
