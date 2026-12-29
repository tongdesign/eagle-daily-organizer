'use strict';
// Resolve current-library folder tree, paths, and hierarchical include/exclude scope.
// No personal folder IDs ship in the plugin.

const DEFAULT_EXCLUDED_NAME_RE = /^(?:项目文件|工作项目|客户项目|项目稿|交付文件|商业项目|projects?|client\s*(?:work|projects?|files?)|work\s*files?)$/i;

function uniqueIds(list) {
  const out = [];
  const seen = new Set();
  for (const raw of list || []) {
    const id = String(raw || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function createTree(folders) {
  const nodes = new Map();
  const roots = [];

  function visit(list, inheritedParent = null) {
    for (const f of list || []) {
      if (!f || !f.id) continue;
      const id = String(f.id);
      if (nodes.has(id)) continue;
      const parent = f.parent ? String(f.parent) : inheritedParent;
      nodes.set(id, {
        id,
        name: String(f.name || ''),
        parent: parent || null,
        children: [],
        path: ''
      });
      visit(f.children, id);
    }
  }
  visit(folders);

  for (const node of nodes.values()) {
    if (node.parent && nodes.has(node.parent)) {
      nodes.get(node.parent).children.push(node.id);
    } else {
      node.parent = null;
      roots.push(node.id);
    }
  }

  const index = new Map();
  for (const id of nodes.keys()) {
    const parts = [];
    const seen = new Set();
    let cursor = id;
    while (cursor && nodes.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      const node = nodes.get(cursor);
      parts.unshift(node.name);
      cursor = node.parent;
    }
    const fullPath = parts.filter(Boolean).join(' / ');
    nodes.get(id).path = fullPath;
    index.set(id, fullPath);
  }

  return { index, nodes, roots };
}

function createIndex(folders) {
  return createTree(folders).index;
}

function createDefaultScope(tree) {
  const excludedIds = [];
  const hasTree = Boolean(tree && tree.nodes && tree.nodes.size > 0);
  if (hasTree) {
    for (const node of tree.nodes.values()) {
      if (DEFAULT_EXCLUDED_NAME_RE.test(node.name.trim())) {
        excludedIds.push(node.id);
      }
    }
  }
  return {
    version: 1,
    initializedWithTree: hasTree,
    includeUncategorized: true,
    rootDefaultIncluded: true,
    includedIds: [],
    excludedIds: uniqueIds(excludedIds)
  };
}

function normalizeScope(scope, tree) {
  const hasTree = Boolean(tree && tree.nodes && tree.nodes.size > 0);
  if (!scope || scope.version !== 1) {
    return createDefaultScope(tree);
  }
  const includedIds = uniqueIds(scope.includedIds);
  const includedSet = new Set(includedIds);
  const excludedIds = uniqueIds(scope.excludedIds).filter((id) => !includedSet.has(id));
  // Migrate an early empty scope that was saved before the folder tree loaded.
  if (hasTree && !scope.initializedWithTree && includedIds.length === 0 && excludedIds.length === 0
      && scope.includeUncategorized !== false && scope.rootDefaultIncluded !== false) {
    return createDefaultScope(tree);
  }
  return {
    version: 1,
    initializedWithTree: Boolean(scope.initializedWithTree || hasTree),
    includeUncategorized: scope.includeUncategorized !== false,
    rootDefaultIncluded: scope.rootDefaultIncluded !== false,
    includedIds,
    excludedIds
  };
}

function isFolderExplicitlyExcluded(folderId, tree, norm) {
  const id = String(folderId || '');
  if (!id || !tree || !tree.nodes || !tree.nodes.has(id)) return false;
  const inc = new Set(norm.includedIds);
  const exc = new Set(norm.excludedIds);
  const seen = new Set();
  let cursor = id;
  while (cursor && tree.nodes.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    if (exc.has(cursor)) return true;
    if (inc.has(cursor)) return false;
    cursor = tree.nodes.get(cursor).parent;
  }
  return false;
}

function isFolderIncluded(folderId, tree, scope) {
  const id = String(folderId || '');
  if (!id || !tree || !tree.nodes || !tree.nodes.has(id)) return false;
  const norm = normalizeScope(scope, tree);
  const inc = new Set(norm.includedIds);
  const exc = new Set(norm.excludedIds);
  const seen = new Set();
  let cursor = id;
  while (cursor && tree.nodes.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    if (exc.has(cursor)) return false;
    if (inc.has(cursor)) return true;
    cursor = tree.nodes.get(cursor).parent;
  }
  return Boolean(norm.rootDefaultIncluded);
}

function collectDescendants(tree, folderId, result = []) {
  const node = tree && tree.nodes && tree.nodes.get(String(folderId));
  if (!node) return result;
  for (const childId of node.children) {
    result.push(childId);
    collectDescendants(tree, childId, result);
  }
  return result;
}

function toggleFolder(tree, scope, folderId, checked) {
  const id = String(folderId || '');
  const norm = normalizeScope(scope, tree);
  if (!id || !tree || !tree.nodes || !tree.nodes.has(id)) return norm;

  const toClear = new Set([id, ...collectDescendants(tree, id)]);
  const includedIds = norm.includedIds.filter((x) => !toClear.has(x));
  const excludedIds = norm.excludedIds.filter((x) => !toClear.has(x));

  const next = {
    ...norm,
    includedIds,
    excludedIds
  };

  const parentId = tree.nodes.get(id).parent;
  const parentIncluded = parentId
    ? isFolderIncluded(parentId, tree, next)
    : Boolean(next.rootDefaultIncluded);

  if (Boolean(checked) !== parentIncluded) {
    if (checked) next.includedIds.push(id);
    else next.excludedIds.push(id);
  }
  return normalizeScope(next, tree);
}

function selectAllFolders(includeUncategorized = true) {
  return {
    version: 1,
    initializedWithTree: true,
    includeUncategorized: Boolean(includeUncategorized),
    rootDefaultIncluded: true,
    includedIds: [],
    excludedIds: []
  };
}

function clearAllFolders() {
  return {
    version: 1,
    initializedWithTree: true,
    includeUncategorized: false,
    rootDefaultIncluded: false,
    includedIds: [],
    excludedIds: []
  };
}

function getFolderCheckState(folderId, tree, scope) {
  const id = String(folderId || '');
  if (!tree || !tree.nodes || !tree.nodes.has(id)) return 'unchecked';
  const selfInc = isFolderIncluded(id, tree, scope);
  const descendants = collectDescendants(tree, id);
  if (!descendants.length) return selfInc ? 'checked' : 'unchecked';
  let hasTrue = selfInc;
  let hasFalse = !selfInc;
  for (const dId of descendants) {
    if (isFolderIncluded(dId, tree, scope)) hasTrue = true;
    else hasFalse = true;
    if (hasTrue && hasFalse) return 'indeterminate';
  }
  return hasTrue ? 'checked' : 'unchecked';
}

function itemFolderIds(item) {
  return uniqueIds((item && item.folders || []).map((f) => (typeof f === 'object' && f ? f.id : f)));
}

function isItemInScope(item, tree, scope) {
  const norm = normalizeScope(scope, tree);
  const ids = itemFolderIds(item);
  if (!tree || !tree.nodes || tree.nodes.size === 0) {
    return ids.length === 0 ? Boolean(norm.includeUncategorized) : Boolean(norm.rootDefaultIncluded);
  }
  const knownIds = ids.filter((id) => tree.nodes.has(id));
  if (knownIds.length === 0) {
    return Boolean(norm.includeUncategorized);
  }
  // Explicit exclusion takes precedence so client/project files shared with an inspiration folder are never overwritten.
  if (knownIds.some((id) => isFolderExplicitlyExcluded(id, tree, norm))) {
    return false;
  }
  return knownIds.some((id) => isFolderIncluded(id, tree, norm));
}

function summarizeScope(tree, scope) {
  const norm = normalizeScope(scope, tree);
  const total = tree && tree.nodes ? tree.nodes.size : 0;
  let includedCount = 0;
  const excludedTopNames = [];
  if (tree && tree.nodes) {
    for (const node of tree.nodes.values()) {
      if (isFolderIncluded(node.id, tree, norm)) {
        includedCount += 1;
      } else {
        const parentIncluded = node.parent ? isFolderIncluded(node.parent, tree, norm) : Boolean(norm.rootDefaultIncluded);
        if (parentIncluded) {
          excludedTopNames.push(node.name);
        }
      }
    }
  }
  return {
    total,
    includedCount,
    includeUncategorized: Boolean(norm.includeUncategorized),
    excludedTopNames
  };
}

function forItem(item, indexOrTree, scope) {
  const isTree = indexOrTree && indexOrTree.nodes instanceof Map && indexOrTree.index instanceof Map;
  const index = isTree ? indexOrTree.index : (indexOrTree || new Map());
  const rawIds = itemFolderIds(item);
  const scopedIds = (isTree && scope)
    ? rawIds.filter((id) => isFolderIncluded(id, indexOrTree, scope))
    : rawIds;
  const effectiveIds = scopedIds.length ? scopedIds : rawIds;
  const folderPaths = [...new Set(effectiveIds.map((id) => index.get(id)).filter(Boolean))];
  // The item passed to the model is a copy; Eagle's mutable Item is untouched.
  return {
    ...item,
    id: item.id,
    name: item.name,
    annotation: item.annotation,
    tags: item.tags,
    folders: item.folders,
    ext: item.ext,
    width: item.width,
    height: item.height,
    url: item.url,
    fileURL: item.fileURL,
    thumbnailURL: item.thumbnailURL,
    filePath: item.filePath,
    folderPaths
  };
}

module.exports = {
  DEFAULT_EXCLUDED_NAME_RE,
  createTree,
  createIndex,
  createDefaultScope,
  normalizeScope,
  isFolderExplicitlyExcluded,
  isFolderIncluded,
  toggleFolder,
  selectAllFolders,
  clearAllFolders,
  getFolderCheckState,
  isItemInScope,
  summarizeScope,
  forItem
};
