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
 * Bundled release history is available offline in the update center.
 * Keep newest versions at the top.
 */
export const CHANGELOG_RELEASES: ChangelogRelease[] = [
  {
    version: '1.8.2',
    date: '2026-12-31',
    items: [
      { type: 'feat', text: '工坊顶栏新增「设置」。点击地球图标，在简体中文和英文之间切换，重启后保留选择' },
      { type: 'improve', text: '工坊、桌宠菜单和托盘同步切换语言，新通知和新添加的提醒模板使用当前语言' },
      { type: 'improve', text: '首次创建衣柜时，英文系统默认使用英文，其他系统默认使用中文。旧衣柜保留中文，已有名称、台词和提醒内容保持原文' },
    ],
  },
  {
    version: '1.8.1',
    date: '2026-12-30',
    items: [
      { type: 'feat', text: '衣柜支持批量投放、收回主宠和分身，也可以单独收回分身' },
      { type: 'feat', text: '提醒里新增番茄钟，可设置专注时间、轮间休息和轮数。每条提醒可指定传话桌宠' },
      { type: 'improve', text: '午餐、下班、睡觉、喝水改为按需添加的模板。已启用或修改过的提醒继续保留' },
      { type: 'improve', text: '右键展开「互动」可调整问候、碰撞与打闹，多宠时可手动偷袭。在线重绘的高级服务商配置默认折叠' },
      { type: 'improve', text: '本地抠图支持并行下载和清除模型缓存，推理线程空闲两分钟后释放。按需加载姿态，锁屏时暂停绘制，电池供电时降低绘制频率' },
      { type: 'improve', text: '更新中心可离线查看更新日志。发现新版本时会等编辑或弹窗结束再提醒，安装包体积更小' },
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-30',
    items: [
      { type: 'feat', text: '右键空闲主宠，点「双宠接球」选一位伙伴。球传回来才算一局，点球或拖走任意一只就能中止' },
      { type: 'feat', text: '同一对伙伴完成第 3 局时一起庆祝一次。改名保留局数，删除任意一只会清除配对记录。只有发起的桌宠记一次接球' },
      { type: 'feat', text: '衣柜导入 .anypet 文件前先看主图、姿态和可选内容。默认只把名字和外观加入衣柜，可另选性格与活力、原照、台词、成长或立即投放' },
      { type: 'improve', text: '继续使用 v1 分享包，导入前检查图片和容量。取消不会保存。伙伴局数、回忆和邀玩状态都留在本机' },
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-29',
    items: [
      { type: 'feat', text: '在造物工坊手动保存本机草稿，下次从「草稿箱」继续修图。原照、四姿态、裁切和眼睛位置一起保留。编辑老宠时，点「保存修改并同步到桌面」才更新衣柜' },
      { type: 'feat', text: '只想换睡姿？选中「睡觉」再点「替换此姿态」，导入透明 PNG。确认前可对比，替换后可撤回，无需重新生成整组' },
      { type: 'feat', text: '用「姿态对齐」叠看待机图，调整大小和脚底线。保存草稿后，下次还能接着调' },
      { type: 'improve', text: '智能抠图分别显示本地运行时和模型状态。下载可停止，断网后保留画布和画笔修改。模型缓存成功后可离线抠图' },
      { type: 'improve', text: '在线重绘前可核对服务商、接收地址、模型、发送图片和费用提示。每次确认只提交一次，失败后不会自动重试' },
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-29',
    items: [
      { type: 'feat', text: '从托盘把全体桌宠移到光标所在屏，或固定到指定屏。拔掉固定屏会暂回主屏，找不到桌宠时可选「召回到当前屏」' },
      { type: 'feat', text: '右键桌宠或打开托盘，在「活动区域」选择全工作区、靠底栏或自定义画框。漫游、贴地和追球都在选定范围内' },
      { type: 'feat', text: '右键选「陪我专注」，让桌宠在角落陪你 25 分钟、50 分钟或自定时长。定时提醒照常发送，可勾选「本次静音」，也能从托盘提前结束' },
      { type: 'improve', text: '休眠计入专注时间，同时到点的提醒合并显示。全部收纳后保持安静，恢复时不追发错过的间隔提醒和专注结束提示' },
      { type: 'fix', text: '时钟回拨或改回原定时间后，同一次运行中已响过的每日提醒不会在当天同一时刻重复。唤醒时会核对校时结果，避免重复间隔提醒' },
      { type: 'fix', text: '打开托盘菜单后再按老板键或拔掉副屏，旧菜单不会反向收放桌宠或丢掉固定屏。旧的结束按钮也不会误停新一轮专注' },
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-29',
    items: [
      { type: 'feat', text: '在「性格与档案」开启「记录近期互动」，回看最近七天的互动和最多 20 条里程碑。满级后也能积累回忆，点「再玩一次」可放出玩具' },
      { type: 'feat', text: '可另开「主动邀玩」。昨天玩过玩具，今天启动满 90 秒后，空闲的桌宠才可能邀请你。全桌面每天最多一次，8 秒不答就收起' },
      { type: 'improve', text: '两个开关默认关闭。回忆只存在本机，不进入分享包。可单独清除一只宠物及本机快照里的回忆，保留亲密度和累计次数' },
    ],
  },
  {
    version: '1.4.2',
    date: '2026-12-29',
    items: [
      { type: 'improve', text: '全部收纳后舞台停止绘制，恢复时重新计时。打开工坊时暂不加载 AI 抠图引擎，选用智能抠图时再加载' },
      { type: 'improve', text: '调整音效、修改台词不再重写图片。衣柜使用缩略图，编辑或勾选原照分享时才把所选原照交给相应操作' },
      { type: 'improve', text: 'API 密钥由系统保护，设置页可替换或清除。系统保护不可用时可仅本次使用，旧密钥迁移失败时会提示' },
    ],
  },
  {
    version: '1.4.1',
    date: '2026-12-29',
    items: [
      { type: 'feat', text: '衣柜新增「本机快照与恢复」，可找回最近两份可用存档，也可以只恢复成长记录。快照包含私人图片，可在本机清理' },
      { type: 'fix', text: '存档读取失败时暂停保存，保留原文件。缺少主图的宠物可单独补图，其他宠物仍可使用' },
      { type: 'improve', text: '今后更新时，下载完成、复用缓存和安装前都会核对 GitHub 官方 SHA-256 清单。暂时无法校验时保留下载，可稍后重试' },
    ],
  },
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
