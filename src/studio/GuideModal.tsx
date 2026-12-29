import React, { useEffect } from 'react';
import { Bell, BookOpen, Download, Hand, Keyboard, Sparkles, X } from 'lucide-react';

interface GuideModalProps {
  currentVersion: string;
  hasUpdate: boolean;
  onOpenReminders: () => void;
  onOpenUpdate: () => void;
  onOpenWhatsNew: () => void;
  onClose: () => void;
}

export default function GuideModal({
  currentVersion,
  hasUpdate,
  onOpenReminders,
  onOpenUpdate,
  onOpenWhatsNew,
  onClose,
}: GuideModalProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1100,
        background: 'rgba(6, 9, 16, 0.72)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(760px, 100%)',
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 16,
          background: '#151924',
          border: '1px solid rgba(255,255,255,0.14)',
          boxShadow: '0 24px 60px rgba(0,0,0,0.6)',
          color: '#e2e8f0',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '15px 18px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <BookOpen size={17} color="#ff844b" />
            <span style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
              万物桌宠 AnyPet · 使用指南
            </span>
            <span
              style={{
                fontSize: 11,
                padding: '2px 7px',
                borderRadius: 99,
                background: 'rgba(255, 132, 75, 0.16)',
                color: '#ffd3bd',
              }}
            >
              v{currentVersion}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: '1px solid rgba(255,255,255,0.12)',
              background: 'rgba(255,255,255,0.05)',
              color: '#cbd5e1',
              borderRadius: 8,
              padding: 5,
              cursor: 'pointer',
              display: 'inline-flex',
            }}
          >
            <X size={15} />
          </button>
        </div>

        {/* Content Grid */}
        <div
          style={{
            padding: '16px 18px',
            overflowY: 'auto',
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: 12,
          }}
        >
          <GuideCard
            icon={<Sparkles size={15} color="#ff844b" />}
            title="1. 三步把任意照片变桌宠"
            items={[
              '拖入照片、点击「上传照片」，或直接按 Ctrl+V 粘贴截图即可导入。',
              'AI 智能抠图在本机运行，首次使用需联网下载模型。也可离线使用纯色秒抠、橡皮擦和恢复画笔。',
              '「转卡通桌宠」会把原照发送至你配置的在线服务，可生成待机、行走、睡觉和互动四种姿态。同一次编辑中可切回已生成的风格。',
              '杯子、玩偶、石头等静物强烈推荐开启「点睛成精小眼睛」，可在右侧预览框直接拖动眼睛位置。',
            ]}
          />

          <GuideCard
            icon={<Hand size={15} color="#38bdf8" />}
            title="2. 桌面趣味互动与隐藏玩法"
            items={[
              '左键拎起抛甩：拖起桌宠甩向任意方向，触发 2.5D 果冻弹性形变与墙壁回弹。',
              '来回抚摸头顶：鼠标在头顶左右轻扫，触发开心表情、爱心粒子与撒娇气泡。',
              '单击戳一戳，双击连跳，按住约 0.6 秒抱抱。连续戳会生气，摸摸头就能和好。向伙伴用力抛出可以触发连锁碰撞。',
              '右键选「陪它玩」里的弹力球、小零食或纸箱。拖动玩具改变位置，点球再扔，点纸箱让它跳出来，右键玩具收起。',
              '右键或在衣柜打开「性格与档案」，选择性格、填写专属台词、查看心情和亲密度。分身不会单独积累进度。',
              '右键桌宠：可实时调体型、活泼度、克隆分身、编辑造型、收回衣柜，或在多宠时点击「立刻偷袭其他桌宠」。',
            ]}
          />

          <GuideCard
            icon={<Keyboard size={15} color="#a78bfa" />}
            title="3. 办公防打扰与快捷键"
            items={[
              '全局老板键 Ctrl+Alt+H：任意界面下秒收所有桌宠，忙完再按一次一键恢复刚才的桌宠阵容。',
              '「可互动 / 防误触」：开启防误触后桌宠半透明且完全穿透鼠标，写代码/打游戏零干扰。',
              '「全屏漫游 / 底栏行走」：自由切换屏幕全域漫步或仅沿底部任务栏行走。',
              '关闭主窗口后桌宠依然常驻桌面，双击系统托盘图标可随时打开工坊，右键托盘可开启「开机自动启动」。',
            ]}
          />

          <GuideCard
            icon={<Bell size={15} color="#4ade80" />}
            title="4. 自定义提醒、分享与更新"
            items={[
              '点击顶栏「提醒」可自定义每日定点提醒（吃饭/下班/早睡，支持仅工作日）与间隔循环提醒（喝水/活动颈椎）。',
              '在衣柜可导入或导出 .anypet 分享包。原始照片、自定义台词和互动记录默认不导出，分享前请检查桌宠形象本身。',
              '启动后约 5 秒会检查更新。点击顶栏版本号 →「检查更新」，也可以随时手动检查。',
              '开启「自动下载更新」后，新安装包会在后台下载。收到通知后打开更新面板，点击「立即安装并重启」。未开启时请先点「立即下载更新」。',
              '若检查或下载失败，可从 GitHub 的最新正式版下载 AnyPet-Setup 安装包，退出桌宠后覆盖安装。升级前可备份本机的 anypet-data 文件夹。',
            ]}
          />
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 18px',
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenReminders();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '7px 12px',
                borderRadius: 9,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#cbd5e1',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <Bell size={13} />
              去配置定时提醒
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenUpdate();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '7px 12px',
                borderRadius: 9,
                border: hasUpdate
                  ? '1px solid rgba(255, 132, 75, 0.5)'
                  : '1px solid rgba(255,255,255,0.14)',
                background: hasUpdate
                  ? 'rgba(255, 132, 75, 0.16)'
                  : 'rgba(255,255,255,0.05)',
                color: hasUpdate ? '#ffd3bd' : '#cbd5e1',
                fontSize: 12,
                fontWeight: hasUpdate ? 700 : 500,
                cursor: 'pointer',
              }}
            >
              <Download size={13} />
              {hasUpdate ? '发现新版本 · 立即更新' : '检查更新'}
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenWhatsNew();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '7px 12px',
                borderRadius: 9,
                border: '1px solid rgba(255,255,255,0.14)',
                background: 'rgba(255,255,255,0.05)',
                color: '#cbd5e1',
                fontSize: 12,
                cursor: 'pointer',
              }}
            >
              <Sparkles size={13} />
              近期更新
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '7px 18px',
              borderRadius: 9,
              border: 'none',
              background: 'linear-gradient(135deg, #ff844b, #ff5e62)',
              color: '#fff',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            知道了
          </button>
        </div>
      </div>
    </div>
  );
}

function GuideCard({
  icon,
  title,
  items,
}: {
  icon: React.ReactNode;
  title: string;
  items: string[];
}) {
  return (
    <div
      style={{
        padding: '13px 14px',
        borderRadius: 12,
        background: 'rgba(255,255,255,0.035)',
        border: '1px solid rgba(255,255,255,0.09)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, fontWeight: 700, color: '#f8fafc' }}>
        {icon}
        <span>{title}</span>
      </div>
      <ul
        style={{
          margin: 0,
          paddingLeft: 16,
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          fontSize: 12,
          lineHeight: 1.55,
          color: '#cbd5e1',
        }}
      >
        {items.map((text, idx) => (
          <li key={idx}>{text}</li>
        ))}
      </ul>
    </div>
  );
}
