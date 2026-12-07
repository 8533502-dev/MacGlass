// 滚动歌词：QQ 音乐、网易云（国内能直接连，中文歌全）同时查，都没有再查 LRCLIB（国外，国内常连不上）。
// 只发歌名和歌手去搜，不带任何用户信息。找到的缓存起来；没找到的 10 分钟内不再查。
const https = require('https');

const lyricsCache = new Map(); // key -> { lines, at }
const MISS_TTL = 10 * 60 * 1000;

function fetchJson(url, headers = {}, timeout = 3500) {
  return new Promise((resolve) => {
    let req;
    try {
      req = https.get(url, { timeout, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MacGlass', ...headers } }, (res) => {
        res.on('error', () => resolve(null));
        if (res.statusCode !== 200) { res.resume(); return resolve(null); }
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { data += c; if (data.length > 1024 * 1024) { resolve(null); req.destroy(); } });
        res.on('end', () => { try { resolve(JSON.parse(data)); } catch { resolve(null); } });
      });
    } catch { return resolve(null); }
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

const decodeEntities = (s) => String(s || '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// 开头的「词：」「曲：」「编曲：」这类署名不算歌词
const CREDIT_RE = /^[^：:]{1,12}[：:]\s*\S/;
function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = [];
  const tagRe = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of lrcText.split(/\r?\n/)) {
    const tags = [];
    let m;
    let last = 0;
    tagRe.lastIndex = 0;
    while ((m = tagRe.exec(raw)) && m.index === last) {
      const ms = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      tags.push((parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000 + ms);
      last = tagRe.lastIndex;
    }
    if (!tags.length) continue;
    const text = raw.slice(last).trim();
    if (!text) continue;
    for (const t of tags) lines.push({ timeMs: t, text });
  }
  lines.sort((a, b) => a.timeMs - b.timeMs);
  // 只去掉最前面一段的署名（歌词里正常的冒号不动）
  let i = 0;
  while (i < lines.length && i < 16 && CREDIT_RE.test(lines[i].text) && lines[i].timeMs < 40000) i++;
  return lines.slice(i);
}

// 比较歌名 / 歌手：去掉括号里的东西（（DJ版）、(Live)、（王悠然））、空格、大小写
const norm = (s) => String(s || '').toLowerCase().replace(/[(（\[【][^)）\]】]*[)）\]】]/g, '').replace(/[\s·・\-_'"“”‘’!！?？,，.。]/g, '');
const artistsOf = (s) => String(s || '').split(/[\/、&,，;；]|\s+feat\.?\s+|\s+ft\.?\s+/i).map(norm).filter(Boolean);
function score(name, singers, title, artist) {
  const n = norm(name), t = norm(title);
  if (!n || !t) return -1;
  let sc = n === t ? 10 : (n.startsWith(t) || t.startsWith(n)) ? 4 : -1;
  if (sc < 0) return -1;
  if (/伴奏|instrumental|karaoke|纯音乐/i.test(name) && !/伴奏|instrumental|karaoke|纯音乐/i.test(title)) sc -= 8;
  const want = artistsOf(artist);
  const have = artistsOf(singers).concat([norm(singers)]);
  // 歌手对得上加分；原名里带括号的（葱香科学家（王悠然））两种都认
  const rawWant = String(artist || '').toLowerCase().replace(/\s/g, '');
  if (want.length && (want.some((a) => have.some((b) => b && (a.includes(b) || b.includes(a)))) || have.some((b) => b && rawWant.includes(b)))) sc += 6;
  else if (want.length) sc -= 3;
  return sc;
}

async function fromQQ(title, artist) {
  const key = encodeURIComponent(`${title} ${String(artist || '').replace(/[(（][^)）]*[)）]/g, '')}`.trim());
  const ref = { Referer: 'https://y.qq.com/' };
  const r = await fetchJson(`https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key=${key}`, ref);
  const items = (r && r.data && r.data.song && r.data.song.itemlist) || [];
  const best = items.map((s) => ({ s, sc: score(s.name, s.singer, title, artist) })).filter((x) => x.sc >= 4).sort((a, b) => b.sc - a.sc)[0];
  if (!best) return null;
  const l = await fetchJson(`https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(best.s.mid)}&format=json&nobase64=1&g_tk=5381`, ref);
  const lines = parseLrc(decodeEntities(l && l.lyric));
  return lines.length ? { lines, sc: best.sc } : null;
}

async function fromNetease(title, artist) {
  const q = encodeURIComponent(`${title} ${String(artist || '').replace(/[(（][^)）]*[)）]/g, '')}`.trim());
  const ref = { Referer: 'https://music.163.com/' };
  const r = await fetchJson(`https://music.163.com/api/search/get/web?s=${q}&type=1&limit=10`, ref);
  const songs = (r && r.result && r.result.songs) || [];
  const best = songs.map((s) => ({ s, sc: score(s.name, (s.artists || []).map((a) => a.name).join('/'), title, artist) })).filter((x) => x.sc >= 4).sort((a, b) => b.sc - a.sc)[0];
  if (!best) return null;
  const l = await fetchJson(`https://music.163.com/api/song/lyric?id=${best.s.id}&lv=1&kv=1&tv=-1`, ref);
  const lines = parseLrc(l && l.lrc && l.lrc.lyric);
  return lines.length ? { lines, sc: best.sc } : null;
}

async function fromLrclib(title, artist) {
  const q = encodeURIComponent(artist ? `${title} ${artist}` : title);
  const res = await fetchJson(`https://lrclib.net/api/search?q=${q}`);
  if (!Array.isArray(res) || !res.length) return null;
  const withSynced = res.find((item) => item && item.syncedLyrics) || res[0];
  if (withSynced && withSynced.syncedLyrics) {
    const lines = parseLrc(withSynced.syncedLyrics);
    return lines.length ? { lines, sc: 1 } : null;
  }
  return null; // 没有时间轴的纯文本歌词对不上进度，不用
}

async function getLyricsForTrack(title, artist = '') {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();
  if (!cleanTitle) return [];

  const cacheKey = `${cleanTitle}|${cleanArtist}`.toLowerCase();
  const hit = lyricsCache.get(cacheKey);
  if (hit && (hit.lines.length || Date.now() - hit.at < MISS_TTL)) return hit.lines;

  const safe = (p) => p.catch(() => null);
  const [qq, ne] = await Promise.all([safe(fromQQ(cleanTitle, cleanArtist)), safe(fromNetease(cleanTitle, cleanArtist))]);
  let best = [qq, ne].filter(Boolean).sort((a, b) => b.sc - a.sc)[0] || null;
  if (!best) best = await safe(fromLrclib(cleanTitle, cleanArtist));
  const lines = best ? best.lines : [];
  if (lyricsCache.size > 300) lyricsCache.delete(lyricsCache.keys().next().value);
  lyricsCache.set(cacheKey, { lines, at: Date.now() });
  return lines;
}

module.exports = { getLyricsForTrack, parseLrc };
