const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("path");
const fs = require("fs");
const fsPromises = fs.promises;
const { execSync, spawnSync } = require("child_process");
const ftp = require("basic-ftp");

// Use userData directory (writable, per-user location)
// macOS: ~/Library/Application Support/FTP Sync Tool/
// Windows: %APPDATA%/FTP Sync Tool/
const userDataPath = app.getPath("userData");
const configPath = path.join(userDataPath, "config.json");
const syncStatePath = path.join(userDataPath, "sync-state.json");

// Load or create default config
function loadConfig() {
  // Ensure userData directory exists
  try {
    if (!fs.existsSync(userDataPath)) {
      fs.mkdirSync(userDataPath, { recursive: true });
    }
  } catch (err) {
    console.error("Error creating userData directory:", err);
  }

  try {
    if (fs.existsSync(configPath)) {
      return require(configPath);
    }
  } catch (err) {
    console.error("Error loading config:", err);
  }

  // Create default config if it doesn't exist
  const defaultConfig = {
    ftp: {
      host: "",
      port: 21,
      user: "",
      password: ""
    },
    paths: {
      localRoot: "",
      remoteRoot: "/"
    }
  };

  try {
    fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2));
  } catch (err) {
    console.error("Error creating default config:", err);
  }

  return defaultConfig;
}

let config = loadConfig();
let mainWindow;

// Cache for remote file metadata (persists until explicitly invalidated)
let remoteCache = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "renderer.js"),
      contextIsolation: false,
      nodeIntegration: true
    }
  });
  mainWindow.loadFile("index.html");
}

app.whenReady().then(createWindow);

async function readSyncState() {
  try {
    const content = await fsPromises.readFile(syncStatePath, "utf-8");
    return JSON.parse(content);
  } catch (err) {
    return { commit: null, files: [], timestamp: null, fileTimes: {} };
  }
}

async function writeSyncState(state) {
  await fsPromises.writeFile(syncStatePath, JSON.stringify(state, null, 2));
}

//
// FTP Client helper
//
async function getFtpClient() {
  const client = new ftp.Client();
  client.ftp.verbose = false;
  await client.access({
    host: config.ftp.host,
    port: config.ftp.port,
    user: config.ftp.user,
    password: config.ftp.password
  });
  return client;
}

//
// 1. List remote files
//
ipcMain.handle("listRemote", async () => {
  try {
    const client = await getFtpClient();
    const list = await client.list(config.paths.remoteRoot);
    client.close();
    return list;
  } catch (err) {
    return { error: err.message };
  }
});

// Shared git status cache (expires after 5 seconds)
let gitStatusCache = null;
let gitStatusCacheTime = 0;
const GIT_STATUS_CACHE_TTL = 5000; // 5 seconds

