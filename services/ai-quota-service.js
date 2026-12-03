// 灵动岛「AI」：各家 AI 还剩多少额度。
//  - Codex：读本机 ~/.codex/sessions 里最近一次的 rate_limits（5 小时 / 每周用了多少、什么时候重置），不联网
//  - Claude Code：用户点「连接」后，Claude Code 的状态栏命令把额度存下来（见 claudeStatus），不碰登录令牌、不请求额度接口
//  - DeepSeek / Kimi / 硅基流动 / OpenRouter：填 API Key 查余额（Key 用 safeStorage 加密存本机）
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const API_KINDS = {
  deepseek: { name: 'DeepSeek', color: '#4d6bfe', url: 'https://api.deepseek.com/user/balance' },
  kimi: { name: 'Kimi', color: '#16191e', url: 'https://api.moonshot.cn/v1/users/me/balance' },
  siliconflow: { name: '硅基流动', color: '#7c3aed', url: 'https://api.siliconflow.cn/v1/user/info' },
  openrouter: { name: 'OpenRouter', color: '#6467f2', url: 'https://openrouter.ai/api/v1/credits' },
};

// 读文件最后 n 个字节（会话文件可能很大）
function tail(file, n) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, n);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}
function newestFiles(root, ext, limit) {
  // sessions/2026/12/02/xxx.jsonl：按目录名倒着找，最多看最近几个日期目录
  const out = [];
  const walk = (dir, depth) => {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const dirs = names.filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse();
    const files = names.filter((d) => d.isFile() && d.name.endsWith(ext)).map((d) => path.join(dir, d.name));
    for (const f of files) { try { out.push({ f, t: fs.statSync(f).mtimeMs }); } catch { } }
    if (depth < 4) for (const d of dirs.slice(0, depth === 0 ? 2 : 3)) { walk(path.join(dir, d), depth + 1); if (out.length >= limit * 3) break; }
  };
  walk(root, 0);
  return out.sort((a, b) => b.t - a.t).slice(0, limit).map((x) => x.f);
}

function codexStatus() {
  const root = path.join(os.homedir(), '.codex', 'sessions');
  if (!fs.existsSync(root)) return null;
  for (const f of newestFiles(root, '.jsonl', 6)) {
    let text = '';
    try { text = tail(f, 400 * 1024); } catch { continue; }
    const lines = text.split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (!l.includes('"rate_limits"')) continue;
      try {
        const j = JSON.parse(l);
        const rl = (j.payload && j.payload.rate_limits) || j.rate_limits;
        if (!rl) continue;
        const win = (w) => (w ? { used: Number(w.used_percent) || 0, minutes: Number(w.window_minutes) || 0, resetsAt: (Number(w.resets_at) || 0) * 1000 } : null);
        return { kind: 'codex', name: 'Codex', plan: rl.plan_type || '', at: Date.parse(j.timestamp) || 0, windows: [win(rl.primary), win(rl.secondary)].filter(Boolean) };
      } catch { }
    }
  }
  return { kind: 'codex', name: 'Codex', plan: '', at: 0, windows: [] };
}

