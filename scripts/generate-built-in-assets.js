// 生成 1:1 苹果美学 macOS 圆角磁贴图标包（50+ 原创高精分层 3D 质感矢量图标，覆盖 90+ 常用软件进程映射）
// 全部 100% 原创自绘 SVG，带 Apple 连续超椭圆光照、顶部漫反射镜面高光、软投影与精致 3D 层次
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PACK_DIR = path.join(ROOT, 'renderer', 'assets', 'icon-packs', 'tahoe-squircle');
const ICONS_DIR = path.join(PACK_DIR, 'icons');

fs.mkdirSync(ICONS_DIR, { recursive: true });
// 清理旧图标文件
for (const f of fs.readdirSync(ICONS_DIR)) {
  if (f.endsWith('.svg')) { try { fs.unlinkSync(path.join(ICONS_DIR, f)); } catch { } }
}

// 1:1 macOS 圆角磁贴外壳：真实 Apple 镜面光照 + 顶部高光描边 + 底部环境反光 + 柔和立体投影滤镜
function macTile({ bg, extraDefs = '', body, light = false, gloss = true }) {
  const rimTop = light ? 'rgba(255,255,255,0.96)' : 'rgba(255,255,255,0.46)';
  const rimBot = light ? 'rgba(0,0,0,0.09)' : 'rgba(255,255,255,0.14)';
  const glossLayer = gloss
    ? `<rect width="256" height="256" fill="url(#macBloom)"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <clipPath id="sq"><rect width="256" height="256" rx="58" ry="58"/></clipPath>
    <radialGradient id="macBloom" cx="50%" cy="6%" r="72%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="${light ? '0.52' : '0.26'}"/>
      <stop offset="48%" stop-color="#FFFFFF" stop-opacity="${light ? '0.10' : '0.06'}"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="macRim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${rimTop}"/>
      <stop offset="35%" stop-color="rgba(255,255,255,0.08)"/>
      <stop offset="75%" stop-color="rgba(0,0,0,0.04)"/>
      <stop offset="100%" stop-color="${rimBot}"/>
    </linearGradient>
    <filter id="ds" x="-20%" y="-20%" width="140%" height="145%">
      <feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="#000000" flood-opacity="${light ? '0.15' : '0.28'}"/>
    </filter>
    <filter id="dsSm" x="-20%" y="-20%" width="140%" height="145%">
      <feDropShadow dx="0" dy="4" stdDeviation="4" flood-color="#000000" flood-opacity="${light ? '0.13' : '0.24'}"/>
    </filter>
    ${extraDefs}
  </defs>
  <g clip-path="url(#sq)">
    ${bg}
    ${glossLayer}
    ${body}
    <rect x="1.5" y="1.5" width="253" height="253" rx="56.5" ry="56.5" fill="none" stroke="url(#macRim)" stroke-width="3"/>
  </g>
</svg>`;
}

const gradBg = (id, c1, c2, c3, x2 = 0, y2 = 1) => ({
  def: `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}"><stop offset="0%" stop-color="${c1}"/>${c3 ? `<stop offset="52%" stop-color="${c2}"/><stop offset="100%" stop-color="${c3}"/>` : `<stop offset="100%" stop-color="${c2}"/>`}</linearGradient>`,
  rect: `<rect width="256" height="256" fill="url(#${id})"/>`,
});

const pearlBg = gradBg('bg', '#FFFFFF', '#F4F5F8', '#E5E7EE');
const darkCarbonBg = gradBg('bg', '#2E323D', '#1B1D24', '#101218');