async function getGitStatusOnce() {
  const now = Date.now();
  if (gitStatusCache && (now - gitStatusCacheTime) < GIT_STATUS_CACHE_TTL) {
    return gitStatusCache;
  }

  const localRoot = path.resolve(config.paths.localRoot);
  const result = spawnSync("git", ["status", "--porcelain", "--ignored"], {
    cwd: localRoot,
    encoding: "utf-8"
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(result.stderr || "git status failed");
  }

  const output = (result.stdout || "").trim();
  const changes = parseGitStatus(output);

  gitStatusCache = changes;
  gitStatusCacheTime = now;
  return changes;
}

//
// 2. Get Git ignored files
//
ipcMain.handle("getGitIgnored", async () => {
  try {
    const localRoot = path.resolve(config.paths.localRoot);
    const allChanges = await getGitStatusOnce();

    // Filter only ignored files (status "!!")
    const ignored = allChanges.filter(item => item.status === "!!");

    // Add file metadata in parallel using Promise.all
    const metadataPromises = ignored.map(async (item) => {
      const localPath = path.join(localRoot, item.file);
      try {
        if (fs.existsSync(localPath)) {
          const stat = await fsPromises.stat(localPath);
          if (!stat.isDirectory()) {
            return {
              ...item,
              localMtime: stat.mtimeMs,
              localSize: stat.size
            };
          }
        }
      } catch {
        // ignore errors
      }
      return null;
    });

    const results = await Promise.all(metadataPromises);
    return results.filter(item => item !== null);
  } catch (err) {
    return { error: err.message };
  }
});

//
// 2. Get Git changed files
//
ipcMain.handle("getGitChanges", async (event, filterPaths = [], options = {}) => {
  try {
    const { skipRemoteComparison = false } = options;

    // Use cached git status if available
    let changes = await getGitStatusOnce();

    // Filter by paths if specified
    if (Array.isArray(filterPaths) && filterPaths.length) {
      const normalizedFilters = filterPaths.map(p => p.replace(/\\/g, "/"));
      changes = changes.filter(item => {
        const normalized = item.file.replace(/\\/g, "/");
        return normalizedFilters.some(filter => normalized.startsWith(filter));
      });
    }

    // Filter out ignored files (status "!!")
    changes = changes.filter(item => item.status !== "!!");

    // Skip remote comparison for fast refresh
    if (skipRemoteComparison) {
      // Just add local metadata without remote comparison
      const localRoot = path.resolve(config.paths.localRoot);
      const quickResults = await Promise.all(changes.map(async (item) => {
        const localPath = path.join(localRoot, item.file);
        try {
          if (fs.existsSync(localPath)) {
            const stat = await fsPromises.stat(localPath);
            if (!stat.isDirectory()) {
              return {
                ...item,
                reason: "Changed",
                localMtime: stat.mtimeMs,
                localSize: stat.size
              };
            }
          }
        } catch {
          // ignore errors
        }
        return { ...item, reason: "Changed" };
      }));
      return quickResults.filter(item => item !== null);
    }

    // 2. Get remote file list WITH metadata (cached)
    const remoteList = await listRemoteFlat();

    // 3. Filter out unchanged files (parallelized)
    const localRoot = path.resolve(config.paths.localRoot);
    const filteredPromises = changes.map(async (item) => {
      const localPath = path.join(localRoot, item.file);

      try {
        if (!fs.existsSync(localPath)) {
          // Deleted or missing locally → needs sync
          return { ...item, reason: "Local missing" };
        }

        const stat = await fsPromises.stat(localPath);

        // Skip folders here; handled in sync
        if (stat.isDirectory()) {
          return {
            ...item,
            reason: "Folder",
            localMtime: stat.mtimeMs,
            localSize: 0
          };
        }

        const localMtime = stat.mtimeMs;
        const localSize = stat.size;

        // Find remote equivalent
        const remotePath = (config.paths.remoteRoot + item.file).replace(/\\/g, "/");
        const remoteFile = remoteList[remotePath];

        if (!remoteFile) {
          // Remote file does not exist → must sync
          return {
            ...item,
            reason: "Not on remote",
            localMtime,
            localSize
          };
        }

        // Compare metadata
        const sameSize = remoteFile.size === localSize;
        const sameTime = Math.abs(remoteFile.mtimeMs - localMtime) < 2000; // 2 sec tolerance

        if (!sameSize || !sameTime) {
          return {
            ...item,
            reason: "Modified",
            localMtime,
            remoteMtime: remoteFile.mtimeMs,
            localSize,
            remoteSize: remoteFile.size
          };
        }

        return null; // File is unchanged, filter it out
      } catch (err) {
        // On error, include it to be safe
        return { ...item, reason: "Error", error: err.message };
      }
    });

    const results = await Promise.all(filteredPromises);
    return results.filter(item => item !== null);

  } catch (err) {
    return { error: err.message };
  }
});



//
// 3. SYNC FILES (upload changed only)
//
ipcMain.handle("syncFiles", async (event, filesToSync) => {
  try {
    const client = new ftp.Client();
    client.ftp.verbose = false;

    await client.access(config.ftp);

    for (const item of filesToSync) {
      const localRoot = path.resolve(config.paths.localRoot);
      const localPath = path.join(localRoot, item.file);
      const remotePath = path.join(config.paths.remoteRoot, item.file).replace(/\\/g, "/");

      // check if local path is folder or file
      const stat = fs.statSync(localPath);

      if (stat.isDirectory()) {
        // Folder → upload everything inside recursively
        await uploadRecursive(client, localPath, remotePath);
      } else {
        // File → ensure remote folder exists
        const remoteFolder = remotePath.substring(0, remotePath.lastIndexOf("/"));
        await ensureRemoteDir(client, remoteFolder);

        // Upload file
        await client.uploadFrom(localPath, remotePath);
      }
    }

    client.close();

    // Update sync state
    const localRoot = path.resolve(config.paths.localRoot);
    let commitHash = null;
    try {
      commitHash = execSync("git rev-parse HEAD", { cwd: localRoot }).toString().trim();
    } catch {
      // ignore if not a git repo or command fails
    }

    const previous = await readSyncState();
    const fileTimes = { ...(previous.fileTimes || {}) };
    const syncedFiles = Array.isArray(filesToSync) ? filesToSync : [];
    const normalizedFiles = syncedFiles.map(item => ({
      file: item.file.replace(/\\/g, "/"),
      status: item.status
    }));
    const now = Date.now();
    normalizedFiles.forEach(item => {
      fileTimes[item.file] = now;
    });

    // Prepare updated sync state
    const updatedState = {
      commit: commitHash,
      files: normalizedFiles.map(item => item.file),
      timestamp: now,
      fileTimes
    };

    // Write sync state and ensure it completes
    try {
      await writeSyncState(updatedState);
    } catch (writeErr) {
      console.error("Failed to write sync state:", writeErr);
      // Don't fail the sync, but log the error
    }

    // Invalidate remote cache after sync (files changed on server)
    remoteCache = null;
    // Keep git status cache so refresh is faster

    // Return the updated state so renderer doesn't need to read from disk
    return { success: true, syncState: updatedState };

  } catch (err) {
    return { error: err.message };
  }
});


function parseGitStatus(output) {
  const lines = output.split("\n");
  const changes = [];

  for (let line of lines) {
    if (!line.trim()) continue;

    const parts = line.trim().split(/\s+/);

    // first token = status (M, A, D, ??, !!)
    const status = parts.shift();

    // rest = full path (never truncated)
    const file = parts.join(" ").replace(/\\/g, "/");

    changes.push({ status, file });
  }
  return changes;
}

async function uploadRecursive(client, localDir, remoteDir) {
  // ensure remote folder exists
  await ensureRemoteDir(client, remoteDir);

  const entries = fs.readdirSync(localDir, { withFileTypes: true });

  for (const entry of entries) {
    const localPath = path.join(localDir, entry.name);
    const remotePath = remoteDir + "/" + entry.name;

    if (entry.isDirectory()) {
      // recursively upload subfolder
      await uploadRecursive(client, localPath, remotePath);
    } else {
      // upload file
      await client.uploadFrom(localPath, remotePath);
    }
  }
}

async function ensureRemoteDir(client, remoteDir) {
  const parts = remoteDir.split("/").filter(Boolean);

  let current = "";

  for (const part of parts) {
    current += "/" + part;

    try {
      await client.send(`MKD ${current}`);
    } catch (err) {
      // ignore "already exists"
    }
  }
}

ipcMain.handle("getConfig", () => config);

ipcMain.handle("updateConfig", async (event, newConfig) => {
  try {
    const normalizedRemoteRoot = (() => {
      let remoteRoot = (newConfig?.paths?.remoteRoot || "").trim();
      if (remoteRoot && !remoteRoot.endsWith("/")) {
        remoteRoot += "/";
      }
      return remoteRoot;
    })();

    const normalized = {
      ftp: {
        host: (newConfig?.ftp?.host || "").trim(),
        port: Number(newConfig?.ftp?.port) || 21,
        user: (newConfig?.ftp?.user || "").trim(),
        password: (newConfig?.ftp?.password || "").trim()
      },
      paths: {
        localRoot: (newConfig?.paths?.localRoot || "").trim(),
        remoteRoot: normalizedRemoteRoot
      }
    };

    await fsPromises.writeFile(configPath, JSON.stringify(normalized, null, 2));
    config = normalized;

    // Invalidate caches when config changes (different remote path)
    remoteCache = null;
    gitStatusCache = null;
    gitStatusCacheTime = 0;

    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle("getSyncState", async () => {
  return await readSyncState();
});

//
// Open FTP in Finder
//
ipcMain.handle("openFtpInFinder", async () => {
  try {
    const { host, port, user, password } = config.ftp;
    const { remoteRoot } = config.paths;

    // Build FTP URL
    const ftpUrl = `ftp://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}${remoteRoot}`;

    // Use macOS 'open' command to mount FTP in Finder
    const { exec } = require("child_process");

    return new Promise((resolve, reject) => {
      exec(`open "${ftpUrl}"`, (error, stdout, stderr) => {
        if (error) {
          reject({ error: error.message });
          return;
        }
        if (stderr) {
          reject({ error: stderr });
          return;
        }
        resolve({ success: true });
      });
    });
  } catch (err) {
    return { error: err.message };
  }
});

async function listRemoteFlat() {
  // Return cached data if available (persists until invalidated)
  if (remoteCache) {
    return remoteCache;
  }

  const client = new ftp.Client();
  await client.access(config.ftp);

  const result = {};
  await walkRemote(client, config.paths.remoteRoot, result);

  client.close();

  // Update cache (persists until explicitly invalidated)
  remoteCache = result;

  return result;
}

async function walkRemote(client, remotePath, output) {
  let list;

  try {
    list = await client.list(remotePath);
  } catch {
    return; // cannot list → ignore
  }

  for (const f of list) {
    const fullPath = (remotePath + "/" + f.name).replace(/\\/g, "/");

    if (f.isDirectory) {
      await walkRemote(client, fullPath, output);
    } else {
      output[fullPath] = {
        size: f.size,
        mtimeMs: f.rawModifiedAt ? new Date(f.rawModifiedAt).getTime() : 0
      };
    }
  }
}

ipcMain.handle("getRemoteTreeData", async () => {
  try {
    const flat = await listRemoteFlat();
    // flat is { fullPath: { size, mtimeMs }, ... }
    return Object.entries(flat).map(([p, meta]) => ({
      path: p.replace(/\\/g, "/"),
      size: meta.size,
      mtimeMs: meta.mtimeMs
    }));
  } catch (err) {
    return { error: err.message };
  }
});


