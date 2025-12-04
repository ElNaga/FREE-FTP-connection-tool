const { ipcRenderer } = require("electron");
const fs = require("fs");

let globalChanges = [];
let lastSyncState = { commit: null, files: [], fileTimes: {}, timestamp: null };
let configModalElement;
let previewModalElement;
const configInputs = {};
let globalChangeMap = new Map();
let remoteEntriesMap = {};

window.onload = async () => {
  cacheModalElements();
  hookModalActions();
  hookSelectAll();

  // Check if config is empty and prompt user to configure
  try {
    const configData = await ipcRenderer.invoke("getConfig");
    const isEmpty = !configData?.ftp?.host || !configData?.ftp?.user || !configData?.paths?.localRoot;
    
    if (isEmpty) {
      // Auto-open config modal on first launch
      await openConfigModal();
    } else {
      // Config exists, proceed with normal load
      await refreshTrees();
    }
  } catch (err) {
    // On error, try to open config modal
    await openConfigModal();
  }

  document.getElementById("syncBtn")?.addEventListener("click", sync);
  document.getElementById("refreshBtn")?.addEventListener("click", () => refreshTrees());
  document.getElementById("openFinderBtn")?.addEventListener("click", openFtpInFinder);
};

function setLoading(isLoading) {
  const spinner = document.getElementById("spinner");
  if (!spinner) return;
  spinner.classList.toggle("visible", isLoading);
  const overlay = document.getElementById("loadingOverlay");
  overlay?.classList.toggle("visible", isLoading);
}

function hookSelectAll() {
  const selectAll = document.getElementById("localSelectAll");
  if (!selectAll) return;

  selectAll.addEventListener("change", () => {
    const checked = selectAll.checked;
    const boxes = document.querySelectorAll(".sync-check");
    boxes.forEach(cb => {
      cb.checked = checked;
    });
  });
}

function statusColorClass(status) {
  if (status === "M") return "status-M";
  if (status === "A") return "status-A";
  if (status === "D") return "status-D";
  return "status-Q";
}

function formatDate(ms) {
  if (!ms) return "-";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return "-";
  }
}

function shortHash(hash) {
  return hash ? hash.slice(0, 7) : "";
}

function normalizePath(p) {
  return p ? p.replace(/\\/g, "/") : "";
}

/**
 * Build a generic tree from [ { path, meta }, ... ]
 */
function buildTree(entries) {
  const root = { name: "", children: {}, isFile: false, meta: null };

  for (const entry of entries) {
    const cleanPath = entry.path.replace(/\\/g, "/");
    const parts = cleanPath.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let cur = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!cur.children[part]) {
        cur.children[part] = {
          name: part,
          children: {},
          isFile: false,
          meta: null
        };
      }
      cur = cur.children[part];

      if (i === parts.length - 1) {
        cur.isFile = true;
        cur.meta = entry.meta;
      }
    }
  }

  return root;
}

function annotateSyncState(node) {
  if (node.isFile) {
    const synced = Boolean(node.meta?.synced);
    node.allFilesSynced = synced;
    return { containsFile: true, allSynced: synced };
  }

  let containsFile = false;
  let allSynced = true;

  for (const child of Object.values(node.children)) {
    const childState = annotateSyncState(child);
    if (childState.containsFile) {
      containsFile = true;
      allSynced = allSynced && childState.allSynced;
    }
  }

  node.allFilesSynced = containsFile && allSynced;
  return { containsFile, allSynced: containsFile ? allSynced : true };
}

/**
 * Render whole tree into container
 */
function renderTree(root, containerId, options) {
  const container = document.getElementById(containerId);
  container.innerHTML = "";

  const ul = document.createElement("ul");
  ul.className = "tree";

  const childrenKeys = Object.keys(root.children).sort();
  for (const key of childrenKeys) {
    const node = root.children[key];
    ul.appendChild(renderNode(node, "", options));
  }

  container.appendChild(ul);
}

/**
 * Render single node (folder or file) recursively
 */
