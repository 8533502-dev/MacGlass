// Original lightweight synced-lyrics fetcher (LRCLIB) with local cache
const https = require('https');

const lyricsCache = new Map();

function fetchJson(url) {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 3500, headers: { 'User-Agent': 'MacGlass-Shell/2.0' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      let data = '';
      res.on('data', (c) => { data += c; if (data.length > 512 * 1024) { resolve(null); req.destroy(); } });
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function parseLrc(lrcText) {
  if (!lrcText || typeof lrcText !== 'string') return [];
  const lines = [];
  const regex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)/;
  for (const raw of lrcText.split(/\r?\n/)) {
    const m = raw.match(regex);
    if (!m) continue;
    const min = parseInt(m[1], 10);
    const sec = parseInt(m[2], 10);
    const ms = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
    const text = (m[4] || '').trim();
    if (text) {
      lines.push({ timeMs: (min * 60 + sec) * 1000 + ms, text });
    }
  }
  lines.sort((a, b) => a.timeMs - b.timeMs);
  return lines;
}

async function getLyricsForTrack(title, artist = '') {
  const cleanTitle = String(title || '').trim();
  const cleanArtist = String(artist || '').trim();
  if (!cleanTitle) return [];

  const cacheKey = `${cleanTitle}|${cleanArtist}`.toLowerCase();
  if (lyricsCache.has(cacheKey)) return lyricsCache.get(cacheKey);

  const q = encodeURIComponent(cleanArtist ? `${cleanTitle} ${cleanArtist}` : cleanTitle);
  const res = await fetchJson(`https://lrclib.net/api/search?q=${q}`);
  let parsed = [];
  if (Array.isArray(res) && res.length > 0) {
    const withSynced = res.find((item) => item && item.syncedLyrics) || res[0];
    if (withSynced && withSynced.syncedLyrics) {
      parsed = parseLrc(withSynced.syncedLyrics);
    } else if (withSynced && withSynced.plainLyrics) {
      parsed = withSynced.plainLyrics
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text, idx) => ({ timeMs: idx * 4000, text }));
    }
  }
  lyricsCache.set(cacheKey, parsed);
  return parsed;
}

module.exports = { getLyricsForTrack };
