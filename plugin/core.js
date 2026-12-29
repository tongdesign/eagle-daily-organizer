(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.DailyOrganizerCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DONE_TAG = "AI-已处理";
  const HISTORY_DONE_TAG = "AI-历史整理-已处理";
  const DEFAULT_BATCH_SIZE = 50;
  const DEFAULT_DAILY_LIMIT = 80;
  const IMAGE_EXTENSIONS = new Set([
    "jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff",
    "heic", "heif", "avif", "jxl", "svg"
  ]);

  function localDateKey(date) {
    const value = date || new Date();
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return year + "-" + month + "-" + day;
  }

  function startOfLocalDay(date) {
    const value = new Date(date || Date.now());
    value.setHours(0, 0, 0, 0);
    return value.getTime();
  }

  function normalizeDailyLimit(raw) {
    if (raw === undefined || raw === null || raw === "") return DEFAULT_DAILY_LIMIT;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return DEFAULT_DAILY_LIMIT;
    return Math.min(5000, Math.floor(n));
  }

  function normalizeConfig(config) {
    const value = config || {};
    const scheduleTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.scheduleTime || "")
      ? value.scheduleTime
      : "18:00";
    let maxNewTags = 1;
    if (value.maxNewTags === null || value.maxNewTags === Infinity) {
      maxNewTags = null;
    } else if (value.maxNewTags !== undefined && Number.isFinite(Number(value.maxNewTags))) {
      maxNewTags = Math.max(0, Math.min(50, Math.floor(Number(value.maxNewTags))));
    }
    return {
      enabled: value.enabled === true,
      scheduleTime,
      batchSize: DEFAULT_BATCH_SIZE,
      dailyLimit: normalizeDailyLimit(value.dailyLimit),
      maxGeneratedTags: Math.max(1, Math.min(50, Math.floor(Number(value.maxGeneratedTags) || 8))),
      maxNewTags
    };
  }

  function shouldRunScheduled(config, libraryState, now) {
    const normalized = normalizeConfig(config);
    if (!normalized.enabled) return false;
    const value = now || new Date();
    if (libraryState && Number(libraryState.nextDueAt) > 0) {
      return value.getTime() >= Number(libraryState.nextDueAt);
    }
    const dateKey = localDateKey(value);
    if (libraryState && libraryState.lastScheduledDate === dateKey) return false;
    const currentMinutes = value.getHours() * 60 + value.getMinutes();
    const parts = normalized.scheduleTime.split(":").map(Number);
    return currentMinutes >= parts[0] * 60 + parts[1];
  }

  function nextScheduledAt(config, after) {
    const normalized = normalizeConfig(config);
    const value = new Date(after || Date.now());
    const parts = normalized.scheduleTime.split(":").map(Number);
    const candidate = new Date(value);
    candidate.setHours(parts[0], parts[1], 0, 0);
    if (candidate.getTime() <= value.getTime()) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.getTime();
  }

  function itemImportedAt(item) {
    return Number(item.btime || item.importedAt || 0);
  }

  function isPendingItem(item, cutoffAt, runStartedAt, doneTag) {
    const extension = String(item.ext || "").toLowerCase();
    const importedAt = itemImportedAt(item);
    const tags = Array.isArray(item.tags) ? item.tags : [];
    return Boolean(item.id)
      && !item.isDeleted
      && IMAGE_EXTENSIONS.has(extension)
      && importedAt > Number(cutoffAt || 0)
      && importedAt <= Number(runStartedAt || Date.now())
      && !tags.includes(doneTag || DONE_TAG)
      && !tags.includes(HISTORY_DONE_TAG);
  }

  function filterPendingItems(items, cutoffAt, runStartedAt, doneTag, scopePredicate) {
    return (items || [])
      .filter(function (item) {
        if (!isPendingItem(item, cutoffAt, runStartedAt, doneTag)) return false;
        return typeof scopePredicate === "function" ? Boolean(scopePredicate(item)) : true;
      })
      .sort(function (left, right) {
        return itemImportedAt(left) - itemImportedAt(right);
      });
  }

  function filterUnprocessedItems(items, scopePredicate) {
    return (items || []).filter(function (item) {
      const tags = Array.isArray(item.tags) ? item.tags : [];
      const baseOk = Boolean(item.id) && !item.isDeleted
        && IMAGE_EXTENSIONS.has(String(item.ext || "").toLowerCase())
        && !tags.includes(DONE_TAG) && !tags.includes(HISTORY_DONE_TAG);
      if (!baseOk) return false;
      return typeof scopePredicate === "function" ? Boolean(scopePredicate(item)) : true;
    }).sort(function (left, right) {
      return itemImportedAt(left) - itemImportedAt(right);
    });
  }

  function uniqueStrings(values) {
    const result = [];
    const seen = new Set();
    for (const value of values || []) {
      const normalized = String(value || "").trim();
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      result.push(normalized);
    }
    return result;
  }

  function mergeCandidateIds(retryIds, discoveredItems) {
    return uniqueStrings([
      ...(retryIds || []),
      ...(discoveredItems || []).map(function (item) { return item.id; })
    ]);
  }

  function chunk(values, size) {
    const result = [];
    const limit = Math.max(1, Number(size || DEFAULT_BATCH_SIZE));
    for (let index = 0; index < (values || []).length; index += limit) {
      result.push(values.slice(index, index + limit));
    }
    return result;
  }

  function collectErrorParts(error, parts, depth) {
    if (!error || depth > 3) return;
    if (typeof error === "string") {
      parts.push(error);
      return;
    }
    if (error.message) parts.push(String(error.message));
    if (error.responseBody) parts.push(String(error.responseBody));
    if (error.code) parts.push(String(error.code));
    if (error.statusCode) parts.push("HTTP " + error.statusCode);
    if (error.status) parts.push("HTTP " + error.status);
    if (error.data && typeof error.data === "object") {
      try { parts.push(JSON.stringify(error.data)); } catch (_) {}
    }
    if (error.lastError) collectErrorParts(error.lastError, parts, depth + 1);
    if (error.cause) collectErrorParts(error.cause, parts, depth + 1);
  }

  function extractErrorStatus(error) {
    if (!error || typeof error !== "object") return 0;
    return Number(
      error.statusCode
      || error.status
      || (error.lastError && (error.lastError.statusCode || error.lastError.status))
      || (error.cause && (error.cause.statusCode || error.cause.status))
      || 0
    ) || 0;
  }

  function classifyApiError(error) {
    const parts = [];
    collectErrorParts(error, parts, 0);
    const text = parts.join(" | ");
    const status = extractErrorStatus(error);

    // Content moderation error on a single image should not trip the whole-run circuit breaker.
    if (/DataInspectionFailed|inappropriate content|content_filter|content_policy|敏感内容|内容安全|审核未通过/i.test(text)) {
      return { fatal: false, rateLimit: false, code: "content_filter", label: "单图内容审核拦截" };
    }

    if (
      status === 402
      || /overdue-payment|Arrearage|insufficient[_ -]?quota|insufficient[_ -]?balance|credit balance|account is in good standing|FreeTierOnly|AllocationQuota|余额不足|额度不足|欠费|配额已用完|配额不足|免费额度已用完|请充值/i.test(text)
    ) {
      return { fatal: true, rateLimit: false, code: "billing", label: "账户欠费或额度不足，已自动熔断" };
    }

    if (
      status === 401
      || status === 403
      || /InvalidApiKey|invalid[_ -]?api[_ -]?key|Incorrect API key|AuthenticationError|Unauthorized|Access denied|密钥无效|鉴权失败|无访问权限/i.test(text)
    ) {
      return { fatal: true, rateLimit: false, code: "auth", label: "API 密钥无效或无权限，已自动熔断" };
    }

    if (
      status === 404
      || /model_not_found|ModelNotFound|does not exist|model.*not found|模型不存在|模型不可用/i.test(text)
    ) {
      return { fatal: true, rateLimit: false, code: "model", label: "默认模型或接口不可用，已自动熔断" };
    }

    if (
      status === 400
      && /unsupported[_ -]?parameter|invalid[_ -]?parameter|temperature.*(?:not supported|unsupported|must be)|does not support (?:image|vision|temperature)|image input not supported|not a vision model|不支持图片|不支持视觉/i.test(text)
    ) {
      return { fatal: true, rateLimit: false, code: "model", label: "当前默认模型不支持视觉分析参数，已自动熔断" };
    }

    if (
      status === 429
      || /rate[_ -]?limit|Throttling|Too Many Requests|LimitRequests|请求频率|频率超限|触发限流|请求过于频繁|速率限制|并发超限/i.test(text)
    ) {
      return { fatal: false, rateLimit: true, code: "rate_limit", label: "触发接口限流" };
    }

    return { fatal: false, rateLimit: false, code: "transient", label: "" };
  }

  function extractUsage(result) {
    const usage = (result && result.usage) || {};
    const raw = (usage && usage.raw) || {};
    const details = (usage && usage.inputTokenDetails) || {};
    const pmd = (result && result.providerMetadata) || {};

    const input = Number(
      usage.inputTokens
      ?? usage.promptTokens
      ?? raw.prompt_tokens
      ?? raw.input_tokens
      ?? 0
    ) || 0;
    const output = Number(
      usage.outputTokens
      ?? usage.completionTokens
      ?? raw.completion_tokens
      ?? raw.output_tokens
      ?? 0
    ) || 0;
    const cached = Number(
      usage.cachedInputTokens
      ?? details.cacheReadTokens
      ?? (raw.prompt_tokens_details && raw.prompt_tokens_details.cached_tokens)
      ?? (pmd.openai && pmd.openai.cachedPromptTokens)
      ?? (pmd.tongyi && pmd.tongyi.cachedInputTokens)
      ?? 0
    ) || 0;

    return {
      inputTokens: Math.max(0, input),
      outputTokens: Math.max(0, output),
      cachedInputTokens: Math.max(0, Math.min(input, cached)),
      calls: 1
    };
  }

  function addUsage(acc, delta) {
    const base = acc || { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };
    if (!delta) return base;
    base.inputTokens += Number(delta.inputTokens || 0);
    base.outputTokens += Number(delta.outputTokens || 0);
    base.cachedInputTokens += Number(delta.cachedInputTokens || 0);
    base.calls += Number(delta.calls || 0);
    return base;
  }

  function formatCompactTokens(n) {
    const v = Math.max(0, Number(n || 0));
    if (v >= 1000000) return (v / 1000000).toFixed(2).replace(/\.00$/, "") + "M";
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return String(Math.round(v));
  }

  function formatUsageSummary(usage) {
    if (!usage || (!usage.inputTokens && !usage.outputTokens)) return "";
    const pct = usage.inputTokens > 0
      ? Math.round((usage.cachedInputTokens / usage.inputTokens) * 100)
      : 0;
    return "Token：输入 " + formatCompactTokens(usage.inputTokens)
      + "（缓存 " + pct + "%）· 输出 " + formatCompactTokens(usage.outputTokens)
      + " · " + Number(usage.calls || 0) + " 次";
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function extractBalancedJsonObjects(text) {
    const candidates = [];
    const str = String(text || "");
    let depth = 0;
    let start = -1;
    let inString = false;
    let escaped = false;

    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === "\"") {
          inString = false;
        }
        continue;
      }
      if (ch === "\"") {
        if (depth > 0) inString = true;
        continue;
      }
      if (ch === "{") {
        if (depth === 0) start = i;
        depth += 1;
      } else if (ch === "}") {
        if (depth > 0) {
          depth -= 1;
          if (depth === 0 && start >= 0) {
            candidates.push(str.slice(start, i + 1));
            start = -1;
          }
        }
      }
    }
    return candidates;
  }

  function tryParseJsonObject(candidate) {
    try {
      const parsed = JSON.parse(candidate);
      return isPlainObject(parsed) ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function parseAnalysisResponse(text) {
    const raw = String(text || "").trim();
    if (!raw) throw new Error("AI 未返回 JSON 对象");

    // 1. Prefer fenced code blocks (```json ... ``` or ``` ... ```)
    const fenceMatches = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
    for (let i = fenceMatches.length - 1; i >= 0; i -= 1) {
      const inner = fenceMatches[i][1].trim();
      const direct = tryParseJsonObject(inner);
      if (direct) return direct;
      const balanced = extractBalancedJsonObjects(inner);
      for (let j = balanced.length - 1; j >= 0; j -= 1) {
        const parsed = tryParseJsonObject(balanced[j]);
        if (parsed) return parsed;
      }
    }

    // 2. Try direct parse of full string
    const direct = tryParseJsonObject(raw);
    if (direct) return direct;

    // 3. Scan balanced {...} candidates safely (resilient to leading {note} text)
    const balanced = extractBalancedJsonObjects(raw);
    let fallbackObj = null;
    for (let i = balanced.length - 1; i >= 0; i -= 1) {
      const parsed = tryParseJsonObject(balanced[i]);
      if (!parsed) continue;
      if (typeof parsed.name === "string" && typeof parsed.annotation === "string" && Array.isArray(parsed.tags)) {
        return parsed;
      }
      if (!fallbackObj) fallbackObj = parsed;
    }
    if (fallbackObj) return fallbackObj;

    if (!raw.includes("{") || !raw.includes("}")) {
      throw new Error("AI 未返回 JSON 对象");
    }
    throw new Error("AI 返回的 JSON 无法解析");
  }

  function singleLine(value, fieldName, maxLength) {
    const text = String(value || "").replace(/\s*\n+\s*/g, " ").trim();
    if (!text) throw new Error(fieldName + "为空");
    if (text.length > maxLength) throw new Error(fieldName + "超过长度限制");
    return text;
  }

  function validateAnalysis(raw, item, libraryTagNames, config) {
    if (!raw || typeof raw.name !== "string" || typeof raw.annotation !== "string"
      || !Array.isArray(raw.tags) || raw.tags.some(function (tag) { return typeof tag !== "string"; })) {
      throw new Error("AI 返回字段类型错误，名称和注释应为文字，标签应为文字数组");
    }
    const normalized = normalizeConfig(config);
    const name = singleLine(raw.name, "名称", 160);
    const annotation = String(raw.annotation || "").trim();
    if (!annotation) throw new Error("注释为空");
    if (annotation.length > 5000) throw new Error("注释超过长度限制");
    if (!Array.isArray(raw.tags)) throw new Error("标签必须是数组");

    const currentTags = uniqueStrings(item && item.tags);
    const currentTagSet = new Set(currentTags);
    const knownTagSet = new Set(uniqueStrings(libraryTagNames));
    const proposals = uniqueStrings(raw.tags)
      .filter(function (tag) {
        return tag.length <= 40
          && !/[\r\n]/.test(tag)
          && tag !== DONE_TAG
          && tag !== HISTORY_DONE_TAG
          && !currentTagSet.has(tag);
      });

    const remainingSlots = Math.max(
      0,
      normalized.maxGeneratedTags
        - currentTags.filter(function (tag) { return tag !== DONE_TAG && tag !== HISTORY_DONE_TAG; }).length
    );
    const unlimitedNewTags = normalized.maxNewTags === null;
    const selected = [];
    let newTagCount = 0;
    for (const tag of proposals) {
      if (selected.length >= remainingSlots) break;
      if (!unlimitedNewTags && !knownTagSet.has(tag)) {
        if (newTagCount >= normalized.maxNewTags) continue;
        newTagCount += 1;
      }
      selected.push(tag);
    }

    return {
      name,
      annotation,
      tagsToAdd: selected,
      contentTags: uniqueStrings([...currentTags, ...selected])
    };
  }

  return {
    DONE_TAG,
    HISTORY_DONE_TAG,
    DEFAULT_BATCH_SIZE,
    DEFAULT_DAILY_LIMIT,
    IMAGE_EXTENSIONS,
    addUsage,
    chunk,
    classifyApiError,
    extractUsage,
    filterPendingItems,
    filterUnprocessedItems,
    formatCompactTokens,
    formatUsageSummary,
    isPendingItem,
    localDateKey,
    mergeCandidateIds,
    nextScheduledAt,
    normalizeConfig,
    normalizeDailyLimit,
    parseAnalysisResponse,
    shouldRunScheduled,
    startOfLocalDay,
    uniqueStrings,
    validateAnalysis
  };
});