function renderNode(node, parentPath, options) {
  const fullPath = parentPath ? `${parentPath}/${node.name}` : node.name;
  const li = document.createElement("li");

  const row = document.createElement("div");
  row.className = "tree-node";

  const hasChildren = Object.keys(node.children).length > 0;

  // toggle arrow
  const toggle = document.createElement("span");
  toggle.className = "toggle";
  if (!hasChildren) toggle.classList.add("empty");
  toggle.textContent = hasChildren ? "▶" : "";
  row.appendChild(toggle);

  // Icon (folder/file)
  const icon = document.createElement("span");
  icon.className = `icon ${node.isFile ? "icon-file" : "icon-folder"}`;
  icon.textContent = node.isFile ? "" : "📁";
  row.appendChild(icon);

  // Local pane or gitignore pane: checkbox for files only
  if ((options.isLocal || options.isGitignore) && node.isFile) {
    const cbCell = document.createElement("div");
    cbCell.className = "checkbox-cell";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "sync-check";
    cb.checked = options.isLocal; // unchecked by default for gitignore
    if (node.meta) {
      cb.dataset.file = node.meta.file;
      cb.dataset.status = node.meta.status || "!!";
    }
    cbCell.appendChild(cb);
    row.appendChild(cbCell);
  } else {
    const spacer = document.createElement("div");
    spacer.className = "checkbox-cell";
    row.appendChild(spacer);
  }

  // Status badge
  if ((options.isLocal || options.isGitignore) && node.isFile && node.meta) {
    const st = document.createElement("span");
    st.className = "status-badge " + statusColorClass(node.meta.status);
    st.textContent = node.meta.status || "!!";
    row.appendChild(st);
  } else {
    const st = document.createElement("span");
    st.className = "status-badge status-Q";
    st.textContent = " ";
    row.appendChild(st);
  }

  // Name
  const nameSpan = document.createElement("span");
  nameSpan.textContent = node.name;
  nameSpan.className = node.isFile ? "file-name" : "folder-name";
  if (node.meta?.synced || (!node.isFile && node.allFilesSynced)) {
    nameSpan.classList.add("synced");
  }
  row.appendChild(nameSpan);

  // Meta line
  const metaSpan = document.createElement("span");
  metaSpan.className = "meta";
  const metaParts = [];
  if (options.isLocal && node.isFile && node.meta) {
    metaParts.push(`Local: ${formatDate(node.meta.localMtime)}`);
    metaParts.push(`Remote: ${formatDate(node.meta.remoteMtime)}`);
  } else if (options.isGitignore && node.isFile && node.meta) {
    metaParts.push(`Size: ${node.meta.localSize || 0}B`);
    metaParts.push(`Modified: ${formatDate(node.meta.localMtime)}`);
  } else if (!options.isLocal && !options.isGitignore && node.isFile && node.meta) {
    metaParts.push(`Size: ${node.meta.size || 0}B`);
    metaParts.push(`Modified: ${formatDate(node.meta.mtimeMs)}`);
  }

  if (node.meta?.synced && node.meta.syncCommit) {
    const syncedAt = node.meta.syncDate ? ` on ${formatDate(node.meta.syncDate)}` : "";
    metaParts.push(`Synced @ ${shortHash(node.meta.syncCommit)}${syncedAt}`);
  } else if (node.meta?.syncDate) {
    metaParts.push(`Last synced: ${formatDate(node.meta.syncDate)}`);
  }

  metaSpan.textContent = metaParts.join(" | ");

  row.appendChild(metaSpan);
  li.appendChild(row);

  // Children
  if (hasChildren) {
    const childUl = document.createElement("ul");
    childUl.className = "children collapsed";

    const keys = Object.keys(node.children).sort();
    for (const k of keys) {
      childUl.appendChild(renderNode(node.children[k], fullPath, options));
    }

    li.appendChild(childUl);

    toggle.onclick = () => {
      const isCollapsed = childUl.classList.toggle("collapsed");
      toggle.textContent = isCollapsed ? "▶" : "▼";
    };
  }

  return li;
}

/**
 * Local tree
 */
