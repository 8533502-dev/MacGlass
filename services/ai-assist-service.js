// 灵动岛 AI（用户自己的 MiniMax API Key）：每日简报、休息时解乏。
// Key 用系统加密（safeStorage）存在本机 userData/ai-assist.json，不上传别处；只发给 MiniMax。
// 接口：OpenAI 兼容的 /v1/chat/completions。国内 api.minimaxi.com，国际 api.minimax.io（国内的 Key 在国际地址报错就换着试，记住能用的那个）。
const fs = require('fs');
const path = require('path');

const HOSTS = ['https://api.minimaxi.com', 'https://api.minimax.io'];
const DEFAULT_MODEL = 'MiniMax-M2.7';
const p2 = (n) => String(n).padStart(2, '0');
// MiniMax 的错误码 → 看得懂、知道怎么办的中文
const ERR_TEXT = {
  1002: '请求太频繁，过一会儿再试',
  1004: 'Key 不对，MiniMax 不认这个 Key（检查有没有复制完整）',
  1008: 'MiniMax 账户余额不足，去开放平台充值',
  1013: 'MiniMax 服务暂时出错，过一会儿再试',
  1027: '内容被 MiniMax 拦下了',
  2013: '请求参数不对（可能是模型名不可用）',
  2049: 'Key 不对，MiniMax 不认这个 Key（检查有没有复制完整）',
  2069: '这个 Key 没有能用的模型（去开放平台看看套餐）',
  [-1]: '连不上 MiniMax（检查网络）',
};
const errText = (code, msg) => ERR_TEXT[code] || (code === 401 || code === 403 ? ERR_TEXT[1004] : String(msg || '未知错误'));
const ymd = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