const ICON_SPECS = [
  // ── 1. 微信 WeChat (1:1 macOS 翡翠绿 + 立体双气泡) ──
  {
    id: 'weixin',
    procs: ['weixin', 'wechat', 'wechatappex'],
    svg: (() => {
      const b = gradBg('bg', '#4AE87A', '#13C95B', '#059C47');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="wb1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#E7FCEB"/></linearGradient>
          <linearGradient id="wb2" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#DDF9E4"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M104 60 C62 60 30 88 30 122 C30 141 40 158 56 169 L49 191 L73 179 C83 182 93 184 104 184 C146 184 178 156 178 122 C178 88 146 60 104 60 Z" fill="url(#wb1)"/>
            <circle cx="80" cy="112" r="9" fill="#0AB553"/>
            <circle cx="128" cy="112" r="9" fill="#0AB553"/>
          </g>
          <g filter="url(#dsSm)">
            <path d="M164 108 C129 108 102 131 102 159 C102 187 129 210 164 210 C173 210 181 208 189 205 L209 216 L203 197 C217 187 226 174 226 159 C226 131 199 108 164 108 Z" fill="url(#wb2)"/>
            <circle cx="144" cy="153" r="7.5" fill="#09A94D"/>
            <circle cx="184" cy="153" r="7.5" fill="#09A94D"/>
          </g>`,
      });
    })(),
  },

  // ── 2. 抖音 Douyin / TikTok (1:1 曜石黑玻璃 + 霓虹青粉白三层立体音符) ──
  {
    id: 'douyin',
    procs: ['douyin', 'douyinlive', 'tiktok'],
    svg: (() => {
      const b = gradBg('bg', '#252630', '#121319', '#090A0E');
      const note = 'M144 48 V152 C144 176 125 196 100 196 C75 196 56 176 56 152 C56 128 75 109 100 109 C105 109 110 110 115 112 V138 C110 135 105 134 100 134 C89 134 80 142 80 152 C80 163 89 171 100 171 C112 171 120 162 120 149 V48 H144 C146 72 165 90 190 92 V117 C171 116 154 108 144 96 Z';
      return macTile({
        extraDefs: `${b.def}
          <radialGradient id="dyGlow" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#FE2C55" stop-opacity="0.22"/><stop offset="100%" stop-color="#000" stop-opacity="0"/></radialGradient>`,
        bg: `${b.rect}<circle cx="136" cy="136" r="110" fill="url(#dyGlow)"/>`,
        body: `
          <g transform="translate(8,8)" filter="url(#ds)">
            <path d="${note}" transform="translate(-8,-6)" fill="#25F4EE"/>
            <path d="${note}" transform="translate(8,6)" fill="#FE2C55"/>
            <path d="${note}" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 3. QQ (1:1 苹果珠光白 + 经典3D企鹅红围巾) ──
  {
    id: 'qq',
    procs: ['qq', 'qqnt'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="qqBody" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#363945"/><stop offset="100%" stop-color="#111217"/></linearGradient>
        <linearGradient id="qqScarf" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF4B42"/><stop offset="100%" stop-color="#CC1A14"/></linearGradient>
        <linearGradient id="qqBeak" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFD044"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <ellipse cx="100" cy="206" rx="26" ry="12" fill="url(#qqBeak)"/>
          <ellipse cx="156" cy="206" rx="26" ry="12" fill="url(#qqBeak)"/>
          <path d="M72 132 C54 150 50 176 62 184 C70 189 80 178 86 164 Z" fill="url(#qqBody)"/>
          <path d="M184 132 C202 150 206 176 194 184 C186 189 176 178 170 164 Z" fill="url(#qqBody)"/>
          <ellipse cx="128" cy="148" rx="56" ry="62" fill="url(#qqBody)"/>
          <circle cx="128" cy="96" r="48" fill="url(#qqBody)"/>
          <ellipse cx="128" cy="156" rx="38" ry="44" fill="#FFFFFF"/>
          <ellipse cx="112" cy="88" rx="8.5" ry="11.5" fill="#FFFFFF"/>
          <ellipse cx="144" cy="88" rx="8.5" ry="11.5" fill="#FFFFFF"/>
          <circle cx="114" cy="89" r="4.8" fill="#111"/>
          <circle cx="142" cy="89" r="4.8" fill="#111"/>
          <circle cx="115.5" cy="86.5" r="1.8" fill="#FFF"/>
          <circle cx="143.5" cy="86.5" r="1.8" fill="#FFF"/>
          <path d="M104 106 Q128 96 152 106 Q128 122 104 106 Z" fill="url(#qqBeak)"/>
          <path d="M78 121 Q128 138 178 121 L182 135 Q128 152 74 135 Z" fill="url(#qqScarf)"/>
          <path d="M92 134 L110 138 L106 168 Q96 172 88 164 Z" fill="url(#qqScarf)"/>
        </g>`,
    }),
  },

  // ── 4. 企业微信 WeCom ──
  {
    id: 'wxwork',
    procs: ['wxwork', 'wecom'],
    svg: macTile({
      light: true,
      extraDefs: pearlBg.def,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#dsSm)">
          <circle cx="128" cy="70" r="19" fill="#2A7BFF"/>
          <circle cx="182" cy="108" r="19" fill="#00C46B"/>
          <circle cx="162" cy="172" r="19" fill="#FFB800"/>
          <circle cx="94" cy="172" r="19" fill="#FF5A36"/>
          <circle cx="74" cy="108" r="19" fill="#24B4FF"/>
          <path d="M128 70 L182 108 L162 172 L94 172 L74 108 Z" fill="none" stroke="#1E74FF" stroke-width="14" stroke-linejoin="round" stroke-opacity="0.22"/>
          <circle cx="128" cy="126" r="26" fill="#2374FF"/>
          <path d="M117 126 L125 134 L141 117" fill="none" stroke="#FFF" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
        </g>`,
    }),
  },

  // ── 5. 网易云音乐 (1:1 苹果红黑胶音符) ──
  {
    id: 'cloudmusic',
    procs: ['cloudmusic', 'neteasecloudmusic'],
    svg: (() => {
      const b = gradBg('bg', '#FF4D42', '#DD1F19', '#AC0D09');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="134" r="70" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="4"/>
            <path d="M142 54 C118 54 104 68 106 88 L119 156 C121 168 112 178 100 178 C86 178 76 167 76 153 C76 135 92 121 114 121 C146 121 174 140 174 166 C174 191 151 206 124 206 C86 206 58 178 58 142 C58 106 86 78 124 78 C154 78 182 96 192 122" fill="none" stroke="#FFFFFF" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="152" cy="56" r="10" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 6. QQ 音乐 (1:1 珠光白 + 柠檬黄翡翠绿立体音符) ──
  {
    id: 'qqmusic',
    procs: ['qqmusic'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="qmY" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFE44D"/><stop offset="100%" stop-color="#F5B800"/></linearGradient>
        <linearGradient id="qmG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2CE085"/><stop offset="100%" stop-color="#0BA357"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <path d="M168 58 L108 74 V162 C100 157 90 156 80 160 C64 166 56 181 62 194 C68 207 86 212 102 206 C116 200 124 188 124 176 V108 L170 96 V148 C162 144 152 143 142 147 C127 153 120 167 125 180 C131 193 148 197 163 191 C177 185 185 174 185 162 V68 C185 60 177 56 168 58 Z" fill="url(#qmG)"/>
          <path d="M168 58 L108 74 V108 L185 88 V68 C185 60 177 56 168 58 Z" fill="url(#qmY)"/>
          <circle cx="92" cy="183" r="22" fill="url(#qmY)"/>
        </g>`,
    }),
  },

  // ── 7. Spotify (1:1 深邃黑绿 + 苹果绿立体声波) ──
  {
    id: 'spotify',
    procs: ['spotify'],
    svg: (() => {
      const b = gradBg('bg', '#242926', '#141715', '#0B0D0C');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="spG" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3AE374"/><stop offset="100%" stop-color="#1DB954"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="128" r="82" fill="url(#spG)"/>
            <path d="M84 106 C114 96 150 98 176 112" fill="none" stroke="#121412" stroke-width="13" stroke-linecap="round"/>
            <path d="M92 132 C117 124 146 126 168 138" fill="none" stroke="#121412" stroke-width="11" stroke-linecap="round"/>
            <path d="M100 156 C120 150 143 152 160 162" fill="none" stroke="#121412" stroke-width="9.5" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 8. Google Chrome (1:1 macOS 经典白磁贴 + 3D四色轮) ──
  {
    id: 'chrome',
    procs: ['chrome', 'googlechrome', 'chromium'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="chR" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#FF5B4D"/><stop offset="100%" stop-color="#EA4335"/></linearGradient>
        <linearGradient id="chY" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFD43B"/><stop offset="100%" stop-color="#FABB05"/></linearGradient>
        <linearGradient id="chG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#43D16A"/><stop offset="100%" stop-color="#2FA94F"/></linearGradient>
        <linearGradient id="chB" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#5BA4FF"/><stop offset="100%" stop-color="#1A73E8"/></linearGradient>
        <clipPath id="chClip"><circle cx="128" cy="128" r="82"/></clipPath>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <g clip-path="url(#chClip)">
            <rect x="46" y="46" width="164" height="164" fill="url(#chR)"/>
            <path d="M128 128 L210 92 L210 210 L110 210 Z" fill="url(#chY)"/>
            <path d="M128 128 L120 212 L46 212 L46 84 L96 112 Z" fill="url(#chG)"/>
            <path d="M128 84 L212 84 L212 212 L114 212 L144 150 Z" fill="url(#chY)"/>
            <path d="M52 72 L100 156 L128 212 L46 212 Z" fill="url(#chG)"/>
          </g>
          <circle cx="128" cy="128" r="39" fill="#FFFFFF"/>
          <circle cx="128" cy="128" r="31" fill="url(#chB)"/>
        </g>`,
    }),
  },

  // ── 9. Microsoft Edge (1:1 冰白磁贴 + 3D海洋青蓝浪花) ──
  {
    id: 'msedge',
    procs: ['msedge', 'edge'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="ed1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#48E5B5"/><stop offset="50%" stop-color="#19B5FE"/><stop offset="100%" stop-color="#0E56B3"/></linearGradient>
        <linearGradient id="ed2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0078D4"/><stop offset="100%" stop-color="#0A3A7E"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <path d="M204 148 C196 184 162 208 122 206 C76 204 46 168 48 124 C50 78 88 46 134 48 C178 50 210 82 210 124 C210 144 196 158 176 158 H114 C118 174 134 182 156 178 C176 174 192 162 204 148 Z" fill="url(#ed1)"/>
          <path d="M98 118 C98 102 112 90 128 90 C146 90 156 102 156 118 H98 Z" fill="#FFFFFF"/>
          <path d="M62 152 C74 188 110 208 148 202 C116 196 96 174 96 146 C96 130 104 116 116 108 C84 108 60 128 62 152 Z" fill="url(#ed2)" opacity="0.88"/>
        </g>`,
    }),
  },

  // ── 10. VS Code (1:1 深邃靛蓝 + 3D折叠蓝丝带) ──
  {
    id: 'code',
    procs: ['code', 'code - insiders', 'vscodium'],
    svg: (() => {
      const b = gradBg('bg', '#1F293B', '#141A27', '#0C1018');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="vs1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4CC9FF"/><stop offset="100%" stop-color="#007ACC"/></linearGradient>
          <linearGradient id="vs2" x1="0" y1="1" x2="1" y2="0"><stop offset="0%" stop-color="#0065A9"/><stop offset="100%" stop-color="#1F9CF0"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M168 50 L204 68 V188 L168 206 V50 Z" fill="#29B6F6"/>
            <path d="M56 154 L168 50 V94 L82 174 L56 154 Z" fill="url(#vs1)"/>
            <path d="M56 102 L168 206 V162 L82 82 L56 102 Z" fill="url(#vs2)"/>
            <path d="M56 102 L82 128 L56 154 L46 138 V118 Z" fill="#0A84FF"/>
          </g>`,
      });
    })(),
  },

  // ── 11. Cursor (1:1 深碳黑玻璃 + 等轴测 3D 棱晶立方体) ──
  {
    id: 'cursor',
    procs: ['cursor'],
    svg: macTile({
      extraDefs: `${darkCarbonBg.def}
        <linearGradient id="cuTop" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#D4D8E2"/></linearGradient>
        <linearGradient id="cuLeft" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#9CA3B2"/><stop offset="100%" stop-color="#606776"/></linearGradient>
        <linearGradient id="cuRight" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#E2E6F0"/><stop offset="100%" stop-color="#8B93A4"/></linearGradient>`,
      bg: darkCarbonBg.rect,
      body: `
        <g filter="url(#ds)">
          <polygon points="128,46 198,86 128,126 58,86" fill="url(#cuTop)"/>
          <polygon points="58,86 128,126 128,210 58,170" fill="url(#cuLeft)"/>
          <polygon points="198,86 128,126 128,210 198,170" fill="url(#cuRight)"/>
          <polygon points="128,68 176,96 128,176 112,126 80,96" fill="#13161E" opacity="0.88"/>
          <polygon points="128,74 166,96 128,162" fill="#FFFFFF" opacity="0.95"/>
        </g>`,
    }),
  },

  // ── 12. Antigravity (1:1 星曜深蓝紫 + 悬浮虹彩3D晶棱) ──
  {
    id: 'antigravity',
    procs: ['antigravity'],
    svg: (() => {
      const b = gradBg('bg', '#252145', '#15122A', '#0A0817');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="agP" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#7EE8FF"/><stop offset="48%" stop-color="#6E8BFF"/><stop offset="100%" stop-color="#C07BFF"/></linearGradient>
          <radialGradient id="agHalo" cx="50%" cy="46%" r="48%"><stop offset="0%" stop-color="#7B9CFF" stop-opacity="0.45"/><stop offset="100%" stop-color="#7B9CFF" stop-opacity="0"/></radialGradient>`,
        bg: `${b.rect}<circle cx="128" cy="122" r="102" fill="url(#agHalo)"/>`,
        body: `
          <g filter="url(#ds)">
            <ellipse cx="128" cy="140" rx="76" ry="26" transform="rotate(-18 128 140)" fill="none" stroke="url(#agP)" stroke-width="8" opacity="0.82"/>
            <path d="M128 48 L184 192 H154 L141 156 H115 L102 192 H72 Z M128 96 L120 132 H136 Z" fill="#FFFFFF"/>
            <circle cx="128" cy="48" r="11" fill="#7EE8FF"/>
          </g>`,
      });
    })(),
  },

  // ── 13. 终端 Terminal (1:1 macOS Sequoia 金属边框 + 曜石屏 >_) ──
  {
    id: 'terminal',
    procs: ['windowsterminal', 'wt', 'cmd', 'powershell', 'pwsh', 'conhost', 'mintty', 'alacritty', 'wezterm-gui'],
    svg: (() => {
      const b = gradBg('bg', '#E6E8EE', '#C4C8D2', '#9EA4B2');
      return macTile({
        light: true,
        extraDefs: `${b.def}
          <linearGradient id="tmSc" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#2A2D34"/><stop offset="100%" stop-color="#111216"/></linearGradient>`,
        bg: b.rect,
        body: `
          <rect x="18" y="18" width="220" height="220" rx="44" fill="url(#tmSc)" stroke="rgba(0,0,0,0.35)" stroke-width="2"/>
          <rect x="20" y="20" width="216" height="216" rx="42" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
          <g filter="url(#dsSm)">
            <path d="M62 84 L104 114 L62 144" fill="none" stroke="#FFFFFF" stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>
            <line x1="116" y1="152" x2="176" y2="152" stroke="#FFFFFF" stroke-width="17" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 14. 访达 Finder (1:1 真实 macOS 微笑双色面孔) ──
  {
    id: 'explorer',
    procs: ['explorer'],
    svg: (() => {
      const b = gradBg('bg', '#54BEFF', '#1F96FF', '#0C74E8');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="fnW" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFFFFF"/><stop offset="100%" stop-color="#DCE4F0"/></linearGradient>`,
        bg: b.rect,
        body: `
          <path d="M134 0 H256 V256 H112 C112 184 128 148 140 132 H112 C114 82 124 38 134 0 Z" fill="url(#fnW)"/>
          <path d="M134 0 C124 38 114 82 112 132 H140 C128 148 112 184 112 256" fill="none" stroke="rgba(16,64,128,0.22)" stroke-width="4"/>
          <rect x="74" y="80" width="14" height="34" rx="7" fill="#182230"/>
          <rect x="168" y="80" width="14" height="34" rx="7" fill="#182230"/>
          <path d="M68 164 C94 196 162 196 188 164" fill="none" stroke="#182230" stroke-width="13" stroke-linecap="round"/>`,
      });
    })(),
  },

  // ── 15. 系统设置 Settings (1:1 macOS 精工钛银双齿轮) ──
  {
    id: 'settings',
    procs: ['systemsettings', 'settings'],
    svg: (() => {
      const b = gradBg('bg', '#E2E5EC', '#B6BCC8', '#8C93A2');
      let teeth = '';
      for (let i = 0; i < 12; i++) {
        teeth += `<rect x="116" y="34" width="24" height="36" rx="6" transform="rotate(${i * 30} 128 128)"/>`;
      }
      return macTile({
        light: true,
        extraDefs: `${b.def}
          <linearGradient id="sg1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#6B7280"/><stop offset="100%" stop-color="#374151"/></linearGradient>
          <linearGradient id="sg2" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#F3F4F6"/><stop offset="100%" stop-color="#9CA3AF"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <g fill="url(#sg1)">${teeth}<circle cx="128" cy="128" r="76"/></g>
            <circle cx="128" cy="128" r="56" fill="url(#sg2)"/>
            <circle cx="128" cy="128" r="36" fill="url(#sg1)"/>
            <circle cx="128" cy="128" r="20" fill="#D1D5DB"/>
            <line x1="128" y1="74" x2="128" y2="182" stroke="#4B5563" stroke-width="10" stroke-linecap="round"/>
            <line x1="81" y1="101" x2="175" y2="155" stroke="#4B5563" stroke-width="10" stroke-linecap="round"/>
            <line x1="175" y1="101" x2="81" y2="155" stroke="#4B5563" stroke-width="10" stroke-linecap="round"/>
            <circle cx="128" cy="128" r="18" fill="#E5E7EB" stroke="#4B5563" stroke-width="4"/>
          </g>`,
      });
    })(),
  },

  // ── 16. 备忘录 / 记事本 (1:1 macOS Notes 琥珀金顶栏 + 横线纸) ──
  {
    id: 'notepad',
    procs: ['notepad', 'notepad++', 'typora'],
    svg: (() => {
      const b = gradBg('bg', '#FFFFFF', '#F7F7FA', '#ECEEF2');
      return macTile({
        light: true,
        extraDefs: `${b.def}
          <linearGradient id="ntTop" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#FFD43B"/><stop offset="100%" stop-color="#F5A623"/></linearGradient>`,
        bg: b.rect,
        body: `
          <rect width="256" height="72" fill="url(#ntTop)"/>
          <line x1="0" y1="72" x2="256" y2="72" stroke="#D98B14" stroke-width="3"/>
          <line x1="0" y1="82" x2="256" y2="82" stroke="#D1D5DB" stroke-width="2" stroke-dasharray="5 6"/>
          <line x1="24" y1="120" x2="232" y2="120" stroke="#E5E7EB" stroke-width="3"/>
          <line x1="24" y1="162" x2="232" y2="162" stroke="#E5E7EB" stroke-width="3"/>
          <line x1="24" y1="204" x2="232" y2="204" stroke="#E5E7EB" stroke-width="3"/>`,
      });
    })(),
  },

  // ── 17. 飞书 Feishu / Lark (1:1 珠光白 + 立体折纸飞翼) ──
  {
    id: 'feishu',
    procs: ['feishu', 'lark'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="fs1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#00E8C6"/><stop offset="100%" stop-color="#00BFA5"/></linearGradient>
        <linearGradient id="fs2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4A90FF"/><stop offset="100%" stop-color="#1A5BFF"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <path d="M52 62 C98 76 146 106 184 148 C154 142 126 148 104 166 C80 138 60 102 52 62 Z" fill="url(#fs1)"/>
          <path d="M204 128 C184 166 148 194 98 202 C112 174 134 150 166 138 C180 132 194 129 204 128 Z" fill="url(#fs2)"/>
          <path d="M74 124 C98 134 124 146 146 164 C122 178 96 188 72 192 C72 170 72 146 74 124 Z" fill="#1C82FF" opacity="0.92"/>
        </g>`,
    }),
  },

  // ── 18. 钉钉 DingTalk ──
  {
    id: 'dingtalk',
    procs: ['dingtalk'],
    svg: (() => {
      const b = gradBg('bg', '#38AEFF', '#007FFF', '#0055D6');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M62 74 C98 92 152 104 202 106 C192 128 172 142 148 146 L176 154 L118 206 L132 154 C96 150 68 124 62 74 Z" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 19. 哔哩哔哩 Bilibili ──
  {
    id: 'bilibili',
    procs: ['bilibili', 'bili'],
    svg: (() => {
      const b = gradBg('bg', '#FF85AE', '#FB7299', '#E04877');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M90 54 L114 78 M166 54 L142 78" stroke="#FFFFFF" stroke-width="13" stroke-linecap="round"/>
            <rect x="46" y="78" width="164" height="122" rx="30" fill="#FFFFFF"/>
            <rect x="64" y="96" width="128" height="86" rx="18" fill="#FB7299"/>
            <path d="M84 134 L106 126 M172 134 L150 126" stroke="#FFFFFF" stroke-width="11" stroke-linecap="round"/>
            <path d="M114 156 Q128 168 142 156" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 20. Steam (1:1 深海蓝 + 3D银白连杆) ──
  {
    id: 'steam',
    procs: ['steam', 'steamwebhelper'],
    svg: (() => {
      const b = gradBg('bg', '#17273E', '#1E4674', '#2C7AB0');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="164" cy="96" r="36" fill="none" stroke="#FFFFFF" stroke-width="14"/>
            <circle cx="164" cy="96" r="17" fill="#FFFFFF"/>
            <path d="M52 152 L104 176 L154 128 L130 98 Z" fill="#FFFFFF"/>
            <circle cx="104" cy="176" r="24" fill="#FFFFFF"/>
            <circle cx="104" cy="176" r="12" fill="#1E4674"/>
          </g>`,
      });
    })(),
  },

  // ── 21. WeGame (1:1 曜石黑金 + 3D琥珀金折叠W) ──
  {
    id: 'wegame',
    procs: ['wegame', 'tgp_daemon', 'rail'],
    svg: (() => {
      const b = gradBg('bg', '#2C2F3A', '#1A1C24', '#0F1016');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="wgG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFE47A"/><stop offset="50%" stop-color="#FFC12B"/><stop offset="100%" stop-color="#F28C00"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M50 76 L88 184 L128 122 L168 184 L206 76" fill="none" stroke="url(#wgG)" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="128" cy="78" r="14" fill="#FFE47A"/>
          </g>`,
      });
    })(),
  },

  // ── 22. Discord (1:1 Blurple + 3D Clyde手柄) ──
  {
    id: 'discord',
    procs: ['discord'],
    svg: (() => {
      const b = gradBg('bg', '#7E8AFF', '#5865F2', '#404CE6');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M182 74 C168 67 153 63 138 61 L133 72 C121 70 109 70 97 72 L92 61 C77 63 62 67 48 74 C31 100 26 127 28 153 C43 164 59 171 76 176 L85 162 C78 159 71 155 65 151 L70 147 C99 160 131 160 160 147 L165 151 C159 155 152 159 145 162 L154 176 C171 171 187 164 202 153 C205 123 197 96 182 74 Z" transform="translate(13,12) scale(0.99)" fill="#FFFFFF"/>
            <ellipse cx="97" cy="136" rx="13" ry="15" fill="#5865F2"/>
            <ellipse cx="159" cy="136" rx="13" ry="15" fill="#5865F2"/>
          </g>`,
      });
    })(),
  },

  // ── 23. Telegram (1:1 天空蓝 + 3D折痕纸飞机) ──
  {
    id: 'telegram',
    procs: ['telegram'],
    svg: (() => {
      const b = gradBg('bg', '#54CCFF', '#2AABEE', '#1A8AD4');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M198 66 L172 190 C170 199 164 202 155 196 L114 166 L94 185 C92 187 90 189 86 189 L89 146 L168 78 C171 75 167 73 163 76 L66 136 L25 123 C16 120 16 114 27 110 L187 52 C195 49 201 54 198 66 Z" transform="translate(14,8) scale(0.95)" fill="#FFFFFF"/>
            <path d="M98 148 L101 182 L120 164 Z" fill="#C9E7FA"/>
          </g>`,
      });
    })(),
  },

  // ── 24. WPS Office ──
  {
    id: 'wps',
    procs: ['wps', 'wpsoffice', 'et', 'wpp', 'ksolaunch'],
    svg: (() => {
      const b = gradBg('bg', '#FF6B5B', '#EE382E', '#CC1E18');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M52 78 L92 180 L128 112 L164 180 L204 78" fill="none" stroke="#FFFFFF" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
          </g>`,
      });
    })(),
  },

  // ── 25. Notion (1:1 羊皮白磁贴 + 经典立体方盒N) ──
  {
    id: 'notion',
    procs: ['notion'],
    svg: macTile({
      light: true,
      extraDefs: pearlBg.def,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <path d="M62 66 L168 56 L198 80 V188 L88 200 L58 174 V66 Z" fill="#FFFFFF" stroke="#191919" stroke-width="11" stroke-linejoin="round"/>
          <path d="M58 66 L88 90 L198 80" fill="none" stroke="#191919" stroke-width="9" stroke-linejoin="round"/>
          <line x1="88" y1="90" x2="88" y2="200" stroke="#191919" stroke-width="9"/>
          <path d="M112 174 V112 L156 168 V108" fill="none" stroke="#191919" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
        </g>`,
    }),
  },

  // ── 26. Obsidian (1:1 深紫黑 + 多切面紫水晶) ──
  {
    id: 'obsidian',
    procs: ['obsidian'],
    svg: (() => {
      const b = gradBg('bg', '#2B1F48', '#1A1230', '#100A1F');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="ob1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#D4B8FF"/><stop offset="100%" stop-color="#8B5CF6"/></linearGradient>
          <linearGradient id="ob2" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#7C3AED"/><stop offset="100%" stop-color="#4C1D95"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <polygon points="136,42 192,102 164,210 92,196 64,126 102,68" fill="url(#ob2)"/>
            <polygon points="136,42 192,102 128,136 102,68" fill="url(#ob1)"/>
            <polygon points="128,136 192,102 164,210" fill="#9D6EFF"/>
            <polygon points="64,126 128,136 92,196" fill="#6D28D9"/>
          </g>`,
      });
    })(),
  },

  // ── 27. Clash Verge / Mihomo ──
  {
    id: 'clash-verge',
    procs: ['clash-verge', 'clash verge', 'clash', 'mihomo', 'v2rayn', 'flclash'],
    svg: (() => {
      const b = gradBg('bg', '#24D2E8', '#158AF5', '#1B49C8');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M128 48 L194 82 V140 C194 180 162 204 128 214 C94 204 62 180 62 140 V82 Z" fill="rgba(255,255,255,0.22)" stroke="#FFFFFF" stroke-width="10" stroke-linejoin="round"/>
            <path d="M138 78 L96 136 H132 L118 184 L164 122 H128 Z" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 28. OBS Studio ──
  {
    id: 'obs',
    procs: ['obs64', 'obs32', 'obs'],
    svg: macTile({
      extraDefs: darkCarbonBg.def,
      bg: darkCarbonBg.rect,
      body: `
        <g filter="url(#ds)">
          <circle cx="128" cy="128" r="80" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="6"/>
          <path d="M128 54 C96 54 74 78 74 106 C74 126 88 140 106 140 C120 140 128 128 124 114 C118 96 132 76 154 78" fill="none" stroke="#FFFFFF" stroke-width="18" stroke-linecap="round"/>
          <path d="M128 54 C96 54 74 78 74 106 C74 126 88 140 106 140 C120 140 128 128 124 114 C118 96 132 76 154 78" transform="rotate(120 128 128)" fill="none" stroke="#FFFFFF" stroke-width="18" stroke-linecap="round"/>
          <path d="M128 54 C96 54 74 78 74 106 C74 126 88 140 106 140 C120 140 128 128 124 114 C118 96 132 76 154 78" transform="rotate(240 128 128)" fill="none" stroke="#FFFFFF" stroke-width="18" stroke-linecap="round"/>
        </g>`,
    }),
  },

  // ── 29. 阿里云盘 ──
  {
    id: 'aliyundrive',
    procs: ['aliyundrive', 'adrive'],
    svg: (() => {
      const b = gradBg('bg', '#5E7BFF', '#3D5AFE', '#2539D8');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M78 168 H178 C196 168 208 155 208 139 C208 124 197 112 182 110 C177 84 155 68 128 68 C100 68 78 86 74 112 C58 115 48 128 48 142 C48 157 60 168 78 168 Z" fill="#FFFFFF"/>
            <path d="M98 134 C112 122 144 122 158 134" fill="none" stroke="#3D5AFE" stroke-width="12" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 30. 百度网盘 ──
  {
    id: 'baidunetdisk',
    procs: ['baidunetdisk', 'baiduyunguanjia'],
    svg: macTile({
      light: true,
      extraDefs: pearlBg.def,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <circle cx="96" cy="144" r="38" fill="none" stroke="#1E74FF" stroke-width="18"/>
          <circle cx="160" cy="144" r="38" fill="none" stroke="#FF3B30" stroke-width="18"/>
          <circle cx="128" cy="96" r="32" fill="none" stroke="#1E74FF" stroke-width="18"/>
        </g>`,
    }),
  },

  // ── 31. 虎牙直播 ──
  {
    id: 'huya',
    procs: ['huya', 'huyaclient'],
    svg: (() => {
      const b = gradBg('bg', '#FFD644', '#FFAE14', '#F57C00');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M62 94 L82 60 L108 82 H148 L174 60 L194 94 C202 116 202 152 186 174 C170 194 148 202 128 202 C108 202 86 194 70 174 C54 152 54 116 62 94 Z" fill="#FFFFFF"/>
            <circle cx="102" cy="134" r="11" fill="#F57C00"/>
            <circle cx="154" cy="134" r="11" fill="#F57C00"/>
            <path d="M112 162 Q128 176 144 162" fill="none" stroke="#F57C00" stroke-width="10" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 32. ToDesk / 向日葵 ──
  {
    id: 'todesk',
    procs: ['todesk', 'sunloginclient'],
    svg: (() => {
      const b = gradBg('bg', '#42B4FF', '#147EFF', '#0A54D8');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <rect x="52" y="64" width="152" height="104" rx="22" fill="none" stroke="#FFFFFF" stroke-width="16"/>
            <path d="M98 116 L122 138 L162 96" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>
            <line x1="94" y1="194" x2="162" y2="194" stroke="#FFFFFF" stroke-width="16" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 33. Figma ──
  {
    id: 'figma',
    procs: ['figma'],
    svg: macTile({
      extraDefs: darkCarbonBg.def,
      bg: darkCarbonBg.rect,
      body: `
        <g filter="url(#ds)">
          <path d="M96 46 H128 V100 H96 C81 100 68 88 68 73 C68 58 81 46 96 46 Z" fill="#F24E1E"/>
          <path d="M128 46 H160 C175 46 188 58 188 73 C188 88 175 100 160 100 H128 Z" fill="#FF7262"/>
          <path d="M96 100 H128 V154 H96 C81 154 68 142 68 127 C68 112 81 100 96 100 Z" fill="#A259FF"/>
          <circle cx="156" cy="127" r="27" fill="#1ABCFE"/>
          <path d="M96 154 H128 V182 C128 197 115 210 100 210 C83 210 68 197 68 182 C68 166 81 154 96 154 Z" fill="#0ACF83"/>
        </g>`,
    }),
  },

  // ── 34. GitHub Desktop (1:1 紫晶底 + 经典 Octocat 剪影) ──
  {
    id: 'github',
    procs: ['githubdesktop', 'github'],
    svg: (() => {
      const b = gradBg('bg', '#8B5CF6', '#6D28D9', '#4C1D95');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M128 48 C83 48 48 84 48 130 C48 166 71 196 103 207 C107 208 109 205 109 202 V186 C87 191 82 176 82 176 C78 167 73 164 73 164 C66 159 74 159 74 159 C82 160 86 168 86 168 C93 180 105 177 110 175 C111 170 113 166 115 164 C97 162 79 155 79 124 C79 115 82 108 87 102 C86 100 83 91 88 80 C88 80 95 78 110 88 C116 86 122 85 128 85 C134 85 140 86 146 88 C161 78 168 80 168 80 C173 91 170 100 169 102 C174 108 177 115 177 124 C177 155 159 162 141 164 C144 167 147 172 147 180 V202 C147 205 149 208 153 207 C185 196 208 166 208 130 C208 84 173 48 128 48 Z" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 35. Docker ──
  {
    id: 'docker',
    procs: ['docker desktop', 'docker'],
    svg: (() => {
      const b = gradBg('bg', '#38B6FF', '#1D92F2', '#0D63C9');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <rect x="74" y="96" width="22" height="20" rx="4" fill="#FFFFFF"/>
            <rect x="102" y="96" width="22" height="20" rx="4" fill="#FFFFFF"/>
            <rect x="130" y="96" width="22" height="20" rx="4" fill="#FFFFFF"/>
            <rect x="102" y="70" width="22" height="20" rx="4" fill="#FFFFFF"/>
            <rect x="130" y="70" width="22" height="20" rx="4" fill="#FFFFFF"/>
            <path d="M46 124 H182 C194 114 206 112 214 118 C210 132 198 140 186 142 C178 176 148 194 108 194 C72 194 46 168 46 124 Z" fill="#FFFFFF"/>
            <circle cx="92" cy="156" r="6" fill="#0D63C9"/>
          </g>`,
      });
    })(),
  },

  // ── 36. Firefox ──
  {
    id: 'firefox',
    procs: ['firefox'],
    svg: (() => {
      const b = gradBg('bg', '#2B2262', '#1B1447', '#100B2C');
      return macTile({
        extraDefs: `${b.def}
          <linearGradient id="ffO" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FFE14D"/><stop offset="50%" stop-color="#FF7A18"/><stop offset="100%" stop-color="#E62B5C"/></linearGradient>
          <linearGradient id="ffB" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#6E8BFF"/><stop offset="100%" stop-color="#4A27D6"/></linearGradient>`,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="130" r="76" fill="url(#ffO)"/>
            <circle cx="132" cy="126" r="46" fill="url(#ffB)"/>
            <path d="M180 78 C206 112 198 172 152 196 C108 218 54 188 52 132 C50 96 74 66 106 58 C88 86 92 126 116 146 C140 166 174 156 184 128 C188 112 186 94 180 78 Z" fill="url(#ffO)"/>
          </g>`,
      });
    })(),
  },

  // ── 37. VLC ──
  {
    id: 'vlc',
    procs: ['vlc'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="vlO" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#FF9F2E"/><stop offset="100%" stop-color="#EA580C"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#ds)">
          <path d="M56 196 L72 162 H184 L200 196 Z" fill="url(#vlO)"/>
          <path d="M116 52 H140 L176 176 H80 Z" fill="url(#vlO)"/>
          <path d="M104 94 H152 L160 120 H96 Z" fill="#FFFFFF"/>
          <path d="M90 140 H166 L172 162 H84 Z" fill="#FFFFFF"/>
        </g>`,
    }),
  },

  // ── 38. PotPlayer ──
  {
    id: 'potplayer',
    procs: ['potplayermini64', 'potplayermini', 'potplayer'],
    svg: (() => {
      const b = gradBg('bg', '#FFE047', '#FFB300', '#EB8100');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="128" r="74" fill="rgba(255,255,255,0.22)" stroke="#FFFFFF" stroke-width="10"/>
            <polygon points="108,88 174,128 108,168" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 39. Everything ──
  {
    id: 'everything',
    procs: ['everything'],
    svg: (() => {
      const b = gradBg('bg', '#FFB547', '#F97316', '#EA580C');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="114" cy="114" r="46" fill="rgba(255,255,255,0.22)" stroke="#FFFFFF" stroke-width="18"/>
            <line x1="150" y1="150" x2="194" y2="194" stroke="#FFFFFF" stroke-width="22" stroke-linecap="round"/>
          </g>`,
      });
    })(),
  },

  // ── 40. Snipaste ──
  {
    id: 'snipaste',
    procs: ['snipaste'],
    svg: (() => {
      const b = gradBg('bg', '#38BDF8', '#0EA5E9', '#0284C7');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M74 62 V174 H186" fill="none" stroke="#FFFFFF" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M54 88 H164 V196" fill="none" stroke="rgba(255,255,255,0.72)" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>
          </g>`,
      });
    })(),
  },

  // ── 41. 迅雷 Thunder ──
  {
    id: 'thunder',
    procs: ['thunder', 'xunlei'],
    svg: (() => {
      const b = gradBg('bg', '#3DBEFF', '#1282FF', '#0A54D8');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M188 68 C154 78 118 96 86 122 L126 128 L70 190 C108 176 146 154 176 124 L138 118 Z" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 42. 夸克 Quark ──
  {
    id: 'quark',
    procs: ['quark', 'quarkclouddrive'],
    svg: (() => {
      const b = gradBg('bg', '#3B82F6', '#2563EB', '#1D4ED8');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="128" r="58" fill="none" stroke="#FFFFFF" stroke-width="22"/>
            <circle cx="174" cy="174" r="16" fill="#7DD3FC"/>
          </g>`,
      });
    })(),
  },

  // ── 43. Photoshop ──
  {
    id: 'photoshop',
    procs: ['photoshop'],
    svg: (() => {
      const b = gradBg('bg', '#082A4F', '#041C38', '#021226');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <rect x="16" y="16" width="224" height="224" rx="46" fill="none" stroke="#31A8FF" stroke-width="10"/>
          <text x="128" y="162" text-anchor="middle" font-family="SF Pro Display, Segoe UI, sans-serif" font-weight="800" font-size="108" fill="#31A8FF" letter-spacing="-3">Ps</text>`,
      });
    })(),
  },

  // ── 44. JetBrains IDE (PyCharm / IntelliJ / WebStorm) ──
  {
    id: 'jetbrains',
    procs: ['pycharm64', 'idea64', 'webstorm64', 'goland64', 'rider64', 'clion64'],
    svg: (() => {
      const b = gradBg('bg', '#23D18B', '#F9C74F', '#7C3AED', 1, 1);
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <rect x="44" y="44" width="168" height="168" rx="30" fill="#13151B" filter="url(#ds)"/>
          <line x1="72" y1="176" x2="140" y2="176" stroke="#FFFFFF" stroke-width="14" stroke-linecap="round"/>
          <path d="M74 128 V76 H98 C112 76 120 84 120 96 C120 108 112 116 98 116 H74" fill="none" stroke="#FFFFFF" stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M142 76 H172 M157 76 V116 C157 126 149 130 138 128" fill="none" stroke="#FFFFFF" stroke-width="13" stroke-linecap="round"/>`,
      });
    })(),
  },

  // ── 45. Postman ──
  {
    id: 'postman',
    procs: ['postman'],
    svg: (() => {
      const b = gradBg('bg', '#FF834F', '#FF6C37', '#E04B19');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="128" r="68" fill="#FFFFFF"/>
            <path d="M128 84 L166 128 L128 172 L90 128 Z" fill="#FF6C37"/>
            <circle cx="128" cy="128" r="16" fill="#FFFFFF"/>
          </g>`,
      });
    })(),
  },

  // ── 46. 压缩工具 (7-Zip / Bandizip / WinRAR) ──
  {
    id: 'archive',
    procs: ['7zfm', 'bandizip', 'winrar', 'peazip'],
    svg: (() => {
      const b = gradBg('bg', '#F2F3F7', '#D6D9E2', '#B8BECB');
      return macTile({
        light: true,
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#dsSm)">
            <rect x="114" y="24" width="28" height="16" rx="4" fill="#4B5563"/>
            <rect x="114" y="50" width="28" height="16" rx="4" fill="#4B5563"/>
            <rect x="114" y="76" width="28" height="16" rx="4" fill="#4B5563"/>
            <rect x="100" y="106" width="56" height="86" rx="18" fill="#374151"/>
            <rect x="116" y="146" width="24" height="28" rx="8" fill="#F3F4F6"/>
          </g>`,
      });
    })(),
  },

  // ── 47. Microsoft Word (1:1 macOS 分层立体文档) ──
  {
    id: 'word',
    procs: ['winword'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="wdB" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3B8BFF"/><stop offset="100%" stop-color="#154EB3"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#dsSm)">
          <rect x="86" y="48" width="124" height="160" rx="18" fill="#41A5EE"/>
          <rect x="86" y="88" width="124" height="40" fill="#2B7CD3"/>
          <rect x="86" y="128" width="124" height="40" fill="#185ABD"/>
          <path d="M86 168 H210 V190 C210 200 202 208 192 208 H104 C94 208 86 200 86 190 Z" fill="#103F91"/>
        </g>
        <g filter="url(#ds)">
          <rect x="44" y="76" width="104" height="104" rx="22" fill="url(#wdB)"/>
          <path d="M68 104 L82 152 L96 114 L110 152 L124 104" fill="none" stroke="#FFFFFF" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
        </g>`,
    }),
  },

  // ── 48. Microsoft Excel (1:1 macOS 分层立体表格) ──
  {
    id: 'excel',
    procs: ['excel'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="exG" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2BC477"/><stop offset="100%" stop-color="#0E6B38"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#dsSm)">
          <rect x="86" y="48" width="124" height="160" rx="18" fill="#33C481"/>
          <rect x="86" y="88" width="62" height="40" fill="#21A366"/>
          <rect x="148" y="88" width="62" height="40" fill="#188C54"/>
          <rect x="86" y="128" width="62" height="40" fill="#107C41"/>
          <rect x="148" y="128" width="62" height="40" fill="#185C37"/>
          <path d="M86 168 H210 V190 C210 200 202 208 192 208 H104 C94 208 86 200 86 190 Z" fill="#105931"/>
        </g>
        <g filter="url(#ds)">
          <rect x="44" y="76" width="104" height="104" rx="22" fill="url(#exG)"/>
          <path d="M76 104 L116 152 M116 104 L76 152" stroke="#FFFFFF" stroke-width="13" stroke-linecap="round"/>
        </g>`,
    }),
  },

  // ── 49. Microsoft PowerPoint (1:1 macOS 分层立体幻灯片) ──
  {
    id: 'powerpoint',
    procs: ['powerpnt'],
    svg: macTile({
      light: true,
      extraDefs: `${pearlBg.def}
        <linearGradient id="ppR" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#EB6540"/><stop offset="100%" stop-color="#B83316"/></linearGradient>`,
      bg: pearlBg.rect,
      body: `
        <g filter="url(#dsSm)">
          <circle cx="144" cy="128" r="68" fill="#D24726"/>
          <path d="M144 60 A68 68 0 0 1 212 128 H144 Z" fill="#FF8F6B"/>
          <path d="M144 60 A68 68 0 0 0 76 128 H144 Z" fill="#ED6C47"/>
        </g>
        <g filter="url(#ds)">
          <rect x="44" y="76" width="104" height="104" rx="22" fill="url(#ppR)"/>
          <path d="M80 154 V102 H104 C117 102 124 109 124 120 C124 131 117 138 104 138 H80" fill="none" stroke="#FFFFFF" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
        </g>`,
    }),
  },

  // ── 50. 酷狗音乐 ──
  {
    id: 'kugou',
    procs: ['kugou'],
    svg: (() => {
      const b = gradBg('bg', '#4BB8FF', '#128CFF', '#0062E6');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <circle cx="128" cy="128" r="72" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="10"/>
            <path d="M96 80 V176 M164 82 L106 128 L166 176" fill="none" stroke="#FFFFFF" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
          </g>`,
      });
    })(),
  },

  // ── 51. TIM ──
  {
    id: 'tim',
    procs: ['tim'],
    svg: (() => {
      const b = gradBg('bg', '#45C3FF', '#1E8BFF', '#0E63E6');
      return macTile({
        extraDefs: b.def,
        bg: b.rect,
        body: `
          <g filter="url(#ds)">
            <path d="M70 112 C70 78 96 58 128 58 C160 58 186 78 186 112 C186 144 162 164 134 166 L94 196 L100 162 C80 152 70 134 70 112 Z" fill="#FFFFFF"/>
            <circle cx="106" cy="112" r="9" fill="#1E8BFF"/>
            <circle cx="150" cy="112" r="9" fill="#1E8BFF"/>
          </g>`,
      });
    })(),
  },
];

const iconsMap = {};
for (const spec of ICON_SPECS) {
  const rel = `icons/${spec.id}.svg`;
  fs.writeFileSync(path.join(PACK_DIR, rel), spec.svg, 'utf8');
  for (const p of spec.procs) {
    iconsMap[`exe:${p.toLowerCase()}`] = rel;
  }
}

const packMeta = {
  id: 'tahoe-squircle',
  name: 'MacGlass Tahoe 1:1 苹果圆角磁贴',
  description: '51 套 1:1 复刻 macOS 立体光影美学圆角磁贴，覆盖 90+ 常用国产与开发软件',
  version: 2,
  icons: iconsMap,
};
fs.writeFileSync(path.join(PACK_DIR, 'pack.json'), JSON.stringify(packMeta, null, 2), 'utf8');
console.log(`Generated ${ICON_SPECS.length} 1:1 macOS SVG icons (${Object.keys(iconsMap).length} exe mappings) in ${PACK_DIR}`);