async function loadLocalTree({ fastMode = false } = {}) {
  const changes = await ipcRenderer.invoke("getGitChanges", [], { skipRemoteComparison: fastMode });

  if (changes && changes.error) {
    document.getElementById("localTree").innerHTML =
      `<li>${changes.error}</li>`;
    return;
  }

  globalChanges = changes || [];
  globalChangeMap.clear();
  globalChanges.forEach(c => {
    const normalized = normalizePath(c.file);
    globalChangeMap.set(normalized, { ...c, file: normalized });
  });

  const fileTimes = lastSyncState.fileTimes || {};
  const syncedPaths = new Set(Object.keys(fileTimes));

  const entries = globalChanges.map(c => {
    const normalizedPath = normalizePath(c.file);
    const isSynced = syncedPaths.has(normalizedPath);
    return {
      path: normalizedPath,
      meta: {
        ...c,
        file: normalizedPath,
        synced: isSynced,
        syncCommit: isSynced ? lastSyncState.commit : null,
        syncDate: fileTimes[normalizedPath]
      }
    };
  });

  const tree = buildTree(entries);
  annotateSyncState(tree);
  renderTree(tree, "localTree", { isLocal: true });
}

/**
 * Remote tree
 */
async function loadRemoteTree() {
  const remoteData = await ipcRenderer.invoke("getRemoteTreeData");

  if (remoteData && remoteData.error) {
    document.getElementById("remoteTree").innerHTML =
      `<li>${remoteData.error}</li>`;
    return;
  }

  const configData = await ipcRenderer.invoke("getConfig");
  const rawRemoteRoot = (configData?.paths?.remoteRoot || "").replace(/\\/g, "/");
  const remoteRoot = rawRemoteRoot;

  const entries = (remoteData || []).map(r => {
    let rel = r.path.replace(/\\/g, "/");
    if (remoteRoot && rel.startsWith(remoteRoot)) {
      rel = rel.slice(remoteRoot.length);
    }
    rel = rel.replace(/^\/+/, "");
    return {
      path: rel,
      meta: r
    };
  });

  remoteEntriesMap = entries.reduce((map, entry) => {
    if (entry.path) {
      map[entry.path] = entry.meta;
    }
    return map;
  }, {});

  const tree = buildTree(entries);
  renderTree(tree, "remoteTree", { isLocal: false });
}

/**
 * Gitignore tree
 */
async function loadGitignoreTree() {
  const ignored = await ipcRenderer.invoke("getGitIgnored");

  if (ignored && ignored.error) {
    document.getElementById("gitignoreTree").innerHTML =
      `<li>${ignored.error}</li>`;
    return;
  }

  const fileTimes = lastSyncState.fileTimes || {};
  const syncedPaths = new Set(Object.keys(fileTimes));

  const entries = (ignored || []).map(item => {
    const normalizedPath = item.file.replace(/\\/g, "/");
    const isSynced = syncedPaths.has(normalizedPath);
    return {
      path: normalizedPath,
      meta: {
        ...item,
        file: normalizedPath,
        synced: isSynced,
        syncCommit: isSynced ? lastSyncState.commit : null,
        syncDate: fileTimes[normalizedPath]
      }
    };
  });

  const tree = buildTree(entries);
  annotateSyncState(tree);
  renderTree(tree, "gitignoreTree", { isGitignore: true });
}

function getSelectedFiles() {
  const checkboxes = document.querySelectorAll(".sync-check:checked");
  const selected = [];
  checkboxes.forEach(cb => {
    const file = cb.dataset.file;
    const status = cb.dataset.status;
    if (file) {
      selected.push({ file, status });
    }
  });
  return selected;
}

function openPreviewModal() {
  if (!previewModalElement) return;

  const selected = getSelectedFiles();
  if (selected.length === 0) {
    alert("Select at least one file to preview.");
    return;
  }

  renderPreviewRows(selected);
  previewModalElement.classList.add("visible");
  previewModalElement.setAttribute("aria-hidden", "false");
}

function closePreviewModal() {
  previewModalElement?.classList.remove("visible");
  previewModalElement?.setAttribute("aria-hidden", "true");
}

