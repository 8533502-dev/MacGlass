// 灵动岛 AI（用户自己的 API Key，MiniMax / DeepSeek / 通义千问 / Kimi / 智谱 / 豆包 / 硅基流动 / OpenAI / 自定义）：每日简报、休息时解乏。
// Key 用系统加密（safeStorage）存在本机 userData/ai-assist.json，不上传别处；只发给用户选的服务商。
// 接口：OpenAI 兼容的 /chat/completions。MiniMax 国内 api.minimaxi.com、国际 api.minimax.io（国内的 Key 在国际地址报错就换着试，记住能用的那个）。
const fs = require('fs');
const path = require('path');

// 各家服务商（都是 OpenAI 兼容的 /chat/completions）。base 是到 /v1（或对应版本）为止的地址；
// model 是默认模型（留空 = 问服务商要模型列表自己挑）；用户也可以自己填模型名、自定义地址（别的厂家、自建的中转）
const PROVIDERS = {
  minimax: { name: 'MiniMax', bases: ['https://api.minimaxi.com/v1', 'https://api.minimax.io/v1'], model: '', pick: /^minimax/i, fallback: ['MiniMax-M4', 'MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M2.7'], keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key' },
  deepseek: { name: 'DeepSeek', bases: ['https://api.deepseek.com/v1'], model: 'deepseek-chat', keyUrl: 'https://platform.deepseek.com/api_keys' },
  qwen: { name: '通义千问', bases: ['https://dashscope.aliyuncs.com/compatible-mode/v1'], model: 'qwen-plus', keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1' },
  kimi: { name: 'Kimi', bases: ['https://api.moonshot.cn/v1'], model: '', pick: /^(kimi|moonshot)/i, keyUrl: 'https://platform.moonshot.cn/console/api-keys' },
  zhipu: { name: '智谱 GLM', bases: ['https://open.bigmodel.cn/api/paas/v4'], model: 'glm-4-flash', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys' },
  doubao: { name: '豆包（火山方舟）', bases: ['https://ark.cn-beijing.volces.com/api/v3'], model: '', needModel: true, keyUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey' },
  siliconflow: { name: '硅基流动', bases: ['https://api.siliconflow.cn/v1'], model: 'deepseek-ai/DeepSeek-V3', keyUrl: 'https://cloud.siliconflow.cn/account/ak' },
  openai: { name: 'OpenAI', bases: ['https://api.openai.com/v1'], model: '', pick: /^(gpt|o\d|chatgpt)/i, keyUrl: 'https://platform.openai.com/api-keys' },
  custom: { name: '自定义（OpenAI 兼容）', bases: [], model: '', needBase: true },
};
const p2 = (n) => String(n).padStart(2, '0');
// MiniMax 的错误码 → 看得懂、知道怎么办的中文；别家按 HTTP 状态码说
const ERR_TEXT = {
  1002: '请求太频繁，过一会儿再试',
  1004: 'Key 不对，{n} 不认这个 Key（检查有没有复制完整）',
  1008: '{n} 账户余额不足，去开放平台充值',
  1013: '{n} 服务暂时出错，过一会儿再试',
  1027: '内容被 {n} 拦下了',
  2013: '请求参数不对（可能是模型名不可用）',
  2049: 'Key 不对，{n} 不认这个 Key（检查有没有复制完整）',
  2069: '这个 Key 没有能用的模型（去开放平台看看套餐）',
  [-1]: '连不上 {n}（检查网络、接口地址）',
};
function errText(code, msg, name) {
  let t = ERR_TEXT[code];
  if (!t) {
    if (code === 401 || code === 403) t = ERR_TEXT[1004];
    else if (code === 402) t = ERR_TEXT[1008];
    else if (code === 429) t = /quota|balance|余额|insufficient/i.test(String(msg)) ? ERR_TEXT[1008] : ERR_TEXT[1002];
    else if (code === 404) t = '接口地址或模型名不对（{n} 找不到）';
    else if (code >= 500) t = ERR_TEXT[1013];
  }
  return (t || String(msg || '未知错误')).replace(/\{n\}/g, name || 'AI 服务');
}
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
  // 老版本只有 MiniMax：st.key → st.keys.minimax
  if (st.key && !st.keys) { st.keys = { minimax: st.key }; st.provider = 'minimax'; delete st.key; save(); }
  if (!st.keys) st.keys = {};
  const prov = () => (PROVIDERS[st.provider] ? st.provider : 'minimax');
  const P = () => PROVIDERS[prov()];
  const pname = () => P().name;
  const key = () => dec(st.keys[prov()]);
  const hasKey = () => Boolean(key()) && !(P().needBase && !st.base);
  const bases = () => {
    if (prov() === 'custom' || (st.base && st.baseFor === prov())) return [String(st.base || '').replace(/\/+$/, '')].filter(Boolean);
    const list = P().bases;
    return st.host && list.includes(st.host) ? [st.host, ...list.filter((h) => h !== st.host)] : list;
  };

  // 去掉模型的思考过程（<think>…</think>）
  const clean = (t) => String(t || '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^<think>[\s\S]*$/i, '').trim();

  const fetchFn = () => (net && net.fetch ? net.fetch : fetch);
  async function call(host, k, body, timeoutMs) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchFn()(`${host}/chat/completions`, {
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
  // 这个 Key 能用的模型：问服务商要列表，从新到旧（会下线旧模型，不能写死）；只要聊天模型
  async function modelList(host, k) {
    const pick = P().pick;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const res = await fetchFn()(`${host}/models`, { headers: { Authorization: `Bearer ${k}` }, signal: ctl.signal });
      const j = await res.json();
      const ids = (j && Array.isArray(j.data) ? j.data : []).sort((a, b) => (b.created || 0) - (a.created || 0)).map((m) => String(m.id || ''))
        .filter((id) => id && !/embed|whisper|tts|audio|image|dall|rerank|moderation|vision-only|realtime|transcribe|search/i.test(id))
        .filter((id) => !pick || pick.test(id));
      if (ids.length) return ids;
    } catch { } finally { clearTimeout(timer); }
    return P().fallback || [];
  }

  async function chat(messages, { maxTokens = 1200, temperature = 0.8, timeoutMs = 45000 } = {}) {
    const k = key();
    if (!k) return { ok: false, error: `还没有填 ${pname()} 的 API Key` };
    const hosts = bases();
    if (!hosts.length) return { ok: false, error: '还没有填接口地址' };
    const fixed = Boolean(st.userModel); // 用户自己填了模型名：只用它，不自己换
    let last = null;
    for (const host of hosts) {
      let model = st.userModel || st.model || P().model || '';
      let r = model ? await call(host, k, { model, messages, max_tokens: maxTokens, temperature }, timeoutMs) : { ok: false, code: 2069, msg: '' };
      // 模型没了（或者还没选）：换这个 Key 能用的最新模型，记住
      if (!r.ok && !fixed && (modelGone(r) || (r.status === 404 || r.status === 400) && /model/i.test(r.msg) || !model)) {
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
    return { ok: false, error: errText(last && last.code, last && last.msg, pname()) };
  }

  function setKey(k) {
    const v = String(k || '').trim();
    if (v) st.keys[prov()] = enc(v); else delete st.keys[prov()];
    delete st.host;
    delete st.model; // 换了 Key：能用的模型重新找
    st.relief = null; // 换了 Key：休息时的话重新生成
    save();
    return status();
  }
  // 换服务商 / 改接口地址 / 模型名（每家的 Key 分开存，换回来不用重填）
  function config(c = {}) {
    if (c.provider && PROVIDERS[c.provider] && c.provider !== st.provider) {
      st.provider = c.provider;
      delete st.host; delete st.model; delete st.userModel; st.relief = null;
      if (st.baseFor !== c.provider) { delete st.base; delete st.baseFor; }
    }
    if (typeof c.base === 'string') {
      const b = c.base.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
      if (b && !/^https?:\/\//i.test(b)) return { ...status(), error: '接口地址要以 http:// 或 https:// 开头' };
      if (b) { st.base = b; st.baseFor = prov(); } else { delete st.base; delete st.baseFor; }
      delete st.host; delete st.model;
    }
    if (typeof c.model === 'string') {
      const m = c.model.trim();
      if (m) st.userModel = m; else delete st.userModel;
      delete st.model;
    }
    save();
    return status();
  }
  function status() {
    const k = key();
    const p = P();
    return {
      hasKey: Boolean(k), masked: k ? `${k.slice(0, 4)}••••${k.slice(-4)}` : '',
      provider: prov(), name: p.name, keyUrl: p.keyUrl || '', needModel: Boolean(p.needModel), needBase: Boolean(p.needBase),
      defaultModel: p.model || '', defaultBase: (p.bases || [])[0] || '',
      model: st.userModel || st.model || '', userModel: st.userModel || '', base: st.baseFor === prov() ? st.base || '' : '', host: st.host || '',
      providers: Object.entries(PROVIDERS).map(([id, v]) => ({ id, name: v.name, has: Boolean(dec(st.keys[id])) })),
    };
  }
  async function test() {
    const r = await chat([{ role: 'user', content: '只回复两个字：你好' }], { maxTokens: 800, temperature: 0.2, timeoutMs: 30000 });
    return r.ok ? { ok: true, text: r.text.slice(0, 40), model: st.userModel || st.model || P().model || '' } : r;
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
    if (!hasKey()) return { ok: false, error: `还没有填 ${pname()} 的 API Key` };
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
    if (!hasKey()) return { ok: false, error: `还没有填 ${pname()} 的 API Key` };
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

  return { setKey, config, status, test, chat, brief, briefDue, reliefLine, reliefNow, refillRelief };
}

module.exports = { create };
