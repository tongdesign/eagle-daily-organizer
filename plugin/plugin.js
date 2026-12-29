(function () {
  "use strict";

  const Core = window.DailyOrganizerCore;
  const STORE_KEY = "eagle-daily-organizer-share-v1";
  const ITEM_API_URL = "http://127.0.0.1:41595/api/v2/item/get";
  const PAGE_SIZE = 1000;
  const SCHEDULER_INTERVAL_MS = 30000;
  const FETCH_TIMEOUT_MS = 15000;
  const AI_CALL_TIMEOUT_MS = 90000;
  const PENDING_SCAN_COOLDOWN_MS = 15000;
  const MAX_LOGS = 100;
  const MAX_RUNS = 40;
  const MAX_ROLLBACK_BACKUPS = 200;
  const RATE_LIMIT_BREAKER_THRESHOLD = 3;
  const SVG_NS = "http://www.w3.org/2000/svg";

  let actionDefinition = null;
  let isCustomRules = false;
  let pluginDirectory = null;
  let Safety = null;
  let Optimization = null;
  let ImageInput = null;
  let FolderContext = null;

  let folderTree = null;
  let folderTreeLibrary = null;
  let expandedFolderIds = new Set();

  let activeView = "run"; // "run" | "settings"
  let running = false;
  let ready = false;
  let initFailed = false;
  let initPromise = null;
  let stopRequested = false;
  let activeRunAbortController = null;
  let pendingScanAbortController = null;
  let schedulerTimer = null;
  let toastTimer = null;
  let pendingScanTimer = null;
  let libraryChangeTimer = null;
  let arrowPersistTimer = null;
  let pendingScanSeq = 0;
  let lastPendingScanAt = 0;
  let pendingScopeDirty = false;
  let pendingCount = 0;
  let hasScannedPending = false;
  let scanError = "";
  let noModelNotice = false;
  let liveRemaining = 0;
  let openRunIds = new Set();

  /* ---------- Hand-crafted 5×7 Pure Floating Solid-Dot Digit Glyphs (ZERO off dots) ---------- */
  const GLYPHS = {
    "0": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "3": ["01110", "10001", "00001", "00110", "00001", "10001", "01110"],
    "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
    "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
    "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
    "7": ["11111", "00001", "00010", "00100", "00100", "00100", "00100"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"]
  };

  /* ---------- True Figma / Apple Continuous Corner Generator (smoothing=0.6) ---------- */
  function buildSquirclePath(width, height, radius, smoothing, inset) {
    const x0 = inset || 0;
    const y0 = inset || 0;
    const w = Math.max(0, width - x0 * 2);
    const h = Math.max(0, height - y0 * 2);
    if (w <= 0 || h <= 0) return "";

    const maxR = Math.min(w, h) / 2;
    const r = Math.max(0, Math.min(radius - x0, maxR));
    if (r <= 0.01) {
      return "M " + x0 + "," + y0 + " H " + (x0 + w) + " V " + (y0 + h) + " H " + x0 + " Z";
    }

    const sRaw = typeof smoothing === "number" ? smoothing : 0.6;
    const p = Math.min((1 + sRaw) * r, maxR);
    const s = Math.max(0, Math.min(sRaw, p / r - 1));

    const degToRad = Math.PI / 180;
    const angleBeta = 90 * (1 - s);
    const angleTheta = (90 - angleBeta) / 2;
    const p3ToP4 = r * Math.tan((angleBeta / 2) * degToRad);
    const circLen = Math.sin((angleBeta / 2) * degToRad) * r * Math.SQRT2;
    const c = p3ToP4 * Math.cos(angleTheta * degToRad);
    const d = c * Math.tan(angleTheta * degToRad);
    const b = (p - circLen - c - d) / 3;
    const a = 2 * b;
    const fmt = function (n) { return n.toFixed(3); };

    return [
      "M " + fmt(x0 + w - p) + "," + fmt(y0),
      "c " + fmt(a) + ",0 " + fmt(a + b) + ",0 " + fmt(a + b + c) + "," + fmt(d),
      "a " + fmt(r) + "," + fmt(r) + " 0 0 1 " + fmt(circLen) + "," + fmt(circLen),
      "c " + fmt(d) + "," + fmt(c) + " " + fmt(d) + "," + fmt(c + b) + " " + fmt(d) + "," + fmt(a + b + c),
      "L " + fmt(x0 + w) + "," + fmt(y0 + h - p),
      "c 0," + fmt(a) + " 0," + fmt(a + b) + " " + fmt(-d) + "," + fmt(a + b + c),
      "a " + fmt(r) + "," + fmt(r) + " 0 0 1 " + fmt(-circLen) + "," + fmt(circLen),
      "c " + fmt(-c) + "," + fmt(d) + " " + fmt(-(c + b)) + "," + fmt(d) + " " + fmt(-(a + b + c)) + "," + fmt(d),
      "L " + fmt(x0 + p) + "," + fmt(y0 + h),
      "c " + fmt(-a) + ",0 " + fmt(-(a + b)) + ",0 " + fmt(-(a + b + c)) + "," + fmt(-d),
      "a " + fmt(r) + "," + fmt(r) + " 0 0 1 " + fmt(-circLen) + "," + fmt(-circLen),
      "c " + fmt(-d) + "," + fmt(-c) + " " + fmt(-d) + "," + fmt(-(c + b)) + " " + fmt(-d) + "," + fmt(-(a + b + c)),
      "L " + fmt(x0) + "," + fmt(y0 + p),
      "c 0," + fmt(-a) + " 0," + fmt(-(a + b)) + " " + fmt(d) + "," + fmt(-(a + b + c)),
      "a " + fmt(r) + "," + fmt(r) + " 0 0 1 " + fmt(circLen) + "," + fmt(-circLen),
      "c " + fmt(c) + "," + fmt(-d) + " " + fmt(c + b) + "," + fmt(-d) + " " + fmt(a + b + c) + "," + fmt(-d),
      "Z"
    ].join(" ");
  }

  function updateSquircle(shell) {
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    const w = Math.round(rect.width * 100) / 100;
    const h = Math.round(rect.height * 100) / 100;
    if (w <= 0 || h <= 0) return;

    const r = Number(shell.getAttribute("data-sq-r") || 22);
    const s = Number(shell.getAttribute("data-sq-s") || 0.6);

    const clipEl = shell.querySelector(":scope > .sq-clip");
    const svgEl = shell.querySelector(":scope > .sq-stroke");
    const pathEl = svgEl ? svgEl.querySelector("path") : null;

    const clipD = buildSquirclePath(w, h, r, s, 0);
    const strokeD = buildSquirclePath(w, h, r, s, 0.5);

    if (clipEl) {
      clipEl.style.borderRadius = "0";
      clipEl.style.clipPath = 'path("' + clipD + '")';
      clipEl.style.webkitClipPath = 'path("' + clipD + '")';
    }
    if (svgEl && pathEl) {
      svgEl.setAttribute("viewBox", "0 0 " + w + " " + h);
      pathEl.setAttribute("d", strokeD);
    }
  }

  function refreshAllSquircles() {
    const shells = document.querySelectorAll(".sq-shell");
    for (let i = 0; i < shells.length; i += 1) {
      updateSquircle(shells[i]);
    }
  }

  let squircleObserver = null;
  function initSquircles() {
    if (!squircleObserver && typeof ResizeObserver === "function") {
      squircleObserver = new ResizeObserver(function (entries) {
        for (let i = 0; i < entries.length; i += 1) {
          updateSquircle(entries[i].target);
        }
        renderWidget();
      });
      const shells = document.querySelectorAll(".sq-shell");
      for (let i = 0; i < shells.length; i += 1) {
        squircleObserver.observe(shells[i]);
      }
      window.addEventListener("resize", function () {
        refreshAllSquircles();
        renderWidget();
      });
    }
    refreshAllSquircles();
  }

  function buildDialRing() {
    const svg = element("dialSvg");
    if (!svg || svg.childElementCount > 0) return;
    const count = 24;
    const cx = 70;
    const cy = 70;
    const radius = 64;
    for (let i = 0; i < count; i += 1) {
      const angle = ((i / count) * Math.PI * 2) - (Math.PI / 2);
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      const isCardinal = i % 6 === 0;
      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", x.toFixed(2));
      dot.setAttribute("cy", y.toFixed(2));
      dot.setAttribute("r", isCardinal ? "2.1" : "1.5");
      dot.setAttribute("class", "dial-dot" + (isCardinal ? " is-cardinal" : ""));
      dot.style.setProperty("--d", ((i * 0.1) - 2.4).toFixed(2) + "s");
      svg.appendChild(dot);
    }
  }

  function renderMatrixNumber(value, labelText) {
    const svg = element("matrixSvg");
    if (!svg) return;
    const str = String(Math.max(0, Math.floor(Number(value) || 0)));
    const digits = str.split("");
    const pitch = 12;
    const rDot = 3.55;
    const digitGap = 1.6;

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let cursorX = 0;
    const points = [];

    digits.forEach(function (ch, idx) {
      const glyph = GLYPHS[ch] || GLYPHS["0"];
      let gMinC = 5;
      let gMaxC = -1;
      for (let gr = 0; gr < glyph.length; gr += 1) {
        for (let gc = 0; gc < 5; gc += 1) {
          if (glyph[gr].charAt(gc) === "1") {
            if (gc < gMinC) gMinC = gc;
            if (gc > gMaxC) gMaxC = gc;
          }
        }
      }
      if (gMaxC < gMinC) { gMinC = 0; gMaxC = 4; }
      const spanCols = gMaxC - gMinC;
      for (let r = 0; r < glyph.length; r += 1) {
        for (let c = gMinC; c <= gMaxC; c += 1) {
          if (glyph[r].charAt(c) === "1") {
            const px = cursorX + (c - gMinC) * pitch;
            const py = r * pitch;
            points.push([px, py]);
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }
      if (idx < digits.length - 1) {
        const gap = ch === "1" ? 1.55 : digitGap;
        cursorX += (spanCols + gap) * pitch;
      }
    });

    const pad = rDot + 1;
    const vw = (maxX - minX) + pad * 2;
    const vh = (maxY - minY) + pad * 2;
    const bayEl = svg.closest ? svg.closest(".readout-bay") : null;
    const bayInnerW = bayEl && bayEl.clientWidth > 0 ? Math.max(96, bayEl.clientWidth - 44) : 188;
    const maxDisplayW = Math.min(188, bayInnerW);
    let displayH = digits.length <= 2 ? 84 : (digits.length === 3 ? 66 : 54);
    let displayW = Math.round(vw * (displayH / vh));
    if (displayW > maxDisplayW) {
      displayH = Math.max(24, Math.round(displayH * (maxDisplayW / displayW)));
      displayW = maxDisplayW;
    }

    svg.setAttribute("viewBox", (minX - pad) + " " + (minY - pad) + " " + vw + " " + vh);
    svg.setAttribute("width", String(displayW));
    svg.setAttribute("height", String(displayH));
    svg.setAttribute("aria-label", (labelText ? labelText + " " : "") + str);

    for (let i = 0; i < points.length; i += 1) {
      const circle = document.createElementNS(SVG_NS, "circle");
      circle.setAttribute("cx", String(points[i][0]));
      circle.setAttribute("cy", String(points[i][1]));
      circle.setAttribute("r", String(rDot));
      circle.setAttribute("class", "mx-on");
      svg.appendChild(circle);
    }
  }

  /* ---------- Store & Compatibility ---------- */
  function element(id) {
    return document.getElementById(id);
  }

  function effectiveConfig(config, customMode) {
    const tagsRule = actionDefinition && actionDefinition.rules
      ? actionDefinition.rules.find((r) => r.action === "AI_ADD_TAGS")
      : null;
    return Core.normalizeConfig({
      ...config,
      maxGeneratedTags: (tagsRule && tagsRule.value && tagsRule.value.maxTagCount) || 8,
      maxNewTags: customMode ? null : 1
    });
  }

  function defaultStore() {
    return {
      version: 1,
      config: Core.normalizeConfig(),
      libraries: {},
      logs: [],
      runs: []
    };
  }

  function loadStore() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
      if (parsed && parsed.version === 1) {
        parsed.config = Core.normalizeConfig(parsed.config);
        parsed.libraries = parsed.libraries || {};
        parsed.logs = Array.isArray(parsed.logs) ? parsed.logs : [];
        parsed.runs = Array.isArray(parsed.runs) ? parsed.runs : [];
        return parsed;
      }
    } catch (_) {}
    return defaultStore();
  }

  function saveStore(store) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (_) {
      try {
        const trimmed = {
          ...store,
          logs: (store.logs || []).slice(0, 20),
          runs: (store.runs || []).slice(0, 15)
        };
        if (trimmed.libraries) {
          for (const key of Object.keys(trimmed.libraries)) {
            if (trimmed.libraries[key] && trimmed.libraries[key].lastRun) {
              delete trimmed.libraries[key].lastRun.backups;
            }
          }
        }
        localStorage.setItem(STORE_KEY, JSON.stringify(trimmed));
      } catch (_) {}
    }
  }

  function currentLibraryKey() {
    const libraryPath = String((typeof eagle !== "undefined" && eagle.library && eagle.library.path) || "").trim();
    if (!libraryPath) {
      throw new Error("Eagle 资源库尚未就绪，请稍后重试");
    }
    return libraryPath;
  }

  function libraryDisplayName(libraryKey) {
    if (!libraryKey) return "";
    const parts = String(libraryKey).replace(/[\\/]+$/, "").split(/[\\/]/);
    const base = parts[parts.length - 1] || "";
    return base.replace(/\.library$/i, "");
  }

  function getLibraryState(store, libraryKey) {
    if (!store.libraries[libraryKey]) {
      store.libraries[libraryKey] = {
        cutoffAt: Date.now(),
        retryIds: [],
        manualRetryIds: [],
        folderScope: null,
        lastScheduledDate: null,
        nextDueAt: null,
        lastRun: null
      };
    }
    return store.libraries[libraryKey];
  }

  function ensureLibraryScope(store, libraryKey, tree) {
    const state = getLibraryState(store, libraryKey);
    if (!FolderContext) return state.folderScope;
    // Do not persist a default scope before the real folder tree has loaded.
    if (!tree && !state.folderScope) return null;
    const before = state.folderScope;
    const normalized = FolderContext.normalizeScope(before, tree);
    if (!before || JSON.stringify(before) !== JSON.stringify(normalized)) {
      state.folderScope = normalized;
      saveStore(store);
    }
    return normalized;
  }

  function redactSecret(raw) {
    return String(raw || "")
      .replace(/\bBearer\s+\S+/gi, "Bearer [已隐藏]")
      .replace(/\bsk-[A-Za-z0-9_-]+/g, "[密钥已隐藏]");
  }

  function shortBreakerReason(cls) {
    const code = cls && cls.code;
    if (code === "billing") return "额度不足";
    if (code === "auth") return "密钥无效";
    if (code === "model") return "模型不可用";
    if (code === "rate_limit") return "触发限流";
    return (cls && cls.label) ? String(cls.label).replace(/，已自动熔断$/, "") : "运行异常";
  }

  function recordAuditLog(level, message, details) {
    const store = loadStore();
    store.logs.unshift({
      at: new Date().toISOString(),
      level,
      message,
      details: details || null
    });
    store.logs = store.logs.slice(0, MAX_LOGS);
    saveStore(store);
  }

  function isIdleEmptyRun(run) {
    return Boolean(
      run
      && (run.text === "无待整理" || run.text === "定时 · 无待整理" || run.text === "无待处理")
      && run.level === "normal"
      && !run.detail
    );
  }

  function recordRun(entry) {
    const store = loadStore();
    const at = entry.at || new Date().toISOString();
    const level = entry.level || "normal"; // "normal" | "error"
    const text = String(entry.text || "").replace(/无待处理/g, "无待整理");
    const detail = entry.detail ? redactSecret(entry.detail) : "";
    const meta = entry.meta || null;

    // Avoid flooding the ledger with repeated empty runs on consecutive idle clicks/schedules.
    const nextRun = { text, level, detail, meta };
    if (isIdleEmptyRun(nextRun)
      && store.runs.length > 0
      && isIdleEmptyRun(store.runs[0])
      && store.runs[0].text === text
      && ((store.runs[0].meta && store.runs[0].meta.libraryKey) || "") === ((meta && meta.libraryKey) || "")) {
      store.runs[0] = { ...store.runs[0], at, meta };
    } else {
      store.runs.unshift({
        id: "r-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
        at,
        level,
        text,
        detail,
        meta
      });
    }
    store.runs = store.runs.slice(0, MAX_RUNS);
    saveStore(store);
    renderLedger(store);
  }

  function collapseConsecutiveEmptyRuns(runs) {
    const out = [];
    for (let i = 0; i < runs.length; i += 1) {
      const cur = runs[i]
        ? { ...runs[i], text: String(runs[i].text || "").replace(/无待处理/g, "无待整理") }
        : null;
      const prev = out[out.length - 1];
      if (cur && prev && isIdleEmptyRun(cur) && isIdleEmptyRun(prev) && cur.text === prev.text) {
        continue;
      }
      if (cur) out.push(cur);
    }
    return out;
  }

  // Filter legacy store.logs into clean plain-language items when store.runs is empty
  function getDisplayRuns(store) {
    if (Array.isArray(store.runs) && store.runs.length > 0) {
      return collapseConsecutiveEmptyRuns(store.runs);
    }
    const out = [];
    const NOISE_RE = /^(本次使用内置|本次使用素材库中的自定义设计规则|设置已保存|手动整理未处理图片：|每日整理新增图片：)/;
    for (let i = 0; i < (store.logs || []).length && out.length < 16; i += 1) {
      const log = store.logs[i];
      if (!log || !log.message) continue;
      const msg = String(log.message).trim();
      if (NOISE_RE.test(msg)) continue;
      if (/^扫描完成，勾选目录内没有待处理图片/.test(msg)) {
        out.push({ id: "legacy-" + i, at: log.at, level: "normal", text: "无待整理", detail: "" });
      } else if (/熔断|欠费|余额不足|额度不足/.test(msg)) {
        const reason = /欠费|余额|额度/.test(msg) ? "额度不足"
          : /密钥|无权限/.test(msg) ? "密钥无效"
          : /模型/.test(msg) ? "模型不可用"
          : /限流/.test(msg) ? "触发限流" : "运行异常";
        out.push({
          id: "legacy-" + i,
          at: log.at,
          level: "error",
          text: "已暂停 · " + reason,
          detail: redactSecret(log.details || msg)
        });
      } else if (/^已停止/.test(msg)) {
        const mDone = /完成\s*(\d+)/.exec(msg);
        out.push({
          id: "legacy-" + i,
          at: log.at,
          level: "normal",
          text: mDone && Number(mDone[1]) > 0 ? ("已停止 · 完成 " + mDone[1]) : "已停止",
          detail: ""
        });
      } else if (/^完成\s*(\d+)/.test(msg)) {
        const mC = /完成\s*(\d+)/.exec(msg);
        const mF = /失败\s*(\d+)/.exec(msg);
        const failedN = mF ? Number(mF[1]) : 0;
        out.push({
          id: "legacy-" + i,
          at: log.at,
          level: failedN > 0 ? "error" : "normal",
          text: failedN > 0 ? ("完成 " + mC[1] + " · 失败 " + failedN) : ("完成 " + mC[1]),
          detail: log.details ? redactSecret(log.details) : ""
        });
      } else if (log.level === "error") {
        out.push({
          id: "legacy-" + i,
          at: log.at,
          level: "error",
          text: msg.split(" · ")[0].slice(0, 26),
          detail: redactSecret(log.details || msg)
        });
      }
    }
    return collapseConsecutiveEmptyRuns(out);
  }

  function formatRunTime(isoStr) {
    const date = new Date(isoStr);
    if (Number.isNaN(date.getTime())) return "--";
    const now = new Date();
    const pad = function (n) { return String(n).padStart(2, "0"); };
    const hm = pad(date.getHours()) + ":" + pad(date.getMinutes());
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.round((startToday - startDate) / 86400000);
    if (dayDiff === 0) return "今天 " + hm;
    if (dayDiff === 1) return "昨天 " + hm;
    return pad(date.getMonth() + 1) + "/" + pad(date.getDate());
  }

  function copyText(text, btn) {
    const done = function () {
      if (!btn) return;
      btn.textContent = "已复制";
      setTimeout(function () { btn.textContent = "复制"; }, 1200);
    };
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(done).catch(function () {});
      return;
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      done();
    } catch (_) {}
  }

  function showSettingsToast(message, isError) {
    const toast = element("saveToast");
    if (!toast) return;
    toast.textContent = message || "已保存";
    toast.classList.toggle("is-error", Boolean(isError));
    toast.classList.add("is-visible");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove("is-visible");
    }, isError ? 2600 : 1400);
  }

  function showSavedToast() {
    showSettingsToast("已保存", false);
  }

  /* ---------- UI Renderers ---------- */
  function renderView() {
    const isRun = activeView === "run";
    document.body.classList.toggle("in-settings", !isRun);
    const vRun = element("viewRun");
    const vSet = element("viewSettings");
    const tRun = element("tabRun");
    const tSet = element("tabSettings");
    if (vRun) vRun.classList.toggle("is-active", isRun);
    if (vSet) vSet.classList.toggle("is-active", !isRun);
    if (tRun) {
      tRun.classList.toggle("is-active", isRun);
      tRun.setAttribute("aria-selected", String(isRun));
      tRun.tabIndex = isRun ? 0 : -1;
    }
    if (tSet) {
      tSet.classList.toggle("is-active", !isRun);
      tSet.setAttribute("aria-selected", String(!isRun));
      tSet.tabIndex = !isRun ? 0 : -1;
    }
    refreshAllSquircles();
    if (isRun && pendingScopeDirty && ready && !running) {
      schedulePendingCountRefresh(40, { force: true });
    }
  }

  function isScopeEmpty(store, libraryKey) {
    if (!FolderContext || !libraryKey) return false;
    const tree = folderTreeLibrary === libraryKey ? folderTree : null;
    if (!tree) return false;
    const state = getLibraryState(store, libraryKey);
    const scope = state.folderScope || FolderContext.createDefaultScope(tree);
    const summary = FolderContext.summarizeScope(tree, scope);
    return summary.includedCount === 0 && !summary.includeUncategorized;
  }

  function renderWidget(storeOpt, stateOpt) {
    const w = element("widget");
    const lbl = element("stateLabel");
    const key = element("runToggle");
    if (!w || !lbl || !key) return;

    const store = storeOpt || loadStore();
    let libraryKey = null;
    let libState = stateOpt || null;
    try {
      libraryKey = currentLibraryKey();
      if (!libState) libState = getLibraryState(store, libraryKey);
    } catch (_) {}

    const lastFailed = Boolean(libState && libState.lastRun && libState.lastRun.status === "failed");
    const scopeEmpty = isScopeEmpty(store, libraryKey);

    let mode = "idle";
    let labelText = "待整理";
    let displayNum = pendingCount;

    if (running) {
      mode = "running";
      labelText = stopRequested ? "停止中" : "整理中";
      displayNum = liveRemaining;
      key.textContent = "停止";
      key.disabled = stopRequested;
      key.setAttribute("aria-label", "停止整理");
    } else if (initFailed) {
      mode = "breaker";
      labelText = "未就绪";
      displayNum = 0;
      key.textContent = "重试";
      key.disabled = false;
      key.setAttribute("aria-label", "重新初始化插件");
    } else if (!ready) {
      mode = "loading";
      labelText = "初始化";
      displayNum = 0;
      key.textContent = "整理";
      key.disabled = true;
      key.setAttribute("aria-label", "插件初始化中");
    } else if (scopeEmpty) {
      mode = "empty-scope";
      labelText = "未选目录";
      displayNum = 0;
      key.textContent = "整理";
      key.disabled = true;
      key.setAttribute("aria-label", "请先在设置中勾选整理目录");
    } else if (noModelNotice) {
      mode = "no-model";
      labelText = "未配模型";
      displayNum = pendingCount;
      key.textContent = "配置";
      key.disabled = false;
      key.setAttribute("aria-label", "打开 Eagle AI 模型设置");
    } else if (scanError) {
      mode = "scan-error";
      labelText = "连接异常";
      displayNum = pendingCount;
      key.textContent = "重试";
      key.disabled = false;
      key.setAttribute("aria-label", "重试连接 Eagle 本地接口");
    } else if (!hasScannedPending) {
      mode = "loading";
      labelText = "扫描中";
      displayNum = 0;
      key.textContent = "整理";
      key.disabled = false;
      key.setAttribute("aria-label", "开始整理");
    } else if (lastFailed && pendingCount > 0) {
      mode = "breaker";
      labelText = "已暂停";
      displayNum = pendingCount;
      key.textContent = "整理";
      key.disabled = false;
      key.setAttribute("aria-label", "继续整理");
    } else if (pendingCount === 0) {
      mode = "done";
      labelText = "无待整理";
      displayNum = 0;
      key.textContent = "整理";
      key.disabled = false;
      key.setAttribute("aria-label", "重新检查并整理");
    } else {
      mode = "idle";
      labelText = "待整理";
      displayNum = pendingCount;
      key.textContent = "整理";
      key.disabled = false;
      key.setAttribute("aria-label", "开始整理");
    }

    w.dataset.state = mode;
    document.body.classList.toggle("is-running", running);
    lbl.textContent = labelText;
    renderMatrixNumber(displayNum, labelText);
  }

  function buildLedgerDetail(item, multiLibrary) {
    if (!item) return "";
    const meta = item.meta || null;
    const usageLine = meta
      ? (meta.usageSummary || (meta.usage ? Core.formatUsageSummary(meta.usage) : ""))
      : "";
    const parts = [];
    const headerTags = [];
    if (meta && meta.trigger === "schedule") headerTags.push("定时触发");
    else if (meta && meta.trigger === "manual") headerTags.push("手动触发");
    else if (meta && meta.trial) headerTags.push("试整理");
    if (meta && meta.libraryName && multiLibrary) headerTags.push("素材库：" + meta.libraryName);
    if (meta && meta.customRules) headerTags.push("自定义规则");
    if (meta && Number(meta.overflow) > 0) headerTags.push("已达单次上限，顺延 " + Number(meta.overflow) + " 张");
    if (headerTags.length) {
      parts.push(headerTags.join(" · "));
    }
    if (usageLine) {
      parts.push(usageLine);
    }
    const rawDetail = String(item.detail || "").trim();
    if (rawDetail && (!usageLine || !rawDetail.includes(usageLine))) {
      parts.push(rawDetail);
    }
    return parts.join("\n");
  }

  function renderLedger(storeOpt) {
    const ul = element("ledgerList");
    if (!ul) return;
    const store = storeOpt || loadStore();
    const runs = getDisplayRuns(store).slice(0, 16);
    const knownLibraries = new Set(Object.keys(store.libraries || {}));
    for (const r of runs) {
      if (r && r.meta && r.meta.libraryKey) knownLibraries.add(r.meta.libraryKey);
    }
    const multiLibrary = knownLibraries.size > 1;
    ul.innerHTML = "";

    for (let i = 0; i < runs.length; i += 1) {
      const item = runs[i];
      const li = document.createElement("li");
      li.className = "ledger-item" + (openRunIds.has(item.id) ? " is-open" : "");
      li.dataset.level = item.level || "normal";

      const detailText = buildLedgerDetail(item, multiLibrary);
      const hasDetail = Boolean(detailText);
      const row = document.createElement(hasDetail ? "button" : "div");
      if (hasDetail) {
        row.type = "button";
        row.setAttribute("aria-expanded", openRunIds.has(item.id) ? "true" : "false");
      }
      row.className = "ledger-row" + (hasDetail ? " is-expandable" : "");

      const time = document.createElement("span");
      time.className = "ledger-time";
      time.textContent = formatRunTime(item.at);

      const msg = document.createElement("span");
      msg.className = "ledger-msg";
      msg.textContent = item.text;

      const caret = document.createElement("span");
      caret.className = "ledger-caret";
      caret.setAttribute("aria-hidden", "true");

      row.append(time, msg, caret);
      li.appendChild(row);

      if (hasDetail) {
        row.addEventListener("click", function () {
          if (openRunIds.has(item.id)) openRunIds.delete(item.id);
          else openRunIds.add(item.id);
          renderLedger();
        });

        const detail = document.createElement("div");
        detail.className = "ledger-detail";
        const dText = document.createElement("span");
        dText.className = "detail-text";
        dText.textContent = detailText;
        const cBtn = document.createElement("button");
        cBtn.type = "button";
        cBtn.className = "copy-btn";
        cBtn.textContent = "复制";
        cBtn.addEventListener("click", function (ev) {
          ev.stopPropagation();
          copyText(detailText, cBtn);
        });
        detail.append(dText, cBtn);
        li.appendChild(detail);
      }

      ul.appendChild(li);
    }
  }

  function syncLimitUnit() {
    const inp = element("dailyLimit");
    const unit = element("limitUnit");
    if (!inp || !unit) return;
    const raw = String(inp.value || "").trim();
    const isZero = raw === "0";
    inp.classList.toggle("is-zero", isZero);
    unit.textContent = isZero ? "不限" : "张";
  }

  function renderSettingsForm(storeOpt) {
    const store = storeOpt || loadStore();
    const enabled = element("enabled");
    const timeEl = element("scheduleTime");
    const limitEl = element("dailyLimit");
    const timeShell = element("timeShell");
    const limitShell = element("limitShell");
    const paramRow = element("paramRow");
    if (enabled) enabled.checked = Boolean(store.config.enabled);
    if (timeEl && document.activeElement !== timeEl) {
      timeEl.value = store.config.scheduleTime;
      if (timeShell) timeShell.classList.remove("is-error");
    }
    if (limitEl && document.activeElement !== limitEl) {
      limitEl.value = String(store.config.dailyLimit);
      if (limitShell) limitShell.classList.remove("is-error");
    }
    if (paramRow) paramRow.classList.toggle("is-dim", !store.config.enabled);
    syncLimitUnit();
  }

  function formatScopeCount(summary) {
    const noneSelected = summary.includedCount === 0 && !summary.includeUncategorized;
    if (noneSelected) return { text: "未选目录", empty: true };
    if (summary.total === 0) return { text: "未分类", empty: false };
    if (summary.includedCount === 0 && summary.includeUncategorized) {
      return { text: "仅未分类", empty: false };
    }
    if (summary.includedCount === summary.total && summary.includeUncategorized) {
      return { text: "全部目录", empty: false };
    }
    return { text: summary.includedCount + " / " + summary.total, empty: false };
  }

  function renderFolderScopeUI() {
    const countEl = element("scopeCount");
    const treeEl = element("folderTree");
    if (!countEl || !treeEl || !FolderContext) return;

    const prevScrollTop = treeEl.scrollTop;
    const activeEl = document.activeElement;
    const prevFocusKey = (activeEl && treeEl.contains(activeEl) && activeEl.dataset)
      ? activeEl.dataset.focusKey
      : "";

    let libraryKey;
    try {
      libraryKey = currentLibraryKey();
    } catch (_) {
      countEl.textContent = "未就绪";
      countEl.classList.remove("is-empty");
      treeEl.innerHTML = "";
      return;
    }

    const store = loadStore();
    const tree = folderTreeLibrary === libraryKey ? folderTree : null;
    const scope = ensureLibraryScope(store, libraryKey, tree);

    if (!tree) {
      countEl.textContent = "未读取";
      countEl.classList.remove("is-empty");
      treeEl.innerHTML = '<div class="tree-empty">点击「刷新」读取当前素材库目录</div>';
      return;
    }

    const summary = FolderContext.summarizeScope(tree, scope);
    const badge = formatScopeCount(summary);
    countEl.textContent = badge.text;
    countEl.classList.toggle("is-empty", badge.empty);

    let hasAnyHierarchy = false;
    for (const rootId of tree.roots) {
      const node = tree.nodes.get(rootId);
      if (node && node.children.length > 0) {
        hasAnyHierarchy = true;
        break;
      }
    }
    treeEl.classList.toggle("is-flat", !hasAnyHierarchy);
    treeEl.innerHTML = "";

    // Pinned uncategorized row — aligns checkbox directly on the x=54px vertical axis
    const uncatRow = document.createElement("div");
    uncatRow.className = "tree-item is-uncat" + (scope.includeUncategorized ? "" : " is-excluded");
    const uncatLabel = document.createElement("label");
    uncatLabel.className = "tree-label";
    const uncatCb = document.createElement("input");
    uncatCb.type = "checkbox";
    uncatCb.className = "tree-check";
    uncatCb.dataset.focusKey = "cb:__uncat__";
    uncatCb.checked = Boolean(scope.includeUncategorized);
    uncatCb.addEventListener("change", function () {
      updateLibraryScope(function (cur) {
        return { ...cur, includeUncategorized: uncatCb.checked };
      });
    });
    const uncatName = document.createElement("span");
    uncatName.className = "tree-name";
    uncatName.textContent = "未分类";
    uncatLabel.append(uncatCb, uncatName);
    if (!scope.includeUncategorized) {
      const tag = document.createElement("span");
      tag.className = "tree-tag";
      tag.textContent = "排除";
      uncatLabel.appendChild(tag);
    }
    uncatRow.appendChild(uncatLabel);
    treeEl.appendChild(uncatRow);

    if (!tree.roots.length) {
      const empty = document.createElement("div");
      empty.className = "tree-empty";
      empty.textContent = "当前素材库暂无文件夹";
      treeEl.appendChild(empty);
      restoreTreeFocus(treeEl, prevFocusKey, prevScrollTop);
      return;
    }

    const sep = document.createElement("div");
    sep.className = "tree-sep";
    treeEl.appendChild(sep);

    function appendNode(id, depth) {
      const node = tree.nodes.get(id);
      if (!node) return;
      const hasChildren = node.children.length > 0;
      const checkState = FolderContext.getFolderCheckState(id, tree, scope);
      const isExpanded = expandedFolderIds.has(id);

      const row = document.createElement("div");
      row.className = "tree-item" + (checkState === "unchecked" ? " is-excluded" : "");
      if (depth > 0) {
        row.style.paddingLeft = (depth * 22) + "px";
      }

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "tree-toggle" + (hasChildren ? (isExpanded ? " is-open" : "") : " is-leaf");
      toggleBtn.dataset.focusKey = "tg:" + id;
      toggleBtn.setAttribute("aria-label", isExpanded ? "收起子目录" : "展开子目录");
      const caret = document.createElement("span");
      caret.className = "tree-toggle-caret";
      toggleBtn.appendChild(caret);
      if (hasChildren) {
        toggleBtn.addEventListener("click", function () {
          if (expandedFolderIds.has(id)) expandedFolderIds.delete(id);
          else expandedFolderIds.add(id);
          renderFolderScopeUI();
        });
      }

      const label = document.createElement("label");
      label.className = "tree-label";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "tree-check";
      cb.dataset.focusKey = "cb:" + id;
      cb.checked = checkState === "checked";
      cb.indeterminate = checkState === "indeterminate";
      cb.addEventListener("change", function () {
        const targetChecked = checkState === "indeterminate" ? true : cb.checked;
        updateLibraryScope(function (cur) {
          return FolderContext.toggleFolder(tree, cur, id, targetChecked);
        });
      });

      const nameEl = document.createElement("span");
      nameEl.className = "tree-name";
      nameEl.textContent = node.name || "(未命名)";
      nameEl.title = node.path || node.name;
      label.append(cb, nameEl);

      if (checkState === "unchecked") {
        const tag = document.createElement("span");
        tag.className = "tree-tag";
        tag.textContent = "排除";
        label.appendChild(tag);
      }

      row.append(toggleBtn, label);
      treeEl.appendChild(row);

      if (hasChildren && isExpanded) {
        for (const childId of node.children) {
          appendNode(childId, depth + 1);
        }
      }
    }

    for (const rootId of tree.roots) {
      appendNode(rootId, 0);
    }
    restoreTreeFocus(treeEl, prevFocusKey, prevScrollTop);
  }

  function restoreTreeFocus(treeEl, focusKey, scrollTop) {
    treeEl.scrollTop = scrollTop;
    if (!focusKey) return;
    const nodes = treeEl.querySelectorAll("[data-focus-key]");
    for (let i = 0; i < nodes.length; i += 1) {
      if (nodes[i].dataset.focusKey === focusKey) {
        try { nodes[i].focus({ preventScroll: true }); } catch (_) { nodes[i].focus(); }
        break;
      }
    }
    treeEl.scrollTop = scrollTop;
  }

  function updateLibraryScope(mutator) {
    try {
      const libraryKey = currentLibraryKey();
      const store = loadStore();
      const tree = folderTreeLibrary === libraryKey ? folderTree : null;
      const current = ensureLibraryScope(store, libraryKey, tree);
      const next = FolderContext.normalizeScope(mutator(current, tree), tree);
      const state = getLibraryState(store, libraryKey);
      state.folderScope = next;
      saveStore(store);
      pendingScopeDirty = true;
      renderFolderScopeUI();
      renderWidget(store, state);
      showSavedToast();
      // Defer full-library rescan while user is toggling multiple folders in Settings;
      // switching back to the Run tab triggers one consolidated scan immediately.
      if (activeView === "run") {
        schedulePendingCountRefresh(220, { force: true });
      }
    } catch (_) {}
  }

  function render() {
    const store = loadStore();
    let libState = null;
    try {
      libState = getLibraryState(store, currentLibraryKey());
    } catch (_) {}
    renderSettingsForm(store);
    renderLedger(store);
    renderFolderScopeUI();
    renderWidget(store, libState);
  }

  /* ---------- Folder & Pending Count Loading ---------- */
  function defaultExpandedRoots(tree, scope) {
    const out = new Set();
    if (!tree || !FolderContext) return out;
    for (const rootId of tree.roots) {
      const state = FolderContext.getFolderCheckState(rootId, tree, scope);
      if (state === "indeterminate") {
        out.add(rootId);
      }
    }
    return out;
  }

  async function refreshFolderTree(logWarning = false) {
    if (!FolderContext) return null;
    const folderLibrary = currentLibraryKey();
    try {
      const folders = await eagle.folder.get({ getAllHierarchy: true });
      assertLibrary(folderLibrary);
      if (!Array.isArray(folders)) throw new Error("文件夹接口返回格式异常");
      const tree = FolderContext.createTree(folders);
      const switched = folderTreeLibrary !== folderLibrary;
      folderTree = tree;
      folderTreeLibrary = folderLibrary;
      const store = loadStore();
      const scope = ensureLibraryScope(store, folderLibrary, tree);
      if (switched) {
        expandedFolderIds = defaultExpandedRoots(tree, scope);
      }
      renderFolderScopeUI();
      return tree;
    } catch (error) {
      assertLibrary(folderLibrary);
      if (logWarning) recordAuditLog("warning", "未能读取文件夹，本次按画面分析：" + error.message);
      return null;
    }
  }

  function abortPendingScan() {
    pendingScanSeq += 1;
    if (pendingScanAbortController) {
      try { pendingScanAbortController.abort(); } catch (_) {}
      pendingScanAbortController = null;
    }
  }

  function schedulePendingCountRefresh(delayMs, options) {
    if (pendingScanTimer) clearTimeout(pendingScanTimer);
    pendingScanTimer = setTimeout(function () {
      pendingScanTimer = null;
      refreshPendingCount(options);
    }, Math.max(0, Number(delayMs || 0)));
  }

  async function refreshPendingCount(options) {
    const opts = options || {};
    if (running || !FolderContext) return pendingCount;
    const now = Date.now();
    if (!opts.force && !pendingScopeDirty && !scanError && hasScannedPending && (now - lastPendingScanAt) < PENDING_SCAN_COOLDOWN_MS) {
      return pendingCount;
    }
    let libraryKey;
    try {
      libraryKey = currentLibraryKey();
    } catch (_) {
      return pendingCount;
    }
    abortPendingScan();
    const seq = pendingScanSeq;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    pendingScanAbortController = controller;
    try {
      const store = loadStore();
      const state = getLibraryState(store, libraryKey);
      const tree = folderTreeLibrary === libraryKey ? folderTree : null;
      const scope = ensureLibraryScope(store, libraryKey, tree);
      const scopePredicate = function (item) {
        return FolderContext.isItemInScope(item, tree, scope);
      };

      const discovered = [];
      let offset = 0;
      let total = null;
      do {
        if (running || seq !== pendingScanSeq) return pendingCount;
        const page = await fetchItemPage(offset, controller ? controller.signal : undefined);
        if (running || seq !== pendingScanSeq) return pendingCount;
        assertLibrary(libraryKey);
        total = Number(page.total || 0);
        discovered.push(...Core.filterUnprocessedItems(page.data, scopePredicate));
        offset += page.data.length;
        if (page.data.length === 0) break;
      } while (offset < total);

      // Merge valid scoped retries without double counting, and prune dead/excluded retry IDs once tree is loaded.
      const rawRetryIds = Core.uniqueStrings([...(state.retryIds || []), ...(state.manualRetryIds || [])]);
      const validRetryIds = [];
      if (rawRetryIds.length > 0 && eagle.item && typeof eagle.item.getByIds === "function") {
        for (const chunkIds of Core.chunk(rawRetryIds, 50)) {
          const retryItems = await eagle.item.getByIds(chunkIds);
          if (running || seq !== pendingScanSeq) return pendingCount;
          const retryMap = new Map((retryItems || []).map((it) => [it.id, it]));
          for (const id of chunkIds) {
            const it = retryMap.get(id);
            if (canAnalyze(it) && scopePredicate(it)) validRetryIds.push(id);
          }
        }
        if (tree && !running && seq === pendingScanSeq) {
          const validSet = new Set(validRetryIds);
          const freshStore = loadStore();
          const freshState = getLibraryState(freshStore, libraryKey);
          const nextAuto = (freshState.retryIds || []).filter((id) => validSet.has(id));
          const nextManual = (freshState.manualRetryIds || []).filter((id) => validSet.has(id));
          if (nextAuto.length !== (freshState.retryIds || []).length
            || nextManual.length !== (freshState.manualRetryIds || []).length) {
            freshState.retryIds = nextAuto;
            freshState.manualRetryIds = nextManual;
            saveStore(freshStore);
          }
        }
      }

      const candidateIds = Core.mergeCandidateIds(validRetryIds, discovered);
      pendingCount = candidateIds.length;
      hasScannedPending = true;
      scanError = "";
      pendingScopeDirty = false;
      lastPendingScanAt = Date.now();
      renderWidget();
      return pendingCount;
    } catch (error) {
      if (seq !== pendingScanSeq || (error && error.name === "AbortError")) {
        return pendingCount;
      }
      const msg = redactSecret((error && error.message) || "无法连接 Eagle 本地接口 41595");
      scanError = msg;
      hasScannedPending = true;
      recordAuditLog("error", "扫描待整理素材失败", msg);
      renderWidget();
      return pendingCount;
    } finally {
      if (pendingScanAbortController === controller) {
        pendingScanAbortController = null;
      }
    }
  }

  /* ---------- Core Engine (v2.5.1) ---------- */
  async function loadActionDefinition(pluginPath, useLibraryRules = true) {
    pluginDirectory = pluginPath || pluginDirectory;
    if (!pluginDirectory) throw new Error("插件目录未就绪");
    const fs = require("fs");
    const path = require("path");
    Safety = require(path.join(pluginDirectory, "annotation-safety.cjs"));
    Optimization = require(path.join(pluginDirectory, "input-optimizer.cjs"));
    ImageInput = require(path.join(pluginDirectory, "image-input.cjs"));
    FolderContext = require(path.join(pluginDirectory, "folder-context.cjs"));

    const action = JSON.parse(fs.readFileSync(path.join(pluginDirectory, "action.json"), "utf8"));
    const required = ["AI_ADD_NAME", "AI_ADD_DESC", "AI_ADD_TAGS"];
    if (!action || !Array.isArray(action.rules) || action.rules.length !== 3
      || required.some((name) => !action.rules.some((r) => r.action === name && typeof r.value?.customPrompt === "string"))) {
      throw new Error("内置设计分析规则损坏，请重新安装插件包");
    }
    const Rules = require(path.join(pluginDirectory, "rule-config.cjs"));
    const loaded = useLibraryRules ? Rules.load(action, currentLibraryKey()) : { action, custom: false };
    actionDefinition = loaded.action;
    isCustomRules = Boolean(loaded.custom);

    if (useLibraryRules) {
      await refreshFolderTree(true);
      recordAuditLog("info", isCustomRules ? "使用自定义规则" : "使用内置规则");
    }
  }

  async function fetchItemPage(offset, parentSignal) {
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    let timer = null;
    const onParentAbort = function () {
      if (controller) controller.abort();
    };
    if (parentSignal) {
      if (parentSignal.aborted) {
        const err = new Error("扫描已取消");
        err.name = "AbortError";
        throw err;
      }
      parentSignal.addEventListener("abort", onParentAbort, { once: true });
    }
    if (controller) {
      timer = setTimeout(function () { controller.abort(); }, FETCH_TIMEOUT_MS);
    }
    try {
      const response = await fetch(ITEM_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller ? controller.signal : undefined,
        body: JSON.stringify({
          fields: ["id", "ext", "tags", "folders", "btime", "importedAt", "isDeleted"],
          offset,
          limit: PAGE_SIZE
        })
      });
      if (!response.ok) throw new Error("Eagle 本机接口返回 HTTP " + response.status);
      const result = await response.json();
      const page = result && result.data;
      if (result.status !== "success" || !page || !Array.isArray(page.data)) {
        throw new Error("Eagle 本机接口返回格式异常");
      }
      return page;
    } catch (error) {
      if (parentSignal && parentSignal.aborted) {
        const err = new Error("扫描已取消");
        err.name = "AbortError";
        throw err;
      }
      if (error && error.name === "AbortError") {
        throw new Error("连接 Eagle 本机接口（41595）超时");
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      if (parentSignal) parentSignal.removeEventListener("abort", onParentAbort);
    }
  }

  async function discoverPendingItems(libraryKey, scopePredicate, parentSignal) {
    const pending = [];
    let offset = 0;
    let total = null;
    do {
      assertLibrary(libraryKey);
      if (stopRequested || (parentSignal && parentSignal.aborted)) throw new Error("用户请求停止");
      const page = await fetchItemPage(offset, parentSignal);
      assertLibrary(libraryKey);
      total = Number(page.total || 0);
      pending.push(...Core.filterUnprocessedItems(page.data, scopePredicate));
      offset += page.data.length;
      if (page.data.length === 0) break;
    } while (offset < total);
    return pending;
  }

  function assertLibrary(expected) {
    if (currentLibraryKey() !== expected) throw new Error("素材库已切换，停止本次写入");
  }

  function canAnalyze(item) {
    const tags = item && item.tags || [];
    return item && !item.isDeleted && Core.IMAGE_EXTENSIONS.has(String(item.ext || "").toLowerCase())
      && !tags.includes(Core.DONE_TAG) && !tags.includes(Core.HISTORY_DONE_TAG);
  }

  async function sleepAbortable(ms, signal) {
    if (signal && signal.aborted) throw new Error("用户请求停止");
    return new Promise(function (resolve, reject) {
      const onAbort = function () {
        clearTimeout(timer);
        reject(new Error("用户请求停止"));
      };
      const timer = setTimeout(function () {
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function generateTextWithTimeout(ai, params, timeoutMs, parentSignal) {
    if (stopRequested || (parentSignal && parentSignal.aborted)) {
      throw new Error("用户请求停止");
    }
    const callController = typeof AbortController === "function" ? new AbortController() : null;
    let timer = null;
    let timedOut = false;
    let onParentAbort = null;

    const raceGuard = new Promise(function (_, reject) {
      onParentAbort = function () {
        if (callController) callController.abort();
        reject(new Error("用户请求停止"));
      };
      if (parentSignal) {
        parentSignal.addEventListener("abort", onParentAbort, { once: true });
      }
      timer = setTimeout(function () {
        timedOut = true;
        if (callController) callController.abort();
        reject(new Error("模型请求超时（超过 " + Math.round(timeoutMs / 1000) + " 秒）"));
      }, timeoutMs);
    });

    const callParams = {
      ...params,
      maxOutputTokens: params.maxOutputTokens || 2400,
      maxRetries: 0,
      timeout: timeoutMs,
      abortSignal: callController ? callController.signal : undefined
    };

    try {
      const result = await Promise.race([
        ai.generateText(callParams),
        raceGuard
      ]);
      return result;
    } catch (error) {
      if (stopRequested || (parentSignal && parentSignal.aborted)) {
        throw new Error("用户请求停止");
      }
      if (timedOut) {
        throw new Error("模型请求超时（超过 " + Math.round(timeoutMs / 1000) + " 秒）");
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
      if (parentSignal && onParentAbort) {
        parentSignal.removeEventListener("abort", onParentAbort);
      }
    }
  }

  async function generateAnalysis(item, catalog, config, libraryKey, prompts, scope, signal) {
    if (!actionDefinition) throw new Error("设计分析规则尚未载入");
    if (folderTreeLibrary === libraryKey && folderTree) {
      item = FolderContext.forItem(item, folderTree, scope);
    }
    const ai = eagle.extraModule.ai;
    const modelId = await ai.getDefaultModel("image");
    if (!modelId) {
      const err = new Error("请先在 Eagle 偏好设置 → AI 模型中选择默认视觉模型");
      err.__code = "no_model";
      throw err;
    }
    assertLibrary(libraryKey);

    const optFlags = { isCustomRules };
    const profile = Optimization.getAnalysisProfile(item, modelId, optFlags);
    const prepared = await ImageInput.prepareImage(item, libraryKey, profile.imageMaxEdge, profile.imageQuality);
    if (stopRequested || (signal && signal.aborted)) throw new Error("用户请求停止");
    const imageBase64 = prepared.image;
    const srcAnnotation = Safety.sourceAnnotation(item.annotation, { libraryPath: currentLibraryKey(), itemId: item.id });
    const systemPrompt = (prompts && prompts.systemPrompt) || Optimization.buildSystemPrompt(actionDefinition, catalog, isCustomRules);
    const reviewSystemPrompt = (prompts && prompts.reviewSystemPrompt) || Optimization.buildReviewSystemPrompt(actionDefinition, isCustomRules);
    const userText = Optimization.buildUserText(item, srcAnnotation, optFlags);
    const providerOptions = Optimization.buildProviderOptions(modelId);

    const itemUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };
    let lastError;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      if (stopRequested || (signal && signal.aborted)) throw new Error("用户请求停止");
      try {
        const firstPayload = {
          model: ai.getModel(modelId),
          temperature: 0.2,
          maxOutputTokens: 2400,
          messages: [
            { role: "system", content: systemPrompt },
            {
              role: "user",
              content: [
                { type: "text", text: userText },
                { type: "image", image: imageBase64 }
              ]
            }
          ]
        };
        if (providerOptions) firstPayload.providerOptions = providerOptions;

        const result = await generateTextWithTimeout(ai, firstPayload, AI_CALL_TIMEOUT_MS, signal);
        Core.addUsage(itemUsage, Core.extractUsage(result));

        let parsed = Core.parseAnalysisResponse(result.text);
        Core.validateAnalysis(
          Optimization.normalizeProposals(parsed, catalog, optFlags),
          item,
          catalog.allowedKnownTagNames || catalog.knownTagNames,
          config
        );

        if (profile.review && reviewSystemPrompt) {
          const reviewImage = await ImageInput.renderImage(
            "data:image/jpeg;base64," + imageBase64,
            profile.reviewMaxEdge,
            profile.imageQuality
          );
          if (stopRequested || (signal && signal.aborted)) throw new Error("用户请求停止");
          const reviewPayload = {
            model: ai.getModel(modelId),
            temperature: 0.1,
            maxOutputTokens: 2400,
            messages: [
              { role: "system", content: reviewSystemPrompt },
              {
                role: "user",
                content: [
                  { type: "text", text: Optimization.buildReviewText(item, srcAnnotation, parsed, optFlags) },
                  { type: "image", image: reviewImage.image }
                ]
              }
            ]
          };
          if (providerOptions) reviewPayload.providerOptions = providerOptions;

          const reviewed = await generateTextWithTimeout(ai, reviewPayload, AI_CALL_TIMEOUT_MS, signal);
          Core.addUsage(itemUsage, Core.extractUsage(reviewed));
          parsed = Core.parseAnalysisResponse(reviewed.text);
        }

        const analysis = Core.validateAnalysis(
          Optimization.normalizeProposals(parsed, catalog, optFlags),
          item,
          catalog.allowedKnownTagNames || catalog.knownTagNames,
          config
        );
        return { analysis, usage: itemUsage, profile };
      } catch (error) {
        if (stopRequested || (signal && signal.aborted) || (error && error.message === "用户请求停止")) {
          throw new Error("用户请求停止");
        }
        lastError = error;
        const cls = Core.classifyApiError(error);
        error.__circuit = cls;
        error.__usage = itemUsage;
        if (cls.fatal) {
          throw error;
        }
        if (attempt < 2) {
          await sleepAbortable(cls.rateLimit ? 2500 : 1200, signal);
        }
      }
    }
    throw lastError;
  }

  function sameStringSet(left, right) {
    const a = Core.uniqueStrings(left).sort();
    const b = Core.uniqueStrings(right).sort();
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function normalizeNewlines(value) {
    return String(value || "").replace(/\r\n/g, "\n");
  }

  async function saveEagleItem(target) {
    try {
      await target.save();
    } catch (error) {
      if (error instanceof Error) throw error;
      throw new Error(error === false ? "Eagle 保存素材失败" : String(error || "Eagle 保存素材失败"));
    }
  }

  async function saveAndVerifyItem(item, analysis, libraryKey) {
    assertLibrary(libraryKey);
    const current = await eagle.item.getById(item.id);
    assertLibrary(libraryKey);
    if (!canAnalyze(current) || current.name !== item.name
      || normalizeNewlines(current.annotation) !== normalizeNewlines(item.annotation)
      || !sameStringSet(current.tags, item.tags)) {
      throw new Error("分析期间素材已被修改或删除，本次跳过写入");
    }
    item = current;
    const backupFile = Safety.backupItem(libraryKey, item, "daily-organizer-v2.5.1");
    item.name = analysis.name;
    analysis = {
      ...analysis,
      annotation: Safety.mergeAnnotation(item.annotation, analysis.annotation, { libraryPath: currentLibraryKey(), itemId: item.id })
    };
    item.annotation = analysis.annotation;
    item.tags = analysis.contentTags;
    await saveEagleItem(item);

    assertLibrary(libraryKey);
    const contentCheck = await eagle.item.getById(item.id);
    assertLibrary(libraryKey);
    if (!contentCheck
      || contentCheck.name !== analysis.name
      || normalizeNewlines(contentCheck.annotation) !== normalizeNewlines(analysis.annotation)
      || !sameStringSet(contentCheck.tags, analysis.contentTags)) {
      throw new Error("内容保存后验证失败，未写入完成标签");
    }

    contentCheck.tags = Core.uniqueStrings([
      ...(contentCheck.tags || []),
      Core.DONE_TAG
    ]);
    await saveEagleItem(contentCheck);
    assertLibrary(libraryKey);
    const finalCheck = await eagle.item.getById(item.id);
    if (!finalCheck || !(finalCheck.tags || []).includes(Core.DONE_TAG)) {
      throw new Error("完成标签写入后验证失败");
    }
    return { backupFile };
  }

  function advanceScheduleIfDue(state, config, trigger, runStartedAt) {
    const dueAt = Number(state.nextDueAt || 0);
    if (trigger === "schedule" || (dueAt > 0 && runStartedAt >= dueAt)) {
      state.lastScheduledDate = Core.localDateKey(new Date(runStartedAt));
      state.nextDueAt = Core.nextScheduledAt(config, new Date(runStartedAt));
    }
  }

  function triggerPrefix(trigger) {
    return trigger === "schedule" ? "定时 · " : "";
  }

  async function runOrganizer(options) {
    if (!ready || running) return;
    running = true;
    stopRequested = false;
    scanError = "";
    noModelNotice = false;
    abortPendingScan();
    activeRunAbortController = typeof AbortController === "function" ? new AbortController() : null;
    const signal = activeRunAbortController ? activeRunAbortController.signal : undefined;
    const trigger = options && options.trigger === "schedule" ? "schedule" : "manual";
    const isScheduled = trigger === "schedule";
    const prefix = triggerPrefix(trigger);
    const runStartedAt = Date.now();
    let libraryKey;
    let libName = "";
    let totalScopedCount = pendingCount;
    let activeIds = [];
    let overflowIds = [];
    let completedIds = [];
    let completedBackups = [];
    let failedIds = [];
    let failedDetails = [];
    let skippedIds = [];
    let circuitBreak = null;
    let consecutiveRateLimits = 0;
    let highTierCount = 0;
    let standardTierCount = 0;
    const runUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };

    liveRemaining = pendingCount;
    renderWidget();

    try {
      libraryKey = currentLibraryKey();
      libName = libraryDisplayName(libraryKey);
      await loadActionDefinition(pluginDirectory);
      await requireVisionModel({ openSettingsOnMissing: !isScheduled });
      const store = loadStore();
      const config = effectiveConfig(store.config, isCustomRules);
      const state = getLibraryState(store, libraryKey);
      const tree = folderTreeLibrary === libraryKey ? folderTree : null;
      const scope = ensureLibraryScope(store, libraryKey, tree);
      const scopePredicate = function (item) {
        return FolderContext.isItemInScope(item, tree, scope);
      };

      // Both manual and scheduled runs scan the full selected scope (including backlog) so main readout & schedule stay 100% aligned.
      const discovered = await discoverPendingItems(libraryKey, scopePredicate, signal);
      const validRetryIds = [];
      const rawRetryIds = Core.uniqueStrings([...(state.manualRetryIds || []), ...(state.retryIds || [])]);
      if (rawRetryIds.length > 0) {
        for (const chunkIds of Core.chunk(rawRetryIds, config.batchSize)) {
          const retryItems = await eagle.item.getByIds(chunkIds);
          const retryMap = new Map((retryItems || []).map((it) => [it.id, it]));
          for (const id of chunkIds) {
            const it = retryMap.get(id);
            if (canAnalyze(it) && scopePredicate(it)) {
              validRetryIds.push(id);
            } else {
              skippedIds.push(id);
            }
          }
        }
      }
      const candidateIds = Core.mergeCandidateIds(validRetryIds, discovered);
      totalScopedCount = candidateIds.length;

      if (candidateIds.length === 0) {
        const latestStore = loadStore();
        const latestState = getLibraryState(latestStore, libraryKey);
        latestState.cutoffAt = runStartedAt;
        if (isScheduled) {
          advanceScheduleIfDue(latestState, latestStore.config, trigger, runStartedAt);
        }
        latestState.retryIds = [];
        latestState.manualRetryIds = [];
        latestState.lastRun = {
          finishedAt: Date.now(),
          status: "empty",
          summary: prefix + "无待整理"
        };
        saveStore(latestStore);
        pendingCount = 0;
        hasScannedPending = true;
        pendingScopeDirty = false;
        lastPendingScanAt = Date.now();
        liveRemaining = 0;
        recordRun({
          level: "normal",
          text: prefix + "无待整理",
          detail: "",
          meta: {
            completed: 0,
            failed: 0,
            skipped: skippedIds.length,
            overflow: 0,
            trigger,
            libraryKey,
            libraryName: libName,
            customRules: isCustomRules
          }
        });
        return;
      }

      // Apply single-run limit on scheduled runs so bulk imports are processed steadily without burning quota overnight.
      if (isScheduled && config.dailyLimit > 0 && candidateIds.length > config.dailyLimit) {
        activeIds = candidateIds.slice(0, config.dailyLimit);
        overflowIds = candidateIds.slice(config.dailyLimit);
      } else {
        activeIds = candidateIds;
        overflowIds = [];
      }

      liveRemaining = activeIds.length;
      pendingCount = candidateIds.length;
      renderWidget();

      const allTags = await eagle.tag.get();
      const tagVocabulary = Optimization.createCatalog(allTags, isCustomRules ? [] : undefined, { isCustomRules });
      // Byte-identical static system prompts built once per run for implicit prompt caching
      const prompts = {
        systemPrompt: Optimization.buildSystemPrompt(actionDefinition, tagVocabulary, isCustomRules),
        reviewSystemPrompt: Optimization.buildReviewSystemPrompt(actionDefinition, isCustomRules)
      };

      const batches = Core.chunk(activeIds, config.batchSize);

      for (let batchIndex = 0; batchIndex < batches.length; batchIndex += 1) {
        const batchIds = batches[batchIndex];
        if (stopRequested || circuitBreak) break;
        const items = await eagle.item.getByIds(batchIds);
        const itemMap = new Map((items || []).map(function (item) {
          return [item.id, item];
        }));

        for (const itemId of batchIds) {
          if (stopRequested || circuitBreak) break;
          const item = itemMap.get(itemId);
          if (!canAnalyze(item) || !scopePredicate(item)) {
            skippedIds.push(itemId);
            liveRemaining = Math.max(0, activeIds.length - completedIds.length - skippedIds.length);
            renderWidget();
            continue;
          }
          try {
            assertLibrary(libraryKey);
            const result = await generateAnalysis(item, tagVocabulary, config, libraryKey, prompts, scope, signal);
            Core.addUsage(runUsage, result.usage);
            const saved = await saveAndVerifyItem(item, result.analysis, libraryKey);
            completedIds.push(itemId);
            if (saved && saved.backupFile && completedBackups.length < MAX_ROLLBACK_BACKUPS) {
              completedBackups.push({ itemId, backupFile: saved.backupFile });
            }
            consecutiveRateLimits = 0;
            if (result.profile && result.profile.tier === "high") highTierCount += 1;
            else standardTierCount += 1;
          } catch (error) {
            if (error && error.__usage) Core.addUsage(runUsage, error.__usage);
            if (stopRequested && error && error.message === "用户请求停止") {
              break;
            }
            failedIds.push(itemId);
            if (failedDetails.length < 5) {
              failedDetails.push((item.name || item.id) + " · " + redactSecret(error.message));
            }
            const cls = (error && error.__circuit) || Core.classifyApiError(error);
            recordAuditLog("error", (item.name || item.id) + " 处理失败", error.message);

            if (cls.fatal) {
              circuitBreak = cls;
              break;
            }
            if (cls.rateLimit) {
              consecutiveRateLimits += 1;
              if (consecutiveRateLimits >= RATE_LIMIT_BREAKER_THRESHOLD) {
                circuitBreak = {
                  fatal: true,
                  code: "rate_limit",
                  label: "连续 " + consecutiveRateLimits + " 次触发限流，已自动熔断"
                };
                break;
              }
            } else {
              consecutiveRateLimits = 0;
            }
          }
          liveRemaining = Math.max(0, activeIds.length - completedIds.length - skippedIds.length);
          renderWidget();
        }
      }

      const latestStore = loadStore();
      const latestState = getLibraryState(latestStore, libraryKey);
      const resolvedIds = new Set([...completedIds, ...skippedIds]);
      const remainingActive = activeIds.filter((id) => !resolvedIds.has(id));
      const allRemainingIds = Core.uniqueStrings([...failedIds, ...remainingActive, ...overflowIds]);
      const fullLibraryRemaining = Math.max(allRemainingIds.length, totalScopedCount - completedIds.length - skippedIds.length);

      const usageSummary = Core.formatUsageSummary(runUsage);
      const meta = {
        trigger,
        libraryKey,
        libraryName: libName,
        completed: completedIds.length,
        failed: failedIds.length,
        skipped: skippedIds.length,
        overflow: overflowIds.length,
        highTierCount,
        standardTierCount,
        customRules: isCustomRules,
        usage: runUsage,
        usageSummary
      };

      if (circuitBreak) {
        latestState.retryIds = allRemainingIds;
        latestState.manualRetryIds = allRemainingIds;
        latestState.cutoffAt = runStartedAt;
        if (isScheduled) advanceScheduleIfDue(latestState, latestStore.config, trigger, runStartedAt);
        const reason = shortBreakerReason(circuitBreak);
        const text = prefix + "已暂停 · " + reason;
        const detail = failedDetails.length
          ? failedDetails.join("\n")
          : redactSecret(circuitBreak.label || reason);
        latestState.lastRun = {
          finishedAt: Date.now(),
          status: "failed",
          summary: text,
          meta,
          backups: completedBackups
        };
        saveStore(latestStore);
        // Always reflect true full-library remaining count even on scheduled circuit break
        pendingCount = fullLibraryRemaining;
        hasScannedPending = true;
        lastPendingScanAt = Date.now();
        recordRun({ level: "error", text, detail, meta });
        return;
      }

      if (stopRequested) {
        latestState.retryIds = allRemainingIds;
        latestState.manualRetryIds = allRemainingIds;
        const text = completedIds.length > 0
          ? (prefix + "已停止 · 完成 " + completedIds.length)
          : (prefix + "已停止");
        latestState.lastRun = {
          finishedAt: Date.now(),
          status: "stopped",
          summary: text,
          meta,
          backups: completedBackups
        };
        if (isScheduled) advanceScheduleIfDue(latestState, latestStore.config, trigger, runStartedAt);
        saveStore(latestStore);
        pendingCount = fullLibraryRemaining;
        hasScannedPending = true;
        lastPendingScanAt = Date.now();
        recordRun({ level: "normal", text, detail: failedDetails.join("\n"), meta });
        return;
      }

      latestState.cutoffAt = runStartedAt;
      if (isScheduled) advanceScheduleIfDue(latestState, latestStore.config, trigger, runStartedAt);
      const nextRetryIds = Core.uniqueStrings([...failedIds, ...overflowIds]);
      latestState.retryIds = nextRetryIds;
      latestState.manualRetryIds = nextRetryIds;

      const summaryParts = ["完成 " + completedIds.length];
      if (failedIds.length > 0) summaryParts.push("失败 " + failedIds.length);
      if (overflowIds.length > 0) summaryParts.push("顺延 " + overflowIds.length + " 张");
      const text = prefix + summaryParts.join(" · ");

      latestState.lastRun = {
        finishedAt: Date.now(),
        status: failedIds.length ? "partial" : "completed",
        summary: text,
        meta,
        backups: completedBackups
      };
      saveStore(latestStore);
      pendingCount = fullLibraryRemaining;
      hasScannedPending = true;
      lastPendingScanAt = Date.now();
      recordRun({
        level: failedIds.length ? "error" : "normal",
        text,
        detail: failedIds.length ? failedDetails.join("\n") : "",
        meta
      });
    } catch (error) {
      if (stopRequested && error && error.message === "用户请求停止") {
        recordRun({
          level: "normal",
          text: prefix + "已停止",
          detail: "",
          meta: { trigger, libraryKey, libraryName: libName, customRules: isCustomRules }
        });
        return;
      }
      const safeMsg = redactSecret(error.message);
      const isNoModel = Boolean(error && (error.__code === "no_model" || error.__code === "no_ai_sdk"));
      if (isNoModel) noModelNotice = true;
      if (libraryKey) {
        const store = loadStore();
        const state = getLibraryState(store, libraryKey);
        const mergedRetry = Core.uniqueStrings([...(state.retryIds || []), ...failedIds, ...overflowIds]);
        state.retryIds = mergedRetry;
        state.manualRetryIds = mergedRetry;
        state.lastRun = {
          finishedAt: Date.now(),
          status: "failed",
          summary: isNoModel ? "未配置视觉模型" : "运行失败",
          backups: completedBackups
        };
        if (isScheduled) {
          advanceScheduleIfDue(state, store.config, trigger, runStartedAt);
        }
        saveStore(store);
      }
      recordAuditLog("error", isNoModel ? "未配置视觉模型" : "运行失败", safeMsg);
      recordRun({
        level: "error",
        text: prefix + (isNoModel ? "未配置视觉模型" : "已暂停 · 运行异常"),
        detail: safeMsg,
        meta: { trigger, libraryKey, libraryName: libName, customRules: isCustomRules }
      });
    } finally {
      running = false;
      stopRequested = false;
      activeRunAbortController = null;
      render();
      if (!circuitBreak && !noModelNotice) {
        schedulePendingCountRefresh(300, { force: true });
      }
    }
  }

  async function schedulerTick() {
    if (!ready || running) return;
    try {
      const store = loadStore();
      const state = getLibraryState(store, currentLibraryKey());
      if (store.config.enabled && !Number(state.nextDueAt)) {
        state.nextDueAt = Core.nextScheduledAt(store.config, new Date());
        saveStore(store);
        renderWidget(store, state);
        return;
      }
      if (Core.shouldRunScheduled(store.config, state, new Date())) {
        await runOrganizer({ trigger: "schedule" });
      }
    } catch (_) {}
  }

  /* ---------- Instant Auto-Save Settings ---------- */
  function normalizeTimeDraft(raw) {
    const cleaned = String(raw || "").trim().replace(/：/g, ":");
    let match = /^(\d{1,2}):(\d{1,2})$/.exec(cleaned);
    if (!match) match = /^(\d{2})(\d{2})$/.exec(cleaned);
    if (!match) return cleaned;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
      return cleaned;
    }
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }

  function stepScheduleTime(raw, deltaMinutes) {
    const normalized = normalizeTimeDraft(raw);
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(normalized);
    const base = match ? Number(match[1]) * 60 + Number(match[2]) : 18 * 60;
    const next = ((base + deltaMinutes) % 1440 + 1440) % 1440;
    const h = Math.floor(next / 60);
    const m = next % 60;
    return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0");
  }

  function parseDailyLimitDraft(raw) {
    const cleaned = String(raw == null ? "" : raw).trim();
    if (!/^\d+$/.test(cleaned)) return null;
    const num = Number(cleaned);
    if (!Number.isInteger(num) || num < 0 || num > 5000) return null;
    return num;
  }

  function persistConfigPatch(patch) {
    const store = loadStore();
    const prev = Core.normalizeConfig(store.config);
    const next = Core.normalizeConfig({ ...prev, ...patch });
    store.config = next;
    let libState = null;
    try {
      libState = getLibraryState(store, currentLibraryKey());
      const scheduleChanged = prev.enabled !== next.enabled || prev.scheduleTime !== next.scheduleTime;
      if (!next.enabled) {
        libState.nextDueAt = null;
      } else if (scheduleChanged || !Number(libState.nextDueAt)) {
        libState.nextDueAt = Core.nextScheduledAt(next, new Date());
      }
    } catch (_) {}
    saveStore(store);
    renderSettingsForm(store);
    renderWidget(store, libState);
    showSavedToast();
    schedulerTick();
  }

  function scheduleDebouncedPersist(patch) {
    if (arrowPersistTimer) clearTimeout(arrowPersistTimer);
    arrowPersistTimer = setTimeout(function () {
      arrowPersistTimer = null;
      persistConfigPatch(patch);
    }, 250);
  }

  function commitScheduleTime() {
    const timeEl = element("scheduleTime");
    const shell = element("timeShell");
    if (!timeEl) return;
    const normalized = normalizeTimeDraft(timeEl.value);
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(normalized)) {
      if (shell) shell.classList.add("is-error");
      showSettingsToast("时间格式 00:00–23:59", true);
      return;
    }
    if (shell) shell.classList.remove("is-error");
    timeEl.value = normalized;
    const prev = loadStore().config.scheduleTime;
    if (normalized !== prev) {
      persistConfigPatch({ scheduleTime: normalized });
    }
  }

  function commitDailyLimit() {
    const limitEl = element("dailyLimit");
    const shell = element("limitShell");
    if (!limitEl) return;
    const parsed = parseDailyLimitDraft(limitEl.value);
    if (parsed === null) {
      if (shell) shell.classList.add("is-error");
      showSettingsToast("上限 0–5000（0 为不限）", true);
      return;
    }
    if (shell) shell.classList.remove("is-error");
    limitEl.value = String(parsed);
    syncLimitUnit();
    const prev = loadStore().config.dailyLimit;
    if (parsed !== prev) {
      persistConfigPatch({ dailyLimit: parsed });
    }
  }

  async function requireVisionModel(options) {
    const opts = options || {};
    const ai = typeof eagle !== "undefined" && eagle.extraModule && eagle.extraModule.ai;
    if (!ai || typeof ai.getDefaultModel !== "function") {
      const err = new Error("未检测到 Eagle AI 模块，请先在 Eagle 插件中心安装并启用官方 AI SDK");
      err.__code = "no_ai_sdk";
      throw err;
    }
    const modelId = await ai.getDefaultModel("image");
    if (!modelId) {
      if (opts.openSettingsOnMissing && typeof ai.open === "function") {
        try { ai.open(); } catch (_) {}
      }
      const err = new Error("未配置默认视觉模型，请在 Eagle 偏好设置 → AI 模型中选择视觉模型后重试");
      err.__code = "no_model";
      throw err;
    }
    noModelNotice = false;
    return modelId;
  }

  async function rollbackLastRun() {
    if (!ready || running) throw new Error("当前正在运行或尚未就绪，暂不可撤回");
    const libraryKey = currentLibraryKey();
    const store = loadStore();
    const state = getLibraryState(store, libraryKey);
    const backups = (state.lastRun && Array.isArray(state.lastRun.backups)) ? state.lastRun.backups : [];
    if (!backups.length) {
      throw new Error("当前素材库没有可撤回的最近运行记录");
    }
    let restored = 0;
    let failed = 0;
    for (const entry of backups) {
      try {
        const before = Safety.readBackup(entry.backupFile);
        const item = await eagle.item.getById(entry.itemId);
        if (!item) { failed += 1; continue; }
        if (typeof before.name === "string" && before.name.length > 0) {
          item.name = before.name;
        }
        item.annotation = String(before.annotation || "");
        item.tags = Core.uniqueStrings(before.tags);
        await saveEagleItem(item);
        restored += 1;
      } catch (_) {
        failed += 1;
      }
    }
    const freshStore = loadStore();
    const freshState = getLibraryState(freshStore, libraryKey);
    if (freshState.lastRun) freshState.lastRun.backups = [];
    saveStore(freshStore);
    recordRun({
      level: failed > 0 ? "error" : "normal",
      text: failed > 0 ? ("已撤回 " + restored + " · 失败 " + failed) : ("已撤回上次整理 " + restored + " 项"),
      detail: "",
      meta: { libraryKey, libraryName: libraryDisplayName(libraryKey) }
    });
    await refreshPendingCount({ force: true });
    return { restored, failed };
  }

  async function trialSelected() {
    if (!ready || running) return;
    running = true;
    stopRequested = false;
    noModelNotice = false;
    activeRunAbortController = typeof AbortController === "function" ? new AbortController() : null;
    const signal = activeRunAbortController ? activeRunAbortController.signal : undefined;
    renderWidget();
    let completed = 0;
    let failed = 0;
    const completedBackups = [];
    const failedDetails = [];
    const runUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, calls: 0 };
    let libraryKey = "";
    try {
      libraryKey = currentLibraryKey();
      const selected = await eagle.item.getSelected();
      assertLibrary(libraryKey);
      if (!Array.isArray(selected) || !selected.length) throw new Error("请先在 Eagle 中选中 1–5 张尚未整理的图片");
      if (selected.length > 5) throw new Error("试整理最多选择 5 张");
      const items = selected.filter(canAnalyze);
      if (!items.length) throw new Error("所选素材均已整理，或不是支持的图片格式");
      await loadActionDefinition(pluginDirectory);
      await requireVisionModel({ openSettingsOnMissing: true });
      const store = loadStore();
      const config = effectiveConfig(store.config, isCustomRules);
      const tree = folderTreeLibrary === libraryKey ? folderTree : null;
      const scope = ensureLibraryScope(store, libraryKey, tree);
      const catalog = Optimization.createCatalog(await eagle.tag.get(), isCustomRules ? [] : undefined, { isCustomRules });
      const prompts = {
        systemPrompt: Optimization.buildSystemPrompt(actionDefinition, catalog, isCustomRules),
        reviewSystemPrompt: Optimization.buildReviewSystemPrompt(actionDefinition, isCustomRules)
      };
      liveRemaining = items.length;
      renderWidget();
      for (const item of items) {
        if (stopRequested) break;
        assertLibrary(libraryKey);
        try {
          const result = await generateAnalysis(item, catalog, config, libraryKey, prompts, scope, signal);
          Core.addUsage(runUsage, result.usage);
          const saved = await saveAndVerifyItem(item, result.analysis, libraryKey);
          completed += 1;
          if (saved && saved.backupFile) completedBackups.push({ itemId: item.id, backupFile: saved.backupFile });
        } catch (error) {
          if (error && error.__usage) Core.addUsage(runUsage, error.__usage);
          if (stopRequested && error && error.message === "用户请求停止") break;
          failed += 1;
          if (failedDetails.length < 5) failedDetails.push((item.name || item.id) + " · " + redactSecret(error.message));
          const cls = (error && error.__circuit) || Core.classifyApiError(error);
          if (cls.fatal) break;
        }
        liveRemaining = Math.max(0, items.length - completed);
        renderWidget();
      }
      const latestStore = loadStore();
      const latestState = getLibraryState(latestStore, libraryKey);
      latestState.lastRun = {
        finishedAt: Date.now(),
        status: failed > 0 ? "partial" : (stopRequested ? "stopped" : "completed"),
        summary: "试整理完成 " + completed,
        backups: completedBackups
      };
      saveStore(latestStore);
      const text = failed > 0
        ? ("完成 " + completed + " · 失败 " + failed)
        : (stopRequested ? ("已停止 · 完成 " + completed) : ("完成 " + completed));
      recordRun({
        level: failed ? "error" : "normal",
        text,
        detail: failedDetails.join("\n"),
        meta: {
          completed,
          failed,
          libraryKey,
          libraryName: libraryDisplayName(libraryKey),
          customRules: isCustomRules,
          usage: runUsage,
          usageSummary: Core.formatUsageSummary(runUsage),
          trial: true
        }
      });
    } catch (error) {
      if (error && (error.__code === "no_model" || error.__code === "no_ai_sdk")) noModelNotice = true;
      recordRun({
        level: "error",
        text: noModelNotice ? "未配置视觉模型" : "已暂停 · 试整理异常",
        detail: redactSecret(error.message),
        meta: { libraryKey, libraryName: libraryDisplayName(libraryKey), trial: true }
      });
    } finally {
      running = false;
      stopRequested = false;
      activeRunAbortController = null;
      render();
      schedulePendingCountRefresh(300, { force: true });
    }
  }

  function requestStop() {
    if (!running) return;
    stopRequested = true;
    if (activeRunAbortController) {
      try { activeRunAbortController.abort(); } catch (_) {}
    }
    renderWidget();
  }

  /* ---------- Lifecycle & Auto-Healing Initialization ---------- */
  function startSchedulerIfNeeded() {
    if (!schedulerTimer) {
      schedulerTimer = setInterval(schedulerTick, SCHEDULER_INTERVAL_MS);
      setTimeout(schedulerTick, 3000);
    }
  }

  async function ensureInitialized(pluginPath) {
    if (pluginPath) pluginDirectory = pluginPath;
    if (ready) return true;
    if (initPromise) return initPromise;

    initPromise = (async function () {
      try {
        await loadActionDefinition(pluginDirectory, false);
        const initialStore = loadStore();
        getLibraryState(initialStore, currentLibraryKey());
        saveStore(initialStore);
        await refreshFolderTree(false);
        initFailed = false;
        ready = true;
        render();
        refreshPendingCount({ force: true });
        startSchedulerIfNeeded();
        return true;
      } catch (error) {
        initFailed = true;
        ready = false;
        recordAuditLog("error", "插件初始化失败", error.message);
        recordRun({ level: "error", text: "已暂停 · 初始化失败", detail: redactSecret(error.message) });
        render();
        return false;
      } finally {
        initPromise = null;
      }
    })();

    return initPromise;
  }

  /* ---------- Event Wiring ---------- */
  function bindUI() {
    buildDialRing();
    initSquircles();

    const tabRun = element("tabRun");
    const tabSettings = element("tabSettings");
    const switchTab = function (nextView, moveFocus) {
      activeView = nextView;
      renderView();
      if (moveFocus) {
        const target = nextView === "run" ? tabRun : tabSettings;
        if (target) target.focus();
      }
    };
    if (tabRun) {
      tabRun.addEventListener("click", function () { switchTab("run", false); });
      tabRun.addEventListener("keydown", function (e) {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          switchTab("settings", true);
        }
      });
    }
    if (tabSettings) {
      tabSettings.addEventListener("click", function () { switchTab("settings", false); });
      tabSettings.addEventListener("keydown", function (e) {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          switchTab("run", true);
        }
      });
    }

    const runToggle = element("runToggle");
    if (runToggle) {
      runToggle.addEventListener("click", async function () {
        if (running) {
          requestStop();
          return;
        }
        if (initFailed || !ready) {
          await ensureInitialized();
          return;
        }
        if (noModelNotice) {
          try {
            const ai = eagle.extraModule && eagle.extraModule.ai;
            const modelId = ai && typeof ai.getDefaultModel === "function" ? await ai.getDefaultModel("image") : null;
            if (!modelId) {
              if (ai && typeof ai.open === "function") ai.open();
              return;
            }
            noModelNotice = false;
          } catch (_) {
            return;
          }
        }
        if (scanError) {
          scanError = "";
          hasScannedPending = false;
          renderWidget();
          await refreshPendingCount({ force: true });
          return;
        }
        runOrganizer({ trigger: "manual" });
      });
    }

    const enabledEl = element("enabled");
    if (enabledEl) {
      enabledEl.addEventListener("change", function () {
        persistConfigPatch({ enabled: Boolean(enabledEl.checked) });
      });
    }

    const timeEl = element("scheduleTime");
    if (timeEl) {
      timeEl.addEventListener("input", function () {
        const shell = element("timeShell");
        if (shell) shell.classList.remove("is-error");
      });
      timeEl.addEventListener("blur", commitScheduleTime);
      timeEl.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          commitScheduleTime();
          timeEl.blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const next = stepScheduleTime(timeEl.value, e.key === "ArrowUp" ? 30 : -30);
          timeEl.value = next;
          const shell = element("timeShell");
          if (shell) shell.classList.remove("is-error");
          scheduleDebouncedPersist({ scheduleTime: next });
        }
      });
    }

    const limitEl = element("dailyLimit");
    if (limitEl) {
      limitEl.addEventListener("input", function () {
        const shell = element("limitShell");
        if (shell) shell.classList.remove("is-error");
        syncLimitUnit();
      });
      limitEl.addEventListener("blur", commitDailyLimit);
      limitEl.addEventListener("keydown", function (e) {
        if (e.key === "Enter") {
          e.preventDefault();
          commitDailyLimit();
          limitEl.blur();
        } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const cur = parseDailyLimitDraft(limitEl.value);
          const base = cur === null ? Core.DEFAULT_DAILY_LIMIT : cur;
          const next = Math.max(0, Math.min(5000, base + (e.key === "ArrowUp" ? 10 : -10)));
          limitEl.value = String(next);
          syncLimitUnit();
          const shell = element("limitShell");
          if (shell) shell.classList.remove("is-error");
          scheduleDebouncedPersist({ dailyLimit: next });
        }
      });
    }

    const selectAllBtn = element("scopeSelectAll");
    const clearAllBtn = element("scopeClearAll");
    const defaultBtn = element("scopeDefault");
    const refreshBtn = element("scopeRefresh");
    if (selectAllBtn) {
      selectAllBtn.addEventListener("click", function () {
        updateLibraryScope(function () { return FolderContext.selectAllFolders(true); });
      });
    }
    if (clearAllBtn) {
      clearAllBtn.addEventListener("click", function () {
        updateLibraryScope(function () { return FolderContext.clearAllFolders(); });
      });
    }
    if (defaultBtn) {
      defaultBtn.addEventListener("click", function () {
        updateLibraryScope(function (_, tree) { return FolderContext.createDefaultScope(tree); });
      });
    }
    if (refreshBtn) {
      refreshBtn.addEventListener("click", async function () {
        await refreshFolderTree(false);
        pendingScopeDirty = true;
        showSavedToast();
        if (activeView === "run") {
          schedulePendingCountRefresh(80, { force: true });
        }
      });
    }
  }

  eagle.onPluginCreate(async function (plugin) {
    bindUI();
    renderView();
    render();
    await ensureInitialized(plugin && plugin.path);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        refreshAllSquircles();
        document.documentElement.classList.remove("is-booting");
      });
    });
  });

  eagle.onPluginShow(function () {
    renderView();
    render();
    if (!ready) {
      ensureInitialized();
      return;
    }
    if (running) return;
    if (noModelNotice) {
      requireVisionModel({ openSettingsOnMissing: false }).then(function () {
        renderWidget();
      }).catch(function () {});
    }
    refreshFolderTree(false).then(function () {
      schedulePendingCountRefresh(120, { force: pendingScopeDirty });
    });
  });

  eagle.onLibraryChanged(function () {
    if (running) requestStop();
    abortPendingScan();
    if (libraryChangeTimer) clearTimeout(libraryChangeTimer);
    hasScannedPending = false;
    scanError = "";
    noModelNotice = false;
    pendingCount = 0;
    pendingScopeDirty = true;
    lastPendingScanAt = 0;
    folderTree = null;
    folderTreeLibrary = null;
    expandedFolderIds = new Set();
    try {
      const store = loadStore();
      getLibraryState(store, currentLibraryKey());
      saveStore(store);
    } catch (_) {}
    render();
    libraryChangeTimer = setTimeout(function () {
      libraryChangeTimer = null;
      if (!ready) {
        ensureInitialized();
        return;
      }
      refreshFolderTree(false).then(function () {
        render();
        refreshPendingCount({ force: true });
        schedulerTick();
      });
    }, 1500);
  });

  eagle.onPluginBeforeExit(function () {
    if (running) requestStop();
    abortPendingScan();
    if (schedulerTimer) clearInterval(schedulerTimer);
    if (pendingScanTimer) clearTimeout(pendingScanTimer);
    if (libraryChangeTimer) clearTimeout(libraryChangeTimer);
    if (arrowPersistTimer) clearTimeout(arrowPersistTimer);
  });

  window.EagleDailyOrganizer = {
    trialSelected,
    rollbackLastRun,
    runNow: function () { return runOrganizer({ trigger: "manual" }); },
    stop: requestStop,
    refreshFolderTree,
    refreshPendingCount,
    schedulerTick
  };
})();
