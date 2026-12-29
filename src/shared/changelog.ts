export const GITHUB_OWNER = 'JensenHeDev';
export const GITHUB_REPO = 'anypet';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

export type ChangelogTag = 'feat' | 'improve' | 'fix';

export interface ChangelogItem {
  type: ChangelogTag;
  text: string;
}

export interface ChangelogRelease {
  version: string;
  date: string;
  items: ChangelogItem[];
}

export function normalizeSemver(raw: string): string {
  return raw.trim().replace(/^v/i, '').split('-')[0] || '0.0.0';
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeSemver(a)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeSemver(b)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

export function getReleaseTagUrl(version: string): string {
  return `${GITHUB_RELEASES_URL}/tag/v${normalizeSemver(version)}`;
}

/**
 * Structured release notes bundled with the app so the post-update "What's New"
 * dialog opens instantaneously offline and supports multi-version aggregation.
 * Keep newest versions at the top.
 */
export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: '1.4.0',
    date: '2026-12-29',
    items: [
      { type: 'feat', text: '在衣柜或桌宠右键菜单打开「性格与档案」，为每只宠物挑选六种性格之一，设置专属台词，查看心情与五级亲密度' },
      { type: 'feat', text: '双击连跳、长按抱抱、连续戳会闹脾气。摸摸头就能和好，小睡后还会自己醒来伸懒腰' },
      { type: 'feat', text: '右键桌宠，在「陪它玩」里选弹力球、小零食或纸箱。玩具可拖动，右键玩具即可收起' },
      { type: 'feat', text: '用力抛出桌宠可以撞飞伙伴，触发连锁碰撞。右键可单独关闭碰撞或主动问候' },
      { type: 'improve', text: '多宠会跟随、结伴玩耍和同步跳跃，随机打闹不再打断小睡' },
      { type: 'improve', text: '导出宠物包时，原始照片、自定义台词和成长记录均需单独勾选才会分享' },
      { type: 'improve', text: '旧宠物按活泼度获得初始性格，之后可单独调整。成长记录保存在本机，临时分身不计入进度' },
    ],
  },
  {
    version: '1.3.1',
    date: '2026-11-28',
    items: [
      {
        type: 'feat',
        text: '新增更新后「What\'s New」弹窗：升级重启后自动展示本次及跨版本更新内容，支持随时在关于页回看近期更新',
      },
      {
        type: 'feat',
        text: '关于与更新面板升级：新增自动后台下载更新开关、官方网站 / 更新日志 / 近期更新快捷入口与可永久关闭的 GitHub Star 引导横幅',
      },
      {
        type: 'improve',
        text: '检查更新新增三级自动兜底（API → GitHub 网页免限流通道 → 国内加速镜像），彻底解决共享代理 IP 触发 403 限流与国内直连超时问题',
      },
      {
        type: 'improve',
        text: '定时提醒升级为 1 秒精准调度并支持保存后立即生效，同步新增 Windows 原生系统通知兜底，不再漏看提醒',
      },
      {
        type: 'fix',
        text: '修复多宠贴贴/打闹或摸头时普通互动气泡覆盖正在显示的提醒气泡的问题',
      },
      {
        type: 'fix',
        text: '修复桌宠舞台窗口未点击前提醒音效可能被 Chromium 自动播放策略静音的问题',
      },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-11-28',
    items: [
      {
        type: 'feat',
        text: 'AI 转卡通支持一键生成 4 动作多姿态精灵图（待机/行走/睡觉/互动），原照锁定且同会话切回已生成风格 0 费用秒切',
      },
      {
        type: 'feat',
        text: '新增桌宠日常互动对话气泡与自定义每日定点 / 间隔循环定时提醒',
      },
      {
        type: 'feat',
        text: '新增全局老板键 Ctrl+Alt+H 一键收纳与恢复桌宠、.anypet 宠物包导入导出及应用内一键覆盖升级',
      },
      {
        type: 'improve',
        text: '新增内置使用指南弹窗与系统托盘开机自动启动开关',
      },
    ],
  },
  {
    version: '1.2.0',
    date: '2026-11-28',
    items: [
      {
        type: 'feat',
        text: '新增全屏无规则漫游模式与多宠自动互动（贴贴、偷袭、撞飞）',
      },
      {
        type: 'improve',
        text: '优化造物工坊防重复点击、本地抠图缓存与 AI 接口配置弹窗体验',
      },
    ],
  },
  {
    version: '1.0.0',
    date: '2026-11-28',
    items: [
      {
        type: 'feat',
        text: '万物桌宠 AnyPet 首个版本发布：任意照片离线 AI 抠图，秒变 2.5D 果冻物理桌面宠物',
      },
    ],
  },
];

export function getReleasesSince(
  fromVersion: string | undefined,
  toVersion: string
): ChangelogRelease[] {
  const normTo = normalizeSemver(toVersion);
  if (!fromVersion) {
    const exact = CHANGELOG_RELEASES.filter((r) => compareSemver(r.version, normTo) === 0);
    return exact.length > 0 ? exact : CHANGELOG_RELEASES.slice(0, 1);
  }
  const normFrom = normalizeSemver(fromVersion);
  const matched = CHANGELOG_RELEASES.filter(
    (r) => compareSemver(r.version, normFrom) > 0 && compareSemver(r.version, normTo) <= 0
  );
  if (matched.length > 0) return matched;
  const exact = CHANGELOG_RELEASES.filter((r) => compareSemver(r.version, normTo) === 0);
  return exact.length > 0 ? exact : CHANGELOG_RELEASES.slice(0, 1);
}

export function getRecentReleases(limit = 5): ChangelogRelease[] {
  return CHANGELOG_RELEASES.slice(0, Math.max(1, limit));
}
