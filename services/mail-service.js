// 灵动岛「邮件」：IMAP 收信 + 验证码识别。只读：不在服务器上改已读 / 删除，已读状态只记在本机。
// 账号（不含密码）存在 userData/mail/accounts.json；授权码用 safeStorage（Windows DPAPI）加密后单独存，页面拿不到。
// 不依赖第三方库：tls 直连 993，自己解析 IMAP 回应和 MIME（base64 / quoted-printable / GBK 等编码）。
const fs = require('fs');
const path = require('path');
const tls = require('tls');
const crypto = require('crypto');

const PROVIDERS = {
  qq: { name: 'QQ 邮箱', host: 'imap.qq.com', port: 993, help: 'QQ 邮箱网页版：账号与安全 → 安全设置 → POP3/IMAP/SMTP/Exchange/CardDAV/CalDAV 服务 → 开启服务，把生成的「授权码」填到下面' },
  163: { name: '网易 163', host: 'imap.163.com', port: 993, help: '在 163 邮箱 设置 → POP3/SMTP/IMAP 里开启 IMAP，用「授权码」登录' },
  126: { name: '网易 126', host: 'imap.126.com', port: 993, help: '在 126 邮箱 设置 → POP3/SMTP/IMAP 里开启 IMAP，用「授权码」登录' },
  exmail: { name: '腾讯企业邮', host: 'imap.exmail.qq.com', port: 993, help: '在企业邮箱 设置 → 客户端设置 里开启 IMAP，开了安全登录的要用「客户端专用密码」' },
  icloud: { name: 'iCloud', host: 'imap.mail.me.com', port: 993, help: '在 appleid.apple.com → 登录与安全 → App 专用密码 生成一个；用户名填 iCloud 邮箱' },
  gmail: { name: 'Gmail', host: 'imap.gmail.com', port: 993, help: 'Google 账号 → 安全性 → 两步验证打开后，搜「应用专用密码」生成一个填到下面。国内需要开代理软件的「系统代理」，会自动走代理' },
  custom: { name: '其他 IMAP', host: '', port: 993, help: '填邮箱服务商给的 IMAP 服务器（SSL 端口一般是 993）' },
};

