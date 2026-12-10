const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { loadConfig } = require('./config');

// 固定路径：daemon（launchd 启动）和 hooks（Claude Code 启动）必须指向同一个目录，
// 否则 daemon 写回的 decision 会被 hook 读不到。os.tmpdir() 在 macOS 下受
// TMPDIR/sandbox 影响可能不一致，这里统一用 /tmp。
const DEFAULT_IPC_DIR = '/tmp/claude-hooks-feishu';

function getIpcDir() {
  if (process.env.CLAUDE_HOOKS_FEISHU_IPC_DIR) {
    return process.env.CLAUDE_HOOKS_FEISHU_IPC_DIR;
  }
  try {
    const cfg = loadConfig();
    if (cfg.ipcDir) return cfg.ipcDir;
  } catch {}
  return DEFAULT_IPC_DIR;
}

function ensureDir() {
  const dir = getIpcDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function reqPath(requestId) {
  return path.join(getIpcDir(), `req-${requestId}.json`);
}

function respPath(requestId) {
  return path.join(getIpcDir(), `resp-${requestId}.json`);
}

// 请求被消费后改名保存（而不是删掉），这样 daemon 之后还能查到 messageId / cardContent，
// 把已经点过的卡片变暗。listPendingRequests 只看 req-*.json，所以不会影响去重。
function donePath(requestId) {
  return path.join(getIpcDir(), `done-${requestId}.json`);
}

function readRequest(requestId) {
  for (const p of [reqPath(requestId), donePath(requestId)]) {
    try {
      if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf-8'));
    } catch {}
  }
  return null;
}

function writeRequest(requestId, data) {
  ensureDir();
  const filePath = reqPath(requestId);
  fs.writeFileSync(filePath, JSON.stringify({ ...data, timestamp: Date.now() }), 'utf-8');
  return filePath;
}

function updateRequest(requestId, patch) {
  const filePath = fs.existsSync(reqPath(requestId))
    ? reqPath(requestId)
    : donePath(requestId);
  if (!fs.existsSync(filePath)) return;
  try {
    const existing = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    fs.writeFileSync(filePath, JSON.stringify({ ...existing, ...patch }), 'utf-8');
  } catch {}
}

function writeResponse(requestId, data) {
  ensureDir();
  const filePath = respPath(requestId);
  fs.writeFileSync(filePath, JSON.stringify(data), 'utf-8');
  return filePath;
}

function pollResponse(requestId, { timeoutMs = 300000, intervalMs = 500 } = {}) {
  return new Promise((resolve) => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      const rp = respPath(requestId);
      if (fs.existsSync(rp)) {
        try {
          const content = JSON.parse(fs.readFileSync(rp, 'utf-8'));
          // resp 文件保留，让同一个 requestId 的其它等待者（如去重后的 hook）也能读到
          // req 文件改名成 done-，让 daemon 之后还能查到卡片信息（变暗用）
          try { fs.renameSync(reqPath(requestId), donePath(requestId)); } catch {
            try { fs.unlinkSync(reqPath(requestId)); } catch {}
          }
          resolve(content);
          return;
        } catch {}
      }
      if (Date.now() >= deadline) {
        // 超时：请求没等到结果，但保留卡片信息，方便用户后来在飞书点按钮时把卡片变暗
        try { fs.renameSync(reqPath(requestId), donePath(requestId)); } catch {
          try { fs.unlinkSync(reqPath(requestId)); } catch {}
        }
        resolve(null);
        return;
      }
      setTimeout(check, intervalMs);
    };
    check();
  });
}

function listPendingRequests() {
  const dir = getIpcDir();
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.startsWith('req-') && f.endsWith('.json'))
    .map(f => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'));
      } catch { return null; }
    })
    .filter(Boolean);
}

/**
 * 清理过期的 req/resp 文件
 * hook 进程被 Claude Code 超时杀掉时不会自己清理，这里兜底
 */
function pruneStaleRequests(maxAgeMs = 65 * 60 * 1000) {
  const dir = getIpcDir();
  if (!fs.existsSync(dir)) return 0;
  const now = Date.now();
  let removed = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.startsWith('req-') && !f.startsWith('resp-') && !f.startsWith('done-')) continue;
    if (!f.endsWith('.json')) continue;
    const fp = path.join(dir, f);
    try {
      if (now - fs.statSync(fp).mtimeMs > maxAgeMs) {
        fs.unlinkSync(fp);
        removed++;
      }
    } catch {}
  }
  return removed;
}

/**
 * 清理 hook 进程已经死掉的请求文件。
 * hook 被 Claude Code 杀掉时不会自己收尾，req-*.json 会一直留着，
 * 堆积多了会让去重逻辑挡住新卡片。
 */
function pruneDeadRequests() {
  const dir = getIpcDir();
  if (!fs.existsSync(dir)) return 0;
  let removed = 0;
  for (const f of fs.readdirSync(dir)) {
    if (!f.startsWith('req-') || !f.endsWith('.json')) continue;
    const fp = path.join(dir, f);
    try {
      const j = JSON.parse(fs.readFileSync(fp, 'utf-8'));
      if (!j.pid) continue;
      try {
        process.kill(j.pid, 0);
      } catch {
        fs.unlinkSync(fp);
        removed++;
      }
    } catch {}
  }
  return removed;
}

module.exports = {
  writeRequest,
  updateRequest,
  writeResponse,
  pollResponse,
  listPendingRequests,
  pruneStaleRequests,
  pruneDeadRequests,
  getIpcDir,
  reqPath,
  respPath,
  donePath,
  readRequest,
  IPC_DIR: DEFAULT_IPC_DIR
};