function renderPreviewRows(selected) {
  const container = document.getElementById("previewList");
  if (!container) return;
  container.innerHTML = "";
  const fragment = document.createDocumentFragment();

  selected.forEach(item => {
    const row = document.createElement("div");
    row.className = "preview-row";

    const name = document.createElement("div");
    name.className = "preview-name";
    name.textContent = item.file;

    const meta = document.createElement("div");
    meta.className = "preview-meta";
    const parts = [];

    parts.push(`Status: ${item.status}`);

    const localMeta = globalChangeMap.get(item.file);
    if (localMeta) {
      parts.push(`Local modified: ${formatDate(localMeta.localMtime)}`);
      if (localMeta.localSize !== undefined) {
        parts.push(`Local size: ${localMeta.localSize || 0}B`);
      }
    }

    const remoteMeta = remoteEntriesMap[item.file];
    if (remoteMeta) {
      parts.push(`Remote modified: ${formatDate(remoteMeta.mtimeMs)}`);
      parts.push(`Remote size: ${remoteMeta.size || 0}B`);
    } else {
      parts.push("Remote: missing");
    }

    const syncDate = lastSyncState.fileTimes?.[item.file];
    if (syncDate) {
      parts.push(`Last synced: ${formatDate(syncDate)}`);
    }

    meta.innerHTML = parts.map(part => `<span>${part}</span>`).join("");

    row.appendChild(name);
    row.appendChild(meta);
    fragment.appendChild(row);
  });

  if (!fragment.childElementCount) {
    container.innerHTML = "<div class='preview-empty'>No files to preview.</div>";
  } else {
    container.appendChild(fragment);
  }
}

/**
 * Sync selected local files
 */
async function sync() {
  setLoading(true);
  try {
    const selected = getSelectedFiles();

    if (selected.length === 0) {
      alert("No files selected.");
      return;
    }

    const res = await ipcRenderer.invoke("syncFiles", selected);
    alert(res && res.success ? "Sync complete!" : (res.error || "Sync failed"));

    if (res && res.success) {
      // Refresh trees with the updated sync state from response
      await refreshTrees({ showLoading: false, syncState: res.syncState });
    }
  } finally {
    setLoading(false);
  }
}

function cacheModalElements() {
  configModalElement = document.getElementById("configModal");
  configInputs.host = document.getElementById("configHost");
  configInputs.port = document.getElementById("configPort");
  configInputs.user = document.getElementById("configUser");
  configInputs.password = document.getElementById("configPassword");
  configInputs.localRoot = document.getElementById("configLocalRoot");
  configInputs.remoteRoot = document.getElementById("configRemoteRoot");
  previewModalElement = document.getElementById("previewModal");
}

function hookModalActions() {
  const openConfigBtn = document.getElementById("openConfigBtn");
  openConfigBtn?.addEventListener("click", openConfigModal);

  document.getElementById("configForm")?.addEventListener("submit", event => {
    event.preventDefault();
    saveConfig();
  });

  document.getElementById("configCancelBtn")?.addEventListener("click", closeConfigModal);

  configModalElement?.addEventListener("click", event => {
    if (event.target === event.currentTarget) {
      closeConfigModal();
    }
  });

  document.getElementById("previewBtn")?.addEventListener("click", openPreviewModal);
  document.getElementById("previewCloseBtn")?.addEventListener("click", closePreviewModal);
  document.getElementById("previewSyncBtn")?.addEventListener("click", async () => {
    closePreviewModal();
    await sync();
  });

  previewModalElement?.addEventListener("click", event => {
    if (event.target === event.currentTarget) {
      closePreviewModal();
    }
  });

  window.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      if (previewModalElement?.classList.contains("visible")) {
        closePreviewModal();
        return;
      }
      if (configModalElement?.classList.contains("visible")) {
        closeConfigModal();
      }
    }
  });
}

async function openConfigModal() {
  if (!configModalElement) return;

  try {
    const configData = await ipcRenderer.invoke("getConfig");
    fillConfigForm(configData);
    configModalElement.classList.add("visible");
    configModalElement.setAttribute("aria-hidden", "false");
  } catch (err) {
    alert(`Unable to load configuration: ${err?.message || err}`);
  }
}

function closeConfigModal() {
  configModalElement?.classList.remove("visible");
  configModalElement?.setAttribute("aria-hidden", "true");
}

