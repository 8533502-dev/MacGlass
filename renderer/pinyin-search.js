// 零依赖中文拼音全拼 / 首字母 + 英文驼峰缩写极速搜索（供启动台与聚焦搜索共用）
(() => {
  // 常用应用与系统工具汉字全拼表（覆盖高频国产与系统软件，支持输 weixin / wx、douyin / dy、wyy 等秒搜）
  const FULL_PY = {
    微: 'wei', 信: 'xin', 抖: 'dou', 音: 'yin', 腾: 'teng', 讯: 'xun', 飞: 'fei', 书: 'shu',
    钉: 'ding', 网: 'wang', 易: 'yi', 云: 'yun', 乐: 'le', 酷: 'ku', 狗: 'gou', 我: 'wo',
    汽: 'qi', 水: 'shui', 虎: 'hu', 牙: 'ya', 斗: 'dou', 鱼: 'yu', 哔: 'bi', 哩: 'li',
    爱: 'ai', 奇: 'qi', 艺: 'yi', 优: 'you', 芒: 'mang', 果: 'guo', 视: 'shi', 频: 'pin',
    百: 'bai', 度: 'du', 盘: 'pan', 阿: 'a', 里: 'li', 夸: 'kua', 克: 'ke', 迅: 'xun', 雷: 'lei',
    剪: 'jian', 映: 'ying', 美: 'mei', 图: 'tu', 秀: 'xiu', 醒: 'xing', 画: 'hua', 板: 'ban',
    金: 'jin', 山: 'shan', 文: 'wen', 档: 'dang', 表: 'biao', 格: 'ge', 演: 'yan', 示: 'shi',
    备: 'bei', 忘: 'wang', 录: 'lu', 计: 'ji', 算: 'suan', 器: 'qi', 终: 'zhong', 端: 'duan',
    设: 'she', 置: 'zhi', 系: 'xi', 统: 'tong', 访: 'fang', 达: 'da', 机: 'ji', 启: 'qi',
    动: 'dong', 台: 'tai', 开: 'kai', 始: 'shi', 浏: 'liu', 览: 'lan', 记: 'ji', 事: 'shi',
    本: 'ben', 任: 'ren', 务: 'wu', 管: 'guan', 理: 'li', 控: 'kong', 制: 'zhi', 中: 'zhong',
    心: 'xin', 邮: 'you', 箱: 'xiang', 日: 'ri', 历: 'li', 时: 'shi', 钟: 'zhong', 闹: 'nao',
    相: 'xiang', 册: 'ce', 照: 'zhao', 片: 'pian', 录: 'lu', 屏: 'ping', 截: 'jie', 贴: 'tie',
    游: 'you', 戏: 'xi', 平: 'ping', 助: 'zhu', 手: 'shou', 加: 'jia', 速: 'su', 雷: 'lei',
    神: 'shen', 奇: 'qi', 游: 'you', 联: 'lian', 盟: 'meng', 英: 'ying', 雄: 'xiong', 王: 'wang',
    者: 'zhe', 荣: 'rong', 耀: 'yao', 原: 'yuan', 崩: 'beng', 坏: 'huai', 铁: 'tie', 道: 'dao',
    工: 'gong', 具: 'ju', 开: 'kai', 发: 'fa', 代: 'dai', 码: 'ma', 编: 'bian', 辑: 'ji',
    笔: 'bi', 思: 'si', 维: 'wei', 导: 'dao', 翻: 'fan', 译: 'yi', 词: 'ci', 典: 'dian',
    输: 'shu', 入: 'ru', 法: 'fa', 搜: 'sou', 狗: 'gou', 压: 'ya', 缩: 'suo', 解: 'jie',
    远: 'yuan', 程: 'cheng', 桌: 'zhuo', 面: 'mian', 向: 'xiang', 葵: 'kui', 壁: 'bi', 纸: 'zhi',
    引: 'yin', 擎: 'qing', 驱: 'qu', 动: 'dong', 罗: 'luo', 技: 'ji', 商: 'shang', 店: 'dian',
    应: 'ying', 用: 'yong', 程: 'cheng', 序: 'xu', 坞: 'wu', 菜: 'cai', 单: 'dan', 栏: 'lan',
    安: 'an', 全: 'quan', 卫: 'wei', 士: 'shi', 火: 'huo', 绒: 'rong', 杀: 'sha', 毒: 'du',
    清: 'qing', 蓝: 'lan', 牙: 'ya', 声: 'sheng', 麦: 'mai', 风: 'feng', 播: 'bo', 放: 'fang',
    快: 'kuai', 小: 'xiao', 红: 'hong', 豆: 'dou', 包: 'bao', 智: 'zhi', 谱: 'pu', 通: 'tong',
    义: 'yi', 千: 'qian', 问: 'wen', 秘: 'mi', 塔: 'ta', 极: 'ji', 客: 'ke', 企: 'qi', 业: 'ye',
    会: 'hui', 议: 'yi', 播: 'bo', 伴: 'ban', 侣: 'lv', 官: 'guan', 方: 'fang', 客: 'ke', 户: 'hu',
    端: 'duan', 盒: 'he', 子: 'zi', 宝: 'bao', 酷: 'ku', 极: 'ji', 速: 'su', 版: 'ban',
  };

  // 全量 20,000+ 常用汉字按 GB2312 拼音首字母分界字（基于浏览器原生 zh-CN-u-co-pinyin 排序，零外部词库）
  const BOUNDARIES = [
    ['a', '阿'], ['b', '芭'], ['c', '擦'], ['d', '搭'], ['e', '蛾'], ['f', '发'],
    ['g', '噶'], ['h', '哈'], ['j', '击'], ['k', '喀'], ['l', '垃'], ['m', '妈'],
    ['n', '拿'], ['o', '哦'], ['p', '啪'], ['q', '期'], ['r', '然'], ['s', '撒'],
    ['t', '塌'], ['w', '挖'], ['x', '昔'], ['y', '压'], ['z', '匝'],
  ];
  const collator = typeof Intl !== 'undefined' && Intl.Collator
    ? new Intl.Collator('zh-Hans-CN-u-co-pinyin')
    : null;

  const charInitialCache = new Map();
  function charInitial(ch) {
    if (FULL_PY[ch]) return FULL_PY[ch][0];
    if (charInitialCache.has(ch)) return charInitialCache.get(ch);
    let res = '';
    if (collator && ch >= '\u4e00' && ch <= '\u9fff') {
      let lo = 0, hi = BOUNDARIES.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (collator.compare(ch, BOUNDARIES[mid][1]) >= 0) {
          res = BOUNDARIES[mid][0];
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
    }
    charInitialCache.set(ch, res);
    return res;
  }

  const indexCache = new Map();
  function buildIndex(text) {
    const raw = String(text || '');
    if (indexCache.has(raw)) return indexCache.get(raw);
    const lower = raw.toLowerCase();
    let initials = '';
    let full = '';
    // 同步提取英文单词/驼峰首字母（如 WeGame -> wg, Clash Verge -> cv, Visual Studio Code -> vsc）
    const tokens = raw.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^a-zA-Z0-9\u4e00-\u9fff]+/).filter(Boolean);
    let engInit = '';
    for (const tk of tokens) {
      if (/^[a-zA-Z]/.test(tk)) engInit += tk[0].toLowerCase();
    }
    for (const ch of raw) {
      if (ch >= '\u4e00' && ch <= '\u9fff') {
        const ini = charInitial(ch);
        initials += ini;
        full += FULL_PY[ch] || ini;
      } else if (/[a-zA-Z0-9]/.test(ch)) {
        const c = ch.toLowerCase();
        initials += c;
        full += c;
      }
    }
    const idx = { lower, initials, full, engInit };
    if (indexCache.size > 1200) indexCache.clear();
    indexCache.set(raw, idx);
    return idx;
  }

  function score(text, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return 1;
    const idx = buildIndex(text);
    if (idx.lower === q) return 100;
    if (idx.lower.startsWith(q)) return 90;
    if (idx.lower.includes(q)) return 75;
    if (idx.engInit && idx.engInit.startsWith(q)) return 82;
    if (idx.initials && idx.initials.startsWith(q)) return 80;
    if (idx.full && idx.full.startsWith(q)) return 78;
    if (idx.initials && idx.initials.includes(q)) return 65;
    if (idx.full && idx.full.includes(q)) return 60;
    // 子序列容错匹配（如 wxk -> 微信开发者工具）
    if (q.length >= 2 && idx.initials) {
      let qi = 0;
      for (let i = 0; i < idx.initials.length && qi < q.length; i++) {
        if (idx.initials[i] === q[qi]) qi++;
      }
      if (qi === q.length) return 45;
    }
    return 0;
  }

  function match(text, query) {
    return score(text, query) > 0;
  }

  window.mgPinyin = { score, match, buildIndex };
})();