function create({ app, safeStorage, net, bridgeExe }) {
  const dir = path.join(app.getPath('userData'), 'ai');
  const cfgFile = path.join(dir, 'sources.json');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const writeJson = (f, v) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(v)); fs.renameSync(`${f}.tmp`, f); } catch { } };
  let sources = readJson(cfgFile, []); // [{ id, kind, name, key(加密) }]
  const cache = new Map(); // id -> { at, data }

  const enc = (s) => { try { if (safeStorage && safeStorage.isEncryptionAvailable()) return `e:${safeStorage.encryptString(s).toString('base64')}`; } catch { } return `p:${Buffer.from(s).toString('base64')}`; };
  const dec = (v) => { v = String(v || ''); try { if (v.startsWith('e:')) return safeStorage.decryptString(Buffer.from(v.slice(2), 'base64')); if (v.startsWith('p:')) return Buffer.from(v.slice(2), 'base64').toString('utf8'); } catch { } return ''; };

  async function getJson(url, key) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 9000);
    try {
      const f = net && typeof net.fetch === 'function' ? net.fetch.bind(net) : fetch;
      const r = await f(url, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: ctl.signal });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Key 无效或没有权限' : `HTTP ${r.status}`);
      return j;
    } finally { clearTimeout(t); }
  }
  // 各家余额接口的返回格式不一样，统一成 { balance, currency, detail }
  async function apiBalance(kind, key) {
    const k = API_KINDS[kind];
    const j = await getJson(k.url, key);
    if (kind === 'deepseek') {
      const b = (j.balance_infos || [])[0] || {};
      return { balance: Number(b.total_balance) || 0, currency: b.currency === 'USD' ? '$' : '¥', detail: b.granted_balance && Number(b.granted_balance) > 0 ? `赠送 ${b.granted_balance}` : '', ok: j.is_available !== false };
    }
    if (kind === 'kimi') {
      const d = j.data || {};
      return { balance: Number(d.available_balance) || 0, currency: '¥', detail: Number(d.voucher_balance) > 0 ? `代金券 ${d.voucher_balance}` : '' };
    }
    if (kind === 'siliconflow') {
      const d = j.data || {};
      return { balance: Number(d.totalBalance != null ? d.totalBalance : d.balance) || 0, currency: '¥', detail: Number(d.chargeBalance) > 0 ? `充值 ${d.chargeBalance}` : '' };
    }
    if (kind === 'openrouter') {
      const d = j.data || {};
      return { balance: (Number(d.total_credits) || 0) - (Number(d.total_usage) || 0), currency: '$', detail: `已用 ${(Number(d.total_usage) || 0).toFixed(2)}` };
    }
    return { balance: 0, currency: '' };
  }

  // Claude Code：状态栏命令（win32-bridge.exe claude-status）每次刷新把 rate_limits 存到 claude-raw.json
  const claudeRaw = path.join(dir, 'claude-raw.json');
  const claudeOrig = path.join(dir, 'claude-orig.json');
  const claudeSettings = path.join(os.homedir(), '.claude', 'settings.json');
  // 用正斜杠：Claude Code 在 Windows 上可能用 cmd 也可能用 Git Bash 跑这条命令，两边都认
  const ourCommand = () => `"${String(bridgeExe).replace(/\\/g, '/')}" claude-status "${dir.replace(/\\/g, '/')}"`;
  function claudeConnected() {
    const st = readJson(claudeSettings, null);
    const cmd = st && st.statusLine && st.statusLine.command;
    return Boolean(cmd && String(cmd).includes('claude-status'));
  }
  function claudeStatus() {
    const connected = claudeConnected();
    const j = readJson(claudeRaw, null);
    if (!j && !connected) return null;
    const rl = (j && j.rate_limits) || {};
    const windows = [];
    const pick = (w, label, minutes) => {
      if (!w || typeof w !== 'object' || w.used_percentage == null) return;
      const resetsAt = (Number(w.resets_at) || 0) * 1000;
      windows.push({ used: Number(w.used_percentage) || 0, minutes, resetsAt, label });
    };
    pick(rl.five_hour, '5 小时', 300);
    pick(rl.seven_day, '每周', 10080);
    if (rl.spend_limit && rl.spend_limit.used_percentage != null) pick(rl.spend_limit, '花费上限', 43200);
    return { kind: 'claude', name: 'Claude', plan: '', at: (j && j.at) || 0, windows, connected };
  }
  // 连接：把 ~/.claude/settings.json 的 statusLine 换成我们的命令；原来有的记下来，我们的命令会照常调用它
  function connectClaude() {
    if (!bridgeExe) return { ok: false, error: '找不到 MacGlass 的桥接程序' };
    let st = {};
    if (fs.existsSync(claudeSettings)) {
      try { st = JSON.parse(fs.readFileSync(claudeSettings, 'utf8')); } catch { return { ok: false, error: 'Claude Code 的 settings.json 格式不对，没有改动' }; }
    }
    const cur = st.statusLine && st.statusLine.command;
    if (cur && !String(cur).includes('claude-status')) writeJson(claudeOrig, { command: String(cur), padding: st.statusLine.padding });
    try {
      fs.mkdirSync(path.dirname(claudeSettings), { recursive: true });
      if (fs.existsSync(claudeSettings)) fs.copyFileSync(claudeSettings, `${claudeSettings}.macglass-backup`);
      st.statusLine = { ...(st.statusLine || {}), type: 'command', command: ourCommand() };
      fs.writeFileSync(claudeSettings, JSON.stringify(st, null, 2));
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 120) }; }
    return { ok: true };
  }
  function disconnectClaude() {
    try {
      const st = JSON.parse(fs.readFileSync(claudeSettings, 'utf8'));
      const orig = readJson(claudeOrig, null);
      if (orig && orig.command) st.statusLine = { type: 'command', command: orig.command, ...(orig.padding != null ? { padding: orig.padding } : {}) };
      else delete st.statusLine;
      fs.writeFileSync(claudeSettings, JSON.stringify(st, null, 2));
    } catch { }
    try { fs.unlinkSync(claudeOrig); } catch { }
    try { fs.unlinkSync(claudeRaw); } catch { }
    return { ok: true };
  }

  async function list(force) {
    const out = [];
    const cx = codexStatus();
    if (cx) out.push({ id: 'codex', ...cx, local: true });
    const cl = claudeStatus();
    out.push(cl ? { id: 'claude', ...cl, local: true } : { id: 'claude', kind: 'claude', name: 'Claude', windows: [], at: 0, connected: false, local: true });
    for (const s of sources) {
      const k = API_KINDS[s.kind];
      if (!k) continue;
      const c = cache.get(s.id);
      let data = c && c.data, error = c && c.error;
      if (force || !c || Date.now() - c.at > 10 * 60 * 1000) {
        try { data = await apiBalance(s.kind, dec(s.key)); error = ''; } catch (e) { error = String((e && e.message) || e).slice(0, 100); }
        cache.set(s.id, { at: Date.now(), data, error });
      }
      out.push({ id: s.id, kind: s.kind, name: s.name || k.name, color: k.color, api: true, data: data || null, error: error || '', at: (cache.get(s.id) || {}).at || 0 });
    }
    return out;
  }
  async function add(cfg) {
    const kind = String(cfg.kind || '');
    const key = String(cfg.key || '').trim();
    if (!API_KINDS[kind]) return { ok: false, error: '不支持这个服务' };
    if (!key) return { ok: false, error: '请填 API Key' };
    try { await apiBalance(kind, key); } catch (e) { return { ok: false, error: `查询失败：${String((e && e.message) || e).slice(0, 100)}` }; }
    const s = { id: crypto.randomBytes(4).toString('hex'), kind, name: String(cfg.name || '').trim().slice(0, 20) || API_KINDS[kind].name, key: enc(key) };
    sources.push(s);
    writeJson(cfgFile, sources);
    return { ok: true };
  }
  function remove(id) {
    sources = sources.filter((s) => s.id !== id);
    cache.delete(id);
    writeJson(cfgFile, sources);
    return true;
  }
  return { list, add, remove, connectClaude, disconnectClaude, kinds: () => Object.entries(API_KINDS).map(([k, v]) => ({ key: k, name: v.name })) };
}

module.exports = { create, codexStatus };