function fillConfigForm(configData = {}) {
  const ftp = configData.ftp || {};
  const paths = configData.paths || {};

  if (configInputs.host) configInputs.host.value = ftp.host || "";
  if (configInputs.port) configInputs.port.value = ftp.port || "";
  if (configInputs.user) configInputs.user.value = ftp.user || "";
  if (configInputs.password) configInputs.password.value = ftp.password || "";
  if (configInputs.localRoot) configInputs.localRoot.value = paths.localRoot || "";
  if (configInputs.remoteRoot) configInputs.remoteRoot.value = paths.remoteRoot || "";
}

function collectConfigForm() {
  if (!configInputs.host) return null;

  const host = configInputs.host.value.trim();
  const portValue = configInputs.port.value.trim();
  const port = Number(portValue);
  const user = configInputs.user.value.trim();
  const password = configInputs.password.value.trim();
  const localRoot = configInputs.localRoot.value.trim();
  let remoteRoot = configInputs.remoteRoot.value.trim();

  if (remoteRoot && !remoteRoot.endsWith("/")) {
    remoteRoot += "/";
  }

  return {
    ftp: {
      host,
      port: Number.isFinite(port) && port > 0 ? port : 21,
      user,
      password
    },
    paths: {
      localRoot,
      remoteRoot
    }
  };
}

function validateConfigPayload(payload) {
  const errors = [];
  if (!payload.ftp.host) errors.push("FTP host is required.");
  if (!payload.ftp.user) errors.push("FTP user is required.");
  if (!payload.paths.localRoot) {
    errors.push("Local path is required.");
  } else {
    try {
      if (!fs.existsSync(payload.paths.localRoot)) {
        errors.push("Local path does not exist.");
      } else if (!fs.statSync(payload.paths.localRoot).isDirectory()) {
        errors.push("Local path must be a directory.");
      }
    } catch (err) {
      errors.push("Local path is inaccessible.");
    }
  }
  if (!payload.paths.remoteRoot) errors.push("Remote path is required.");

  if (errors.length) {
    throw new Error(errors.join(" "));
  }
}

async function saveConfig() {
  const payload = collectConfigForm();
  if (!payload) return;

  try {
    validateConfigPayload(payload);
  } catch (err) {
    alert(err.message);
    return;
  }

  try {
    const res = await ipcRenderer.invoke("updateConfig", payload);
    if (res && res.error) {
      alert(res.error);
      return;
    }

    closeConfigModal();
    await refreshTrees();
  } catch (err) {
    alert(err?.message || err);
  }
}

async function refreshTrees({ showLoading = true, syncState = null, fastMode = true } = {}) {
  if (showLoading) setLoading(true);
  try {
    // Use provided sync state or fetch from disk
    if (syncState) {
      lastSyncState = syncState;
    } else {
      const state = await ipcRenderer.invoke("getSyncState");
      lastSyncState = state || { commit: null, files: [], fileTimes: {}, timestamp: null };
    }
    updateLastSyncInfo();
    // Use fast mode for refresh (skip remote comparison), full mode for initial load
    await Promise.all([
      loadGitignoreTree(),
      loadLocalTree({ fastMode }),
      loadRemoteTree()
    ]);
  } finally {
    if (showLoading) setLoading(false);
  }
}

async function openFtpInFinder() {
  try {
    const res = await ipcRenderer.invoke("openFtpInFinder");
    if (res && res.error) {
      alert(`Failed to open FTP in Finder: ${res.error}`);
    } else {
      // Success - Finder should open automatically
    }
  } catch (err) {
    alert(`Error: ${err?.message || err}`);
  }
}

function updateLastSyncInfo() {
  const info = document.getElementById("lastSyncInfo");
  if (!info) return;
  if (!lastSyncState?.commit) {
    info.textContent = "Not synced yet";
    return;
  }

  let text = `Last synced commit: ${shortHash(lastSyncState.commit)}`;
  if (lastSyncState.timestamp) {
    text += ` at ${formatDate(lastSyncState.timestamp)}`;
  }
  info.textContent = text;
}