// ───── IMAP 连接 ─────
// ---------- 代理：用系统代理（Clash、V2rayN 等开的「系统代理」）打通到 IMAP 服务器的 TCP 连接 ----------
// 支持 HTTP CONNECT 和 SOCKS5。代理是 Electron 按系统设置（含 PAC）算出来的
const net = require('net');
async function systemProxyFor(host, port) {
  try {
    const { session } = require('electron');
    const r = await session.defaultSession.resolveProxy(`https://${host}:${port}`);
    for (const part of String(r || '').split(';')) {
      const m = /^\s*(PROXY|HTTPS|SOCKS5|SOCKS)\s+([^\s:]+):(\d+)/i.exec(part);
      if (m) return { kind: /^SOCKS/i.test(m[1]) ? 'socks' : 'http', host: m[2], port: Number(m[3]) };
    }
  } catch { }
  return null;
}
function tunnel(px, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host: px.host, port: px.port });
    let done = false;
    const fail = (e) => { if (done) return; done = true; s.destroy(); reject(e instanceof Error ? e : new Error(String(e))); };
    const t = setTimeout(() => fail(new Error('代理连接超时')), timeoutMs);
    let buf = Buffer.alloc(0);
    let stage = 0;
    s.on('error', fail);
    s.on('close', () => fail(new Error('代理断开')));
    const ok = () => { if (done) return; done = true; clearTimeout(t); s.removeAllListeners('data'); s.removeAllListeners('close'); s.removeAllListeners('error'); resolve(s); };
    s.on('connect', () => {
      if (px.kind === 'http') s.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n\r\n`);
      else s.write(Buffer.from([5, 1, 0]));
    });
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (px.kind === 'http') {
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) return;
        if (/^HTTP\/1\.[01] 2\d\d/.test(buf.slice(0, i).toString('latin1'))) ok();
        else fail(new Error('代理拒绝：' + buf.slice(0, Math.min(i, 60)).toString('latin1')));
        return;
      }
      if (stage === 0) {
        if (buf.length < 2) return;
        if (buf[1] !== 0) return fail(new Error('SOCKS 代理要求认证'));
        buf = buf.slice(2); stage = 1;
        const h = Buffer.from(host);
        s.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
        return;
      }
      if (buf.length < 2) return;
      if (buf[1] !== 0) return fail(new Error('SOCKS 代理连接失败'));
      // 回应长度不定，后面不会再有数据，收到就算通
      ok();
    });
  });
}
// 国内邮箱直连；其他（Gmail、Outlook…）先走系统代理，代理不通再直连
const DOMESTIC = /(qq\.com|163\.com|126\.com|yeah\.net|sina\.com|sohu\.com|aliyun\.com|139\.com|189\.cn|wo\.cn|feishu\.cn|larksuite)$/i;

class Imap {
  constructor(host, port) {
    this.host = host;
    this.port = port || 993;
    this.buf = Buffer.alloc(0);
    this.tag = 0;
    this.waiter = null;
    this.untagged = [];
    this.closed = false;
  }
  connect(timeoutMs = 15000, raw = null) {
    return new Promise((resolve, reject) => {
      const sni = require('net').isIP(this.host) ? {} : { servername: this.host };
      // raw：已经通过代理打通的 TCP 连接（Gmail 在国内要走代理）
      const sock = raw ? tls.connect({ socket: raw, ...sni }) : tls.connect({ host: this.host, port: this.port, ...sni, timeout: timeoutMs });
      this.sock = sock;
      let greeted = false;
      const fail = (e) => { if (!greeted) { greeted = true; reject(e); } else this.failAll(e); };
      sock.setTimeout(timeoutMs, () => { fail(new Error('连接超时')); sock.destroy(); });
      sock.on('error', (e) => fail(e));
      sock.on('close', () => { this.closed = true; fail(new Error('连接断开')); });
      sock.on('data', (d) => {
        this.buf = Buffer.concat([this.buf, d]);
        if (!greeted) {
          const i = this.buf.indexOf('\r\n');
          if (i < 0) return;
          const line = this.buf.slice(0, i).toString('utf8');
          this.buf = this.buf.slice(i + 2);
          greeted = true;
          sock.setTimeout(0); // cmd() 各自带独立超时，避免 15s 连接超时杀掉 60s 的 UID FETCH
          if (/^\* (OK|PREAUTH)/i.test(line)) resolve(); else { sock.destroy(); reject(new Error(line.slice(0, 120))); }
          return;
        }
        this.pump();
      });
    });
  }
  failAll(e) {
    const w = this.waiter;
    this.waiter = null;
    if (w) w.reject(e);
  }
  // 读出完整的一条回应（带 {n} 字面量的要把后面 n 个字节一起读完）
  pump() {
    for (;;) {
      let pos = 0;
      const parts = [];
      const lits = [];
      let done = false;
      for (;;) {
        const i = this.buf.indexOf('\r\n', pos);
        if (i < 0) return;
        const line = this.buf.slice(pos, i).toString('utf8');
        const m = /\{(\d+)\}$/.exec(line);
        if (m) {
          const n = Number(m[1]);
          if (this.buf.length < i + 2 + n) return; // 字面量还没收全
          parts.push(line);
          lits.push(this.buf.slice(i + 2, i + 2 + n));
          pos = i + 2 + n;
          continue;
        }
        parts.push(line);
        pos = i + 2;
        done = true;
        break;
      }
      if (!done) return;
      this.buf = this.buf.slice(pos);
      const text = parts.join('\u0000');
      this.onResponse(text, lits);
    }
  }
  onResponse(text, lits) {
    const w = this.waiter;
    if (w && text.startsWith(`${w.tag} `)) {
      this.waiter = null;
      const ok = /^\S+ OK/i.test(text);
      const res = { ok, text, untagged: this.untagged };
      this.untagged = [];
      if (ok) w.resolve(res); else w.reject(new Error(text.replace(/^\S+ (NO|BAD) ?/i, '').slice(0, 200) || '服务器拒绝'));
      return;
    }
    if (text.startsWith('+')) return; // 续行（我们不用 IDLE / 分段发送）
    this.untagged.push({ text, lits });
  }
  cmd(body, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error('连接已断开'));
    const tag = `A${++this.tag}`;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { if (this.waiter && this.waiter.tag === tag) { this.waiter = null; reject(new Error('服务器响应超时')); } }, timeoutMs);
      this.waiter = { tag, resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } };
      this.untagged = [];
      this.sock.write(`${tag} ${body}\r\n`);
    });
  }
  close() {
    try { this.sock.write(`A${++this.tag} LOGOUT\r\n`); } catch { }
    setTimeout(() => { try { this.sock.destroy(); } catch { } }, 300);
  }
}
const q = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// ───── MIME 解析 ─────
function decodeBytes(buf, charset) {
  let cs = String(charset || 'utf-8').toLowerCase().replace(/^["']|["']$/g, '');
  if (cs === 'gb2312' || cs === 'x-gbk' || cs === 'cp936') cs = 'gbk';
  if (cs === 'ks_c_5601-1987') cs = 'euc-kr';
  try { return new TextDecoder(cs).decode(buf); } catch { return buf.toString('utf8'); }
}
function qpDecode(s) {
  const bytes = [];
  const str = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(str.substr(i + 1, 2))) { bytes.push(parseInt(str.substr(i + 1, 2), 16)); i += 2; }
    else { const b = Buffer.from(c, 'utf8'); for (const x of b) bytes.push(x); }
  }
  return Buffer.from(bytes);
}
function decodeWords(s) {
  return String(s || '').replace(/(=\?[^?]+\?[bBqQ]\?[^?]*\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_, cs, enc, data) => {
    try {
      const buf = enc.toUpperCase() === 'B' ? Buffer.from(data, 'base64') : qpDecode(data.replace(/_/g, ' '));
      return decodeBytes(buf, cs);
    } catch { return data; }
  });
}
function parseHeaders(raw) {
  const h = {};
  const lines = raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/);
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i <= 0) continue;
    const k = l.slice(0, i).trim().toLowerCase();
    if (!(k in h)) h[k] = l.slice(i + 1).trim();
  }
  return h;
}
function param(v, name) {
  const m = new RegExp(`${name}\\*?=\\s*("([^"]*)"|[^;\\s]+)`, 'i').exec(v || '');
  if (!m) return '';
  return (m[2] != null ? m[2] : m[1]).replace(/^utf-8''/i, '');
}
function splitMsg(buf) {
  let i = buf.indexOf('\r\n\r\n');
  let sep = 4;
  if (i < 0) { i = buf.indexOf('\n\n'); sep = 2; }
  if (i < 0) return { head: buf.toString('latin1'), body: Buffer.alloc(0) };
  return { head: buf.slice(0, i).toString('latin1'), body: buf.slice(i + sep) };
}
function safeCp(n, orig) {
  return Number.isInteger(n) && n >= 0 && n <= 0x10ffff ? String.fromCodePoint(n) : orig;
}
function htmlToText(html) {
  return String(html)
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (m, n) => safeCp(Number(n), m)).replace(/&#x([0-9a-f]+);/gi, (m, n) => safeCp(parseInt(n, 16), m))
    .replace(/&amp;/gi, '&')
    .replace(/[ \t\u00a0]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
}
// 取正文：优先 text/plain，其次 text/html 转文字
function bodyText(buf, depth = 0) {
  const { head, body } = splitMsg(buf);
  const h = parseHeaders(head);
  const ct = h['content-type'] || 'text/plain';
  const type = ct.split(';')[0].trim().toLowerCase();
  if (type.startsWith('multipart/') && depth < 6) {
    const b = param(ct, 'boundary');
    if (!b) return { plain: '', html: '' };
    const parts = body.toString('latin1').split(`--${b}`).slice(1).filter((p) => !p.startsWith('--'));
    let plain = '', html = '';
    for (const p of parts) {
      const r = bodyText(Buffer.from(p.replace(/^\r?\n/, ''), 'latin1'), depth + 1);
      if (!plain && r.plain) plain = r.plain;
      if (!html && r.html) html = r.html;
      if (plain && html) break;
    }
    return { plain, html };
  }
  if (!type.startsWith('text/')) return { plain: '', html: '' };
  const enc = (h['content-transfer-encoding'] || '').toLowerCase();
  let raw = body;
  if (enc === 'base64') raw = Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  else if (enc === 'quoted-printable') raw = qpDecode(body.toString('latin1'));
  const text = decodeBytes(raw, param(ct, 'charset') || 'utf-8');
  return type === 'text/html' ? { plain: '', html: text } : { plain: text, html: '' };
}
function parseAddr(v) {
  const s = decodeWords(v || '');
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(s);
  if (m) return { name: m[1].trim() || m[2], addr: m[2].trim() };
  return { name: s.trim(), addr: s.trim() };
}
function parseMessage(buf) {
  const { head } = splitMsg(buf);
  const h = parseHeaders(head);
  const { plain, html } = bodyText(buf);
  let text = plain && plain.trim() ? plain : htmlToText(html);
  text = text.replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').trim();
  return {
    from: parseAddr(h.from),
    subject: decodeWords(h.subject || '').replace(/\s+/g, ' ').trim(),
    date: Date.parse(h.date || '') || 0,
    text: text.slice(0, 20000),
  };
}

// ───── 验证码识别 ─────
const CODE_V = 2; // 识别规则的版本
const CODE_KW = /(验证码|校验码|动态码|动态密码|确认码|安全码|登录码|验证代码|驗證碼|驗證碼|認證碼|verification code|verify code|security code|confirmation code|one[- ]time (?:pass)?code|one[- ]time password|\bOTP\b|passcode|login code|sign[- ]in code|authentication code|auth code|guard code|steam guard|your code|code is|code:|코드|認証コード|確認コード)/i;
function findCode(subject, text) {
  const s = `${subject || ''}\n${text || ''}`.slice(0, 8000);
  // 关键词可能出现好几次（标题一次、正文一次）：每个候选看离它最近的那一个
  const kws = [];
  const kre = new RegExp(CODE_KW.source, 'gi');
  let k;
  while ((k = kre.exec(s)) && kws.length < 40) kws.push({ at: k.index, end: k.index + k[0].length });
  if (!kws.length) return '';
  const cands = [];
  // 前面可以是冒号（「验证码:123456」），但不能是网址、邮箱、编号里的一段
  const re = /(?<![A-Za-z0-9\-_.@/#])([A-Z0-9]{4,8}|\d{3}[ -]\d{3})(?![A-Za-z0-9\-_@/]|\.\d|:\d)/g;
  let m;
  while ((m = re.exec(s))) {
    const c = m[1].replace(/[ -]/g, '');
    const digits = (c.match(/\d/g) || []).length;
    if (digits < 2) continue; // 全是字母：多半是单词
    if (!/^\d+$/.test(c) && /^[A-Z]{2,}\d{1,2}$/.test(c)) continue; // CYBER26 这类促销码
    if (/^(19|20)\d{2}$/.test(c)) continue; // 年份
    if (/^\d+$/.test(c) && c.length < 4) continue;
    if (m.index > 0 && s[m.index - 1] === ':' && /\d$/.test(s.slice(Math.max(0, m.index - 3), m.index - 1))) continue; // 14:30 这类时间
    // 和最近的关键词的距离：关键词之后 0~240 个字最好，之前 80 个字以内也算；纯数字优先
    let best = Infinity;
    for (const kw of kws) {
      const d = m.index - kw.end;
      const sc = d >= 0 ? (d <= 240 ? d : 1000 + d) : (kw.at - m.index - m[0].length <= 80 ? 300 + (kw.at - m.index) : 2000);
      if (sc < best) best = sc;
    }
    if (!/^\d+$/.test(c)) best += 40;
    cands.push({ c, score: best });
  }
  cands.sort((a, b) => a.score - b.score);
  return cands.length && cands[0].score < 1000 ? cands[0].c : '';
}
// 标题一看就是验证码邮件（有的只给链接不给数字，「验证码」标签里也要有它）
const CODE_SUBJECT = /(验证码|校验码|动态码|动态密码|确认码|安全码|登录码|验证代码|驗證碼|認證碼|身份验证|登录验证|verification|verify your|security code|confirmation code|one[- ]time|\bOTP\b|passcode|login code|sign[- ]in code|authentication code|2fa|two[- ]factor|steam guard|認証コード|確認コード)/i;

// ───── 服务 ─────
function create({ app, safeStorage, send }) {
  const dir = path.join(app.getPath('userData'), 'mail');
  const accFile = path.join(dir, 'accounts.json');
  const secFile = path.join(dir, 'secrets.json');
  const boxFile = path.join(dir, 'inbox.json');
  const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
  const writeJson = (f, v) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(v)); fs.renameSync(`${f}.tmp`, f); } catch { } };
  let accounts = readJson(accFile, []);
  let secrets = readJson(secFile, {});
  let box = readJson(boxFile, {}); // accId -> { uidValidity, lastUid, mails: [...] }
  const status = {}; // accId -> { busy, error, at }
  let timer = null;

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
  function pub(a) {
    const st = status[a.id] || {};
    return { id: a.id, provider: a.provider, email: a.email, host: a.host, port: a.port, onlyCodes: a.onlyCodes !== false, color: a.color || '', busy: Boolean(st.busy), error: st.error || '', checkedAt: st.at || 0 };
  }
  function mailPub(m, accId) {
    // 识别规则会改进：没认出码的旧邮件按现在的规则再认一次（只算一次，记在 codeV 上）
    if (!m.code && m.codeV !== CODE_V && m.text) { m.code = findCode(m.subject, m.text); m.codeV = CODE_V; }
    const isCode = Boolean(m.code) || CODE_SUBJECT.test(m.subject || '');
    return { id: m.id, acc: accId, from: m.from, subject: m.subject, date: m.date, snippet: m.snippet, code: m.code, isCode, read: Boolean(m.read) };
  }
  function list() {
    const out = [];
    for (const a of accounts) for (const m of ((box[a.id] || {}).mails || [])) out.push(mailPub(m, a.id));
    out.sort((x, y) => y.date - x.date);
    return { accounts: accounts.map(pub), mails: out.slice(0, 120) };
  }
  function push() { send('hub-mail', list()); }

  async function open(a) {
    const port = a.port || 993;
    const px = DOMESTIC.test(a.host) ? null : await systemProxyFor(a.host, port);
    if (px) {
      const c = new Imap(a.host, port);
      try {
        const raw = await tunnel(px, a.host, port, 12000);
        await c.connect(20000, raw);
        return c;
      } catch (e) {
        c.close();
        try { const c2 = new Imap(a.host, port); await c2.connect(); return c2; } catch { throw new Error(`连接超时（已经试过系统代理 ${px.host}:${px.port}：${e.message}）`); }
      }
    }
    const c = new Imap(a.host, port);
    try { await c.connect(); } catch (e) {
      if (/超时|ETIMEDOUT|ECONNRESET|ECONNREFUSED/i.test(e.message) && !DOMESTIC.test(a.host)) throw new Error('连接超时：这个邮箱在国内要翻墙。打开代理软件的「系统代理」后会自动走代理');
      throw e;
    }
    return c;
  }
  async function session(a, pass, fn) {
    const c = await open(a);
    try {
      // 网易邮箱要先报客户端身份，不然 SELECT 会被拒（Unsafe Login）
      if (/163\.com|126\.com|yeah\.net/i.test(a.host)) await c.cmd('ID ("name" "MacGlass" "version" "1.0" "vendor" "MacGlass")').catch(() => { });
      await c.cmd(`LOGIN ${q(a.user || a.email)} ${q(pass)}`);
      return await fn(c);
    } finally { c.close(); }
  }
  async function fetchNew(a) {
    const pass = dec(secrets[a.id]);
    if (!pass) throw new Error('缺少授权码');
    return session(a, pass, async (c) => {
      const sel = await c.cmd('SELECT "INBOX"');
      let uidValidity = 0;
      for (const u of sel.untagged) { const m = /UIDVALIDITY (\d+)/i.exec(u.text); if (m) uidValidity = Number(m[1]); }
      const st = box[a.id] || { uidValidity, lastUid: 0, mails: [] };
      if (st.uidValidity !== uidValidity) { st.uidValidity = uidValidity; st.lastUid = 0; st.mails = []; }
      const since = new Date(Date.now() - (st.lastUid ? 3 : 7) * 86400000);
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][since.getMonth()];
      const sr = await c.cmd(`UID SEARCH SINCE ${since.getDate()}-${mon}-${since.getFullYear()}`);
      let uids = [];
      for (const u of sr.untagged) if (/^\* SEARCH/i.test(u.text)) uids = uids.concat(u.text.replace(/^\* SEARCH/i, '').trim().split(/\s+/).filter(Boolean).map(Number));
      const fresh = uids.filter((x) => x > st.lastUid).sort((x, y) => x - y).slice(-25);
      const added = [];
      if (fresh.length) {
        const fr = await c.cmd(`UID FETCH ${fresh.join(',')} (UID FLAGS BODY.PEEK[]<0.80000>)`, 60000);
        for (const u of fr.untagged) {
          if (!/FETCH/i.test(u.text) || !u.lits.length) continue;
          const um = /UID (\d+)/i.exec(u.text);
          if (!um) continue;
          const uid = Number(um[1]);
          let msg;
          try { msg = parseMessage(u.lits[u.lits.length - 1]); } catch { continue; }
          const code = findCode(msg.subject, msg.text);
          const seen = /\\Seen/i.test(u.text);
          const m = {
            id: `${a.id}:${uidValidity}:${uid}`, uid, from: msg.from, subject: msg.subject || '（无主题）', date: msg.date || Date.now(),
            snippet: msg.text.replace(/\s+/g, ' ').slice(0, 140), text: msg.text, code, read: seen,
          };
          st.mails = st.mails.filter((x) => x.uid !== uid);
          st.mails.push(m);
          if (!seen && st.lastUid) added.push(m); // 第一次连上时已有的信不提醒
        }
        st.lastUid = Math.max(st.lastUid, ...fresh);
      }
      if (!accounts.some((x) => x.id === a.id)) return []; // 同步期间账号已被删除
      st.mails.sort((x, y) => y.date - x.date);
      st.mails = st.mails.slice(0, 60);
      box[a.id] = st;
      writeJson(boxFile, box);
      return added;
    });
  }
  async function checkOne(a) {
    const st = (status[a.id] = status[a.id] || {});
    if (st.busy) return;
    st.busy = true;
    try {
      const added = await fetchNew(a);
      st.error = '';
      for (const m of added) {
        if (a.onlyCodes !== false && !m.code) continue;
        send('hub-mail-new', { ...mailPub(m, a.id), email: a.email });
      }
    } catch (e) {
      st.error = String((e && e.message) || e).slice(0, 160);
    } finally {
      st.busy = false;
      st.at = Date.now();
      push();
    }
  }
  async function checkAll() { for (const a of accounts) await checkOne(a); }
  function start() {
    if (timer) return;
    timer = setInterval(() => { checkAll().catch(() => { }); }, 60 * 1000);
    setTimeout(() => { checkAll().catch(() => { }); }, 8000);
  }
  // 添加账号：先真的登录一次，通过了才保存
  async function add(cfg) {
    const pv = PROVIDERS[cfg.provider] || PROVIDERS.custom;
    const a = {
      id: crypto.randomBytes(4).toString('hex'), provider: cfg.provider in PROVIDERS ? cfg.provider : 'custom',
      email: String(cfg.email || '').trim(), user: String(cfg.user || cfg.email || '').trim(),
      host: String(cfg.host || pv.host).trim(), port: Number(cfg.port) || pv.port || 993, onlyCodes: cfg.onlyCodes !== false,
    };
    const pass = String(cfg.pass || '');
    if (!a.email || !a.host || !pass) return { ok: false, error: '邮箱、服务器和授权码都要填' };
    if (accounts.some((x) => x.email.toLowerCase() === a.email.toLowerCase())) return { ok: false, error: '这个邮箱已经添加过了' };
    try {
      await session(a, pass, async (c) => { await c.cmd('SELECT "INBOX"'); });
    } catch (e) {
      return { ok: false, error: `登录失败：${String((e && e.message) || e).slice(0, 120)}` };
    }
    secrets[a.id] = enc(pass);
    accounts.push(a);
    writeJson(secFile, secrets);
    writeJson(accFile, accounts);
    start();
    checkOne(a).catch(() => { });
    return { ok: true, account: pub(a) };
  }
  function remove(id) {
    accounts = accounts.filter((a) => a.id !== id);
    delete secrets[id];
    delete box[id];
    writeJson(accFile, accounts);
    writeJson(secFile, secrets);
    writeJson(boxFile, box);
    push();
    return true;
  }
  function setOpt(id, patch) {
    const a = accounts.find((x) => x.id === id);
    if (!a) return false;
    if (patch && 'onlyCodes' in patch) a.onlyCodes = Boolean(patch.onlyCodes);
    writeJson(accFile, accounts);
    push();
    return true;
  }
  function body(id) {
    for (const a of accounts) {
      const m = ((box[a.id] || {}).mails || []).find((x) => x.id === id);
      if (m) {
        if (!m.read) { m.read = true; writeJson(boxFile, box); push(); }
        return { ...mailPub(m, a.id), text: m.text, email: a.email };
      }
    }
    return null;
  }
  function markAll() {
    for (const a of accounts) for (const m of ((box[a.id] || {}).mails || [])) m.read = true;
    writeJson(boxFile, box);
    push();
    return true;
  }
  if (accounts.length) start();
  return {
    providers: () => Object.entries(PROVIDERS).map(([k, v]) => ({ key: k, ...v })),
    list, add, remove, setOpt, body, markAll,
    refresh: () => { checkAll().catch(() => { }); return true; },
  };
}

module.exports = { create, parseMessage, findCode, decodeWords };