function create({ app, safeStorage, net, powerMonitor }) {
  const file = path.join(app.getPath('userData'), 'ai-assist.json');
  let st = {};
  try { st = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { st = {}; }
  const save = () => { try { fs.writeFileSync(`${file}.tmp`, JSON.stringify(st)); fs.renameSync(`${file}.tmp`, file); } catch { } };

  function enc(s) {
    try { if (safeStorage && safeStorage.isEncryptionAvailable()) return `e:${safeStorage.encryptString(s).toString('base64')}`; } catch { }
    return `p:${Buffer.from(s, 'utf8').toString('base64')}`;
  }
  function dec(v) {
    v = String(v || '');
    try {
      if (v.startsWith('e:')) return safeStorage.decryptString(Buffer.from(v.slice(2), 'base64'));
      if (v.startsWith('p:')) return Buffer.from(v.slice(2), 'base64').toString('utf8');
    } catch { }
    return '';
  }
  const key = () => dec(st.key);
  const hasKey = () => Boolean(key());

  // 去掉模型的思考过程（<think>…</think>）
  const clean = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^<think>[\s\S]*$/i, '').trim();

  const fetchFn = () => (net && net.fetch ? net.fetch : fetch);
  async function call(host, k, body, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchFn()(`${host}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${k}` },
        body: JSON.stringify(body),
        signal: ctl.signal,
      });
      const txt = await res.text();
      let j = null;
      try { j = JSON.parse(txt); } catch { }
      const base = j && j.base_resp && j.base_resp.status_code ? j.base_resp : null;
      const em = (base && base.status_msg) || (j && j.error && (j.error.message || j.error)) || '';
      const codeM = /\((\d{4})\)/.exec(String(em));
      const code = base ? base.status_code : codeM ? Number(codeM[1]) : res.status;
      if (!res.ok || base) return { ok: false, status: res.status, code, msg: String(em || `HTTP ${res.status}`) };
      const msg = j && j.choices && j.choices[0] && j.choices[0].message;
      const text = clean(msg && msg.content);
      return text ? { ok: true, text } : { ok: false, code: 0, msg: '返回是空的' };
    } catch (e) {
      return { ok: false, code: -1, msg: e && e.name === 'AbortError' ? '连接超时' : String((e && e.message) || e) };
    } finally { clearTimeout(timer); }
  }
  const keyBad = (r) => r.status === 401 || r.status === 403 || [1004, 2049].includes(r.code);
  const modelGone = (r) => r.code === 2069 || (r.status === 404 && /model/i.test(r.msg));
  // 这个 Key 能用的模型：问 MiniMax 要列表，从新到旧（MiniMax 会下线旧模型，不能写死）
  async function modelList(host, k) {
    try {
      const res = await fetchFn()(`${host}/v1/models`, { headers: { Authorization: `Bearer ${k}` } });
      const j = await res.json();
      const ids = (j && Array.isArray(j.data) ? j.data : []).sort((a, b) => (b.created || 0) - (a.created || 0)).map((m) => m.id).filter((id) => /^minimax/i.test(id));
      if (ids.length) return ids;
    } catch { }
    return ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3', DEFAULT_MODEL];
  }

  async function chat(messages, { maxTokens = 1200, temperature = 0.8, timeoutMs = 45000 } = {}) {
    const k = key();
    if (!k) return { ok: false, error: '还没有填 MiniMax API Key' };
    const hosts = st.host ? [st.host, ...HOSTS.filter((h) => h !== st.host)] : HOSTS;
    let last = null;
    for (const host of hosts) {
      let model = st.model || '';
      let r = model ? await call(host, k, { model, messages, max_tokens: maxTokens, temperature }, timeoutMs) : { ok: false, code: 2069, msg: '' };
      // 模型没了（或者还没选）：换这个 Key 能用的最新模型，记住
      if (!r.ok && modelGone(r)) {
        for (const m of (await modelList(host, k)).filter((x) => x !== model).slice(0, 6)) {
          r = await call(host, k, { model: m, messages, max_tokens: maxTokens, temperature }, timeoutMs);
          if (r.ok || !modelGone(r)) { if (r.ok || !keyBad(r)) { st.model = m; save(); } break; }
        }
      }
      if (r.ok) {
        if (st.host !== host) { st.host = host; save(); }
        return { ok: true, text: r.text };
      }
      last = r;
      if (!keyBad(r)) break; // 只有 Key 被拒才换另一个地址试（国内 Key 在国际地址会被拒，反过来也是）
    }
    return { ok: false, error: errText(last && last.code, last && last.msg) };
  }

  function setKey(k) {
    const v = String(k || '').trim();
    if (v) st.key = enc(v); else delete st.key;
    delete st.host;
    delete st.model; // 换了 Key：能用的模型重新找
    st.relief = null; // 换了 Key：休息时的话重新生成
    save();
    return status();
  }
  function status() {
    const k = key();
    return { hasKey: Boolean(k), masked: k ? `${k.slice(0, 4)}••••${k.slice(-4)}` : '', model: st.model || '', host: st.host || '' };
  }
  async function test() {
    const r = await chat([{ role: 'user', content: '只回复两个字：你好' }], { maxTokens: 800, temperature: 0.2, timeoutMs: 30000 });
    return r.ok ? { ok: true, text: r.text.slice(0, 40), model: st.model || '' } : r;
  }

  // ── 每日简报：每天一次，早上 6 点以后、人在电脑前（最近 2 分钟有操作）才写 ──
  function briefDue() {
    if (!hasKey()) return false;
    const now = new Date();
    if (now.getHours() < 6 || st.briefDay === ymd(now)) return false;
    try { if (powerMonitor && powerMonitor.getSystemIdleTime() > 120) return false; } catch { }
    return true;
  }
  // ctx：灵动岛给的今天的天气、日程、待办（都是本机已有的数据）
  // force：用户在灵动岛里点「现在来一份」，不管今天写没写过、几点
  async function brief(ctx, force = false) {
    if (!force && !briefDue()) return { ok: false, skip: true };
    if (!hasKey()) return { ok: false, error: '还没有填 MiniMax API Key' };
    st.briefDay = ymd(); // 先记上，失败了今天也不反复试（明天再来）
    save();
    const now = new Date();
    const facts = [
      `现在 ${now.getMonth() + 1}月${now.getDate()}日 ${['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()]} ${p2(now.getHours())}:${p2(now.getMinutes())}`,
      ctx && ctx.weather ? `天气：${ctx.weather}` : '天气：未知',
      ctx && ctx.events && ctx.events.length ? `今天的日程：${ctx.events.slice(0, 6).join('；')}` : '今天没有日程',
      ctx && ctx.todos && ctx.todos.length ? `今天要做 / 已过期的待办：${ctx.todos.slice(0, 6).join('；')}` : '今天没有到期的待办',
    ].join('\n');
    const r = await chat([
      { role: 'system', content: '你是 Mac 灵动岛里的小助手。用简体中文，口吻像贴心的朋友，不用敬语、不加表情符号、不用引号。' },
      { role: 'user', content: `根据下面的信息，写今天的简报：一到两句话，总共不超过 46 个字。先说天气要不要带伞或加衣，再点出最重要的一两件事。没有日程待办就说今天比较空。只输出简报本身。\n${facts}` },
    ], { maxTokens: 2000, temperature: 0.7 });
    if (!r.ok) return r;
    return { ok: true, text: r.text.replace(/\s+/g, ' ').slice(0, 80) };
  }

  // ── 休息时解乏：一天生成一批（轻松的一句话、30 秒小拉伸、护眼），用一句取一句，到时候不用等网络 ──
  let refilling = null;
  function refillRelief() {
    if (!hasKey() || refilling) return refilling;
    refilling = (async () => {
      const r = await chat([
        { role: 'system', content: '你是 Mac 灵动岛里的小助手。用简体中文，不加表情符号。' },
        { role: 'user', content: '写 10 句给刚专注完、开始休息的人看的话，每句不超过 26 个字。混合三类：轻松幽默的一句话、能在座位上做的 30 秒拉伸动作（说清楚怎么做）、护眼或喝水的小提醒。每句单独一行，不要编号、不要引号。' },
      ], { maxTokens: 3000, temperature: 0.95 });
      if (r.ok) {
        const lines = r.text.split(/\n+/).map((s) => s.replace(/^[\s\-•*\d.、)）]+/, '').replace(/["“”]/g, '').trim()).filter((s) => s.length >= 4 && s.length <= 40);
        if (lines.length) { st.relief = { day: ymd(), lines }; save(); }
      }
    })().finally(() => { refilling = null; });
    return refilling;
  }
  // 现在就来一句（灵动岛里点「来一句」）：有存货用存货，没有就现写
  async function reliefNow() {
    if (!hasKey()) return { ok: false, error: '还没有填 MiniMax API Key' };
    let line = reliefLine();
    if (!line) { await refillRelief(); line = reliefLine(); }
    return line ? { ok: true, text: line } : { ok: false, error: '没写出来，过一会儿再试' };
  }
  function reliefLine() {
    const r = st.relief;
    if (!r || r.day !== ymd() || !Array.isArray(r.lines) || r.lines.length < 2) refillRelief(); // 快用完 / 新的一天：后台补
    if (!r || !Array.isArray(r.lines) || !r.lines.length) return '';
    const line = r.lines.shift();
    save();
    return line;
  }

  return { setKey, status, test, chat, brief, briefDue, reliefLine, reliefNow, refillRelief };
}

module.exports = { create };
