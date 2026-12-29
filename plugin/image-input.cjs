'use strict';
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const DEFAULT_RENDER_TIMEOUT_MS = 15000;
const DARK_BACKDROP = '#1C1C1E';
const LIGHT_BACKDROP = '#ffffff';

function imageSources(item, libraryPath) {
  const sources = [];
  // Read the library item itself; a renamed item may keep its original filename on disk.
  if (libraryPath && /^[A-Za-z0-9_-]+$/.test(String(item.id || ''))) {
    const directory = path.join(libraryPath, 'images', item.id + '.info');
    try {
      const files = fs.readdirSync(directory).filter(
        (n) => path.extname(n).slice(1).toLowerCase() === String(item.ext).toLowerCase() && !/_thumbnail\./i.test(n)
      );
      if (files[0]) sources.push(pathToFileURL(path.join(directory, files[0])).href);
    } catch (_) {}
  }
  if (item.fileURL) sources.push(item.fileURL);
  if (item.filePath) sources.push(pathToFileURL(item.filePath).href);
  if (item.thumbnailURL) sources.push(item.thumbnailURL);
  return [...new Set(sources)];
}

function chooseBackdrop(context, width, height) {
  if (typeof context.getImageData !== 'function') return LIGHT_BACKDROP;
  try {
    const data = context.getImageData(0, 0, width, height).data;
    if (!data || !data.length) return LIGHT_BACKDROP;
    const totalPixels = width * height;
    const step = Math.max(1, Math.floor(totalPixels / 4096));
    let sampled = 0;
    let transparentCount = 0;
    let visibleWeight = 0;
    let weightedLuminance = 0;

    for (let p = 0; p < totalPixels; p += step) {
      const idx = p * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      sampled += 1;
      if (a < 230) transparentCount += 1;
      if (a >= 24) {
        const w = a / 255;
        visibleWeight += w;
        weightedLuminance += (0.2126 * r + 0.7152 * g + 0.0722 * b) * w;
      }
    }

    if (sampled > 0 && visibleWeight > 0 && (transparentCount / sampled) >= 0.05) {
      const avgLum = weightedLuminance / visibleWeight;
      if (avgLum >= 210) return DARK_BACKDROP;
    }
  } catch (_) {}
  return LIGHT_BACKDROP;
}

function renderImage(imageUrl, maxEdge, quality, environment = {}) {
  const timeoutMs = Math.max(100, Number(environment.timeoutMs || DEFAULT_RENDER_TIMEOUT_MS));
  return new Promise((resolve, reject) => {
    const image = environment.createImage ? environment.createImage() : new Image();
    const canvas = environment.createCanvas ? environment.createCanvas() : document.createElement('canvas');
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      image.onload = null;
      image.onerror = null;
      canvas.width = canvas.height = 0;
      try { image.src = ''; } catch (_) {}
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    timer = setTimeout(() => fail(new Error('图片解码超时')), timeoutMs);

    image.onload = () => {
      if (settled) return;
      try {
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        if (!width || !height) throw new Error('图片尺寸无效');
        const scale = Math.min(1, maxEdge / Math.max(width, height));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error('无法创建图片画布');

        // Draw first on transparent canvas to detect light foreground on alpha (e.g., white logos/SVGs).
        if (typeof context.clearRect === 'function') {
          context.clearRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const backdrop = chooseBackdrop(context, canvas.width, canvas.height);
        context.globalCompositeOperation = 'destination-over';
        context.fillStyle = backdrop;
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.globalCompositeOperation = 'source-over';

        const dataURL = canvas.toDataURL('image/jpeg', quality);
        const result = {
          image: dataURL.slice(dataURL.indexOf(',') + 1),
          width: canvas.width,
          height: canvas.height,
          sourceURL: imageUrl,
          backdrop
        };
        settled = true;
        cleanup();
        resolve(result);
      } catch (e) {
        fail(e);
      }
    };

    image.onerror = () => fail(new Error('无法解码图片来源'));
    image.src = imageUrl;
  });
}

async function prepareImage(item, libraryPath, maxEdge, quality, environment) {
  const sources = imageSources(item, libraryPath);
  let last;
  for (const source of sources) {
    try {
      return await renderImage(source, maxEdge, quality, environment);
    } catch (e) {
      last = e;
    }
  }
  throw last || new Error('素材没有可读取的原图或缩略图');
}

module.exports = {
  DEFAULT_RENDER_TIMEOUT_MS,
  DARK_BACKDROP,
  LIGHT_BACKDROP,
  imageSources,
  chooseBackdrop,
  renderImage,
  prepareImage
};
