#!/usr/bin/env node
// win32-bridge 的源码指纹：services/win32-bridge*.cs 按文件名排序后逐个算内容（换行统一成 \n）。
//   node scripts/bridge-src-hash.js          打印当前源码的指纹
//   node scripts/bridge-src-hash.js --write  编译完写进 services/win32-bridge.srchash（编译脚本调用）
//   node scripts/bridge-src-hash.js --check  和 exe 编译时记下的比，对不上退出码 1（发版前检查：改了 C# 没重新编译）
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dir = path.join(__dirname, '..', 'services');
const files = fs.readdirSync(dir).filter((f) => /^win32-bridge.*\.cs$/i.test(f)).sort();
const h = crypto.createHash('sha256');
for (const f of files) h.update(f + '\n').update(fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n'));
const hash = h.digest('hex');
const rec = path.join(dir, 'win32-bridge.srchash');
const arg = process.argv[2];
if (arg === '--write') { fs.writeFileSync(rec, hash + '\n'); console.log('源码指纹已记下 ' + hash.slice(0, 12)); }
else if (arg === '--check') {
  const got = fs.existsSync(rec) ? fs.readFileSync(rec, 'utf8').trim() : '';
  if (got !== hash) { console.error('win32-bridge 的 C# 改过以后没重新编译（services/win32-bridge.exe 是旧的）：先跑 scripts/build-bridge-on-mac.sh 或 npm run build:bridge'); process.exit(1); }
  console.log('bridge 已是最新编译');
} else console.log(hash);
