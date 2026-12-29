import React, { useEffect, useState } from 'react';
import {
  Bell,
  Compass,
  Copy,
  Download,
  Edit3,
  Eye,
  HelpCircle,
  Inbox,
  LocateFixed,
  Lock,
  RotateCcw,
  Share2,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AppStatePayload,
  AutoImportPayload,
  PetProfile,
  StudioModalTarget,
  UpdateStatePayload,
} from '../shared/types';
import { GITHUB_REPO_URL, compareSemver } from '../shared/changelog';
import CompanionDialog from './CompanionDialog';
import { personality, traits, levelOf } from '../shared/companion';
import CutoutEditor from './CutoutEditor';
import GuideModal from './GuideModal';
import RemindersModal from './RemindersModal';
import UpdateModal from './UpdateModal';
import WhatsNewModal from './WhatsNewModal';

type TabKey = 'workshop' | 'wardrobe';

export default function StudioApp() {
  const [tab, setTab] = useState<TabKey>('workshop');
  const [state, setState] = useState<AppStatePayload>({
    pets: [],
    settings: {
      lockedClickThrough: false,
      soundEnabled: true,
      groundOffset: 0,
      movementMode: 'roam',
      bubblesEnabled: true,
      reminders: [],
      lastStowedPetIds: [],
      aiCartoon: {
        provider: 'volcengine',
        apiKey: '',
        baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
        model: 'doubao-seedream-5-0-260128',
      },
    },
  });
  const [editingPet, setEditingPet] = useState<PetProfile | null>(null);
  const [autoImport, setAutoImport] = useState<AutoImportPayload | null>(null);
  const [sharingId, setSharingId] = useState<string>();
  const [activeModal, setActiveModal] = useState<StudioModalTarget | null>(() => {
    const id = new URLSearchParams(window.location.search).get('profile');
    return id ? `profile:${id}` : null;
  });
  const [whatsNewMode, setWhatsNewMode] = useState<'post-update' | 'history'>('history');
  const [whatsNewPrevVersion, setWhatsNewPrevVersion] = useState<string | undefined>(undefined);
  const [wardrobeToast, setWardrobeToast] = useState<{ text: string; isError?: boolean } | null>(
    null
  );
  const [updateState, setUpdateState] = useState<UpdateStatePayload>({
    stage: 'idle',
    currentVersion: '1.4.0',
  });

  const showWardrobeToast = (text: string, isError = false) => {
    setWardrobeToast({ text, isError });
    window.setTimeout(() => {
      setWardrobeToast((curr) => (curr?.text === text ? null : curr));
    }, 3200);
  };

  useEffect(() => {
    let mounted = true;
    Promise.all([window.anypet.getState(), window.anypet.getUpdateState()]).then(
      ([initial, initialUpdate]) => {
        if (!mounted) return;
        setState(initial);
        setUpdateState(initialUpdate);

        const lastSeen = initial.settings.lastSeenVersion;
        const currVer = initialUpdate.currentVersion;
        if (currVer && (!lastSeen || compareSemver(currVer, lastSeen) > 0)) {
          setWhatsNewPrevVersion(lastSeen);
          setWhatsNewMode('post-update');
          setActiveModal((curr) => curr ?? 'whatsnew');
        }
      }
    );

    window.anypet.consumePendingImport().then((pending) => {
      if (mounted && pending) {
        setEditingPet(null);
        setTab('workshop');
        setAutoImport(pending);
      }
    });

    const offAutoImport = window.anypet.onAutoImport((payload) => {
      if (!mounted) return;
      setEditingPet(null);
      setTab('workshop');
      setAutoImport(payload);
    });

    const offState = window.anypet.onStateChanged((next) => {
      if (mounted) setState(next);
    });

    const offProgress = window.anypet.onProgress((id, progress) => {
      setState(curr => ({ ...curr, pets: curr.pets.map(p => p.id === id ? { ...p, progress } : p) }));
    });

    const offUpdate = window.anypet.onUpdateState((next) => {
      if (mounted) setUpdateState(next);
    });

    const offOpenModal = window.anypet.onStudioOpenModal((modal) => {
      if (!mounted) return;
      if (modal === 'whatsnew') {
        setWhatsNewMode('history');
      }
      setSharingId(undefined);
      setActiveModal(modal);
    });

    const offEdit = window.anypet.onStudioEditPet((petId) => {
      setState((curr) => {
        const found = curr.pets.find((p) => p.id === petId) ?? null;
        if (found) {
          const target = found.clonedFrom
            ? curr.pets.find((p) => p.id === found.clonedFrom) ?? found
            : found;
          setEditingPet(target);
          setTab('workshop');
        }
        return curr;
      });
    });

    return () => {
      mounted = false;
      offAutoImport();
      offState();
      offProgress();
      offUpdate();
      offOpenModal();
      offEdit();
    };
  }, []);

  const mainPets = state.pets.filter((p) => !p.clonedFrom);
  const clonesByMainId = new Map<string, PetProfile[]>();
  for (const pet of state.pets) {
    if (pet.clonedFrom && pet.active) {
      const list = clonesByMainId.get(pet.clonedFrom) ?? [];
      list.push(pet);
      clonesByMainId.set(pet.clonedFrom, list);
    }
  }
  const activeCount = state.pets.filter((p) => p.active).length;
  const enabledReminderCount = (state.settings.reminders ?? []).filter((r) => r.enabled).length;
  const stowedValidCount = (state.settings.lastStowedPetIds ?? []).filter((id) =>
    mainPets.some((p) => p.id === id)
  ).length;
  const hasNewUpdate =
    updateState.stage === 'available' || updateState.stage === 'downloaded';

  const handleImportPack = async () => {
    const res = await window.anypet.importPetPack();
    if (res.canceled) return;
    if (res.ok) {
      showWardrobeToast(`已导入宠物「${res.petName || '新萌宠'}」并投放到桌面！`);
    } else {
      showWardrobeToast(res.error || '导入宠物包失败', true);
    }
  };

  const showStarBanner = !state.settings.starPromptDismissed;

  const handleDismissStar = () => {
    void window.anypet.updateSettings({ starPromptDismissed: true });
  };

  const handleStarClick = () => {
    void window.anypet.openExternalUrl(GITHUB_REPO_URL);
    void window.anypet.updateSettings({ starPromptDismissed: true });
    if (activeCount > 0) {
      void window.anypet.testPetBubble({
        text: '⭐ 谢谢主人的 Star，爱你哟~',
        tone: 'reminder',
        durationMs: 6500,
      });
    }
  };

  const openWhatsNewHistory = () => {
    setWhatsNewMode('history');
    setActiveModal('whatsnew');
  };

  const handleCloseWhatsNew = () => {
    const currVer = updateState.currentVersion;
    const lastSeen = state.settings.lastSeenVersion;
    if (
      whatsNewMode === 'post-update' ||
      (currVer && (!lastSeen || compareSemver(currVer, lastSeen) > 0))
    ) {
      void window.anypet.updateSettings({ lastSeenVersion: currVer });
    }
    setActiveModal(null);
  };

  const profileId = activeModal?.startsWith('profile:') ? activeModal.slice('profile:'.length) : undefined;
  const dialogPet = mainPets.find(p => p.id === (sharingId ?? profileId));

  return (
    <div
      style={{
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'linear-gradient(160deg, #10131a 0%, #171b26 100%)',
        color: '#f1f5f9',
        padding: 18,
        boxSizing: 'border-box',
        gap: 14,
      }}
    >
      {/* Header Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 12,
              background: 'linear-gradient(135deg, #ff844b, #ff5e62)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 20,
              boxShadow: '0 6px 16px rgba(255, 108, 75, 0.35)',
            }}
          >
            🐾
          </div>
          <div>
            <div style={{ fontWeight: 800, fontSize: 17, letterSpacing: 0.3 }}>
              万物桌宠 AnyPet
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              桌面正在活跃：{activeCount} 只 · 双击连跳 / 长按抱抱 / 右键陪它玩
            </div>
          </div>
        </div>

        {/* Navigation & Quick Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            onClick={() => setTab('workshop')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 10,
              border: tab === 'workshop' ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.1)',
              background: tab === 'workshop' ? 'rgba(255,132,75,0.2)' : 'rgba(255,255,255,0.05)',
              color: tab === 'workshop' ? '#ffc3a6' : '#cbd5e1',
              fontWeight: 600,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <Sparkles size={14} />
            造物工坊
          </button>

          <button
            onClick={() => setTab('wardrobe')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 12px',
              borderRadius: 10,
              border: tab === 'wardrobe' ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.1)',
              background: tab === 'wardrobe' ? 'rgba(255,132,75,0.2)' : 'rgba(255,255,255,0.05)',
              color: tab === 'wardrobe' ? '#ffc3a6' : '#cbd5e1',
              fontWeight: 600,
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            🐾 衣柜 ({mainPets.length})
          </button>

          <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.12)', margin: '0 2px' }} />

          <button
            title="把所有桌宠召唤回屏幕中央"
            disabled={activeCount === 0}
            onClick={() => void window.anypet.summonAllToCenter()}
            style={{
              ...iconBtnStyle,
              opacity: activeCount === 0 ? 0.45 : 1,
              cursor: activeCount === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            <LocateFixed size={14} />
            归位
          </button>

          {activeCount > 0 ? (
            <button
              title="一键收纳桌面上所有宠物（全局老板键 Ctrl+Alt+H）"
              onClick={() => void window.anypet.stowAllPets()}
              style={iconBtnStyle}
            >
              <Inbox size={14} />
              一键收纳
            </button>
          ) : (
            <button
              title="一键恢复上次收纳的桌面宠物（全局老板键 Ctrl+Alt+H）"
              disabled={mainPets.length === 0}
              onClick={() => void window.anypet.restoreStowedPets()}
              style={{
                ...iconBtnStyle,
                borderColor:
                  mainPets.length > 0 ? 'rgba(255, 132, 75, 0.55)' : 'rgba(255,255,255,0.12)',
                background:
                  mainPets.length > 0 ? 'rgba(255, 132, 75, 0.16)' : 'rgba(255,255,255,0.05)',
                color: mainPets.length > 0 ? '#ffd3bd' : '#64748b',
                cursor: mainPets.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              <RotateCcw size={14} />
              恢复桌宠{stowedValidCount > 0 ? ` (${stowedValidCount})` : ''}
            </button>
          )}

          <button
            title="切换桌宠移动方式：全屏无规则漫游 / 底部贴边行走"
            onClick={() =>
              void window.anypet.updateSettings({
                movementMode:
                  (state.settings.movementMode ?? 'roam') === 'roam' ? 'ground' : 'roam',
              })
            }
            style={{
              ...iconBtnStyle,
              borderColor:
                (state.settings.movementMode ?? 'roam') === 'roam'
                  ? 'rgba(255, 132, 75, 0.55)'
                  : 'rgba(255,255,255,0.12)',
              color:
                (state.settings.movementMode ?? 'roam') === 'roam' ? '#ffc3a6' : '#cbd5e1',
            }}
          >
            <Compass size={14} />
            {(state.settings.movementMode ?? 'roam') === 'roam' ? '漫游' : '底栏'}
          </button>

          <button
            title="专注防误触模式：桌宠半透明且完全穿透鼠标"
            onClick={() =>
              void window.anypet.updateSettings({
                lockedClickThrough: !state.settings.lockedClickThrough,
              })
            }
            style={{
              ...iconBtnStyle,
              borderColor: state.settings.lockedClickThrough
                ? '#38bdf8'
                : 'rgba(255,255,255,0.12)',
              color: state.settings.lockedClickThrough ? '#7dd3fc' : '#cbd5e1',
            }}
          >
            {state.settings.lockedClickThrough ? <Lock size={14} /> : <Unlock size={14} />}
            {state.settings.lockedClickThrough ? '防误触' : '可互动'}
          </button>

          <button
            title="桌宠气泡与自定义定时提醒（吃饭/下班/休息/喝水）"
            onClick={() => setActiveModal('reminders')}
            style={{
              ...iconBtnStyle,
              borderColor:
                enabledReminderCount > 0
                  ? 'rgba(74, 222, 128, 0.45)'
                  : 'rgba(255,255,255,0.12)',
              color: enabledReminderCount > 0 ? '#86efac' : '#cbd5e1',
            }}
          >
            <Bell size={14} />
            提醒{enabledReminderCount > 0 ? ` (${enabledReminderCount})` : ''}
          </button>

          <button
            title="切换互动音效"
            onClick={() =>
              void window.anypet.updateSettings({
                soundEnabled: !state.settings.soundEnabled,
              })
            }
            style={iconBtnStyle}
          >
            {state.settings.soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>

          <button
            title="使用指南与快捷操作"
            onClick={() => setActiveModal('guide')}
            style={iconBtnStyle}
          >
            <HelpCircle size={14} />
          </button>

          <button
            title={
              hasNewUpdate
                ? `发现新版本 v${updateState.latestVersion}，点击立即更新`
                : `当前版本 v${updateState.currentVersion}，点击检查 GitHub 更新`
            }
            onClick={() => setActiveModal('update')}
            style={{
              ...iconBtnStyle,
              position: 'relative',
              borderColor: hasNewUpdate
                ? 'rgba(255, 132, 75, 0.7)'
                : 'rgba(255,255,255,0.12)',
              background: hasNewUpdate
                ? 'rgba(255, 132, 75, 0.18)'
                : 'rgba(255,255,255,0.05)',
              color: hasNewUpdate ? '#ffd3bd' : '#cbd5e1',
              fontWeight: hasNewUpdate ? 700 : 500,
            }}
          >
            <Download size={13} />
            {hasNewUpdate ? `v${updateState.latestVersion}` : `v${updateState.currentVersion}`}
            {hasNewUpdate && (
              <span
                style={{
                  position: 'absolute',
                  top: -3,
                  right: -3,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: '#ff5e62',
                  boxShadow: '0 0 0 2px #141720',
                }}
              />
            )}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <div style={{ display: tab === 'workshop' ? 'block' : 'none', height: '100%' }}>
          <CutoutEditor
            editingPet={editingPet}
            autoImport={autoImport}
            aiCartoonSettings={state.settings.aiCartoon}
            onAutoImportHandled={() => setAutoImport(null)}
            onAutoDeployed={(savedPet) => {
              setEditingPet(savedPet);
              setTab('workshop');
            }}
            onSaved={() => {
              setEditingPet(null);
              setTab('wardrobe');
            }}
            onCancelEdit={() => setEditingPet(null)}
          />
        </div>
        {tab === 'wardrobe' && (
          <div style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
            {/* Wardrobe top utility bar */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                padding: '8px 12px',
                borderRadius: 12,
                background: 'rgba(255,255,255,0.035)',
                border: '1px solid rgba(255,255,255,0.08)',
              }}
            >
              <div style={{ fontSize: 12.5, color: '#cbd5e1' }}>
                共 <strong>{mainPets.length}</strong> 只宠物 · 桌面活跃{' '}
                <strong style={{ color: '#ffb18c' }}>{activeCount}</strong> 只
                {wardrobeToast && (
                  <span
                    style={{
                      marginLeft: 12,
                      padding: '2px 9px',
                      borderRadius: 99,
                      fontSize: 11.5,
                      fontWeight: 600,
                      background: wardrobeToast.isError
                        ? 'rgba(239, 68, 68, 0.16)'
                        : 'rgba(34, 197, 94, 0.16)',
                      color: wardrobeToast.isError ? '#fca5a5' : '#86efac',
                    }}
                  >
                    {wardrobeToast.text}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => void handleImportPack()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '6px 11px',
                    borderRadius: 8,
                    border: '1px solid rgba(255, 132, 75, 0.4)',
                    background: 'rgba(255, 132, 75, 0.14)',
                    color: '#ffd3bd',
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <Upload size={13} />
                  导入宠物包 (.anypet)
                </button>
              </div>
            </div>

            <div
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(236px, 1fr))',
                gap: 14,
                alignContent: 'start',
                paddingRight: 4,
              }}
            >
            {mainPets.map((pet) => {
              const clones = clonesByMainId.get(pet.id) ?? [];
              return (
              <div
                key={pet.id}
                style={{
                  background: 'rgba(255,255,255,0.04)',
                  border: pet.active
                    ? '1px solid rgba(255, 132, 75, 0.55)'
                    : '1px solid rgba(255,255,255,0.09)',
                  borderRadius: 14,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div
                  style={{
                    height: 132,
                    borderRadius: 10,
                    background: 'radial-gradient(circle at 50% 50%, #232838, #141720)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  <img
                    src={pet.imageDataUrl}
                    alt={pet.name}
                    style={{ maxWidth: '82%', maxHeight: '86%', objectFit: 'contain' }}
                  />
                  <div style={{ position: 'absolute', top: 8, left: 8, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {pet.poses && Object.keys(pet.poses).length >= 2 && (
                      <span
                        style={{
                          fontSize: 11,
                          padding: '2px 7px',
                          borderRadius: 99,
                          background: 'rgba(168, 85, 247, 0.25)',
                          color: '#e9d5ff',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          fontWeight: 600,
                        }}
                      >
                        🎬 {Object.keys(pet.poses).length}姿态
                      </span>
                    )}
                    {pet.eyes.enabled && (
                      <span
                        style={{
                          fontSize: 11,
                          padding: '2px 7px',
                          borderRadius: 99,
                          background: 'rgba(255,132,75,0.22)',
                          color: '#ffc3a6',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                        }}
                      >
                        <Eye size={11} /> 已点睛
                      </span>
                    )}
                  </div>
                  {clones.length > 0 && (
                    <button
                      type="button"
                      title="收回该宠物的所有桌面分身"
                      onClick={() =>
                        void Promise.all(
                          clones.map((c) => window.anypet.patchPet(c.id, { active: false }))
                        )
                      }
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        fontSize: 11,
                        padding: '2px 8px',
                        borderRadius: 99,
                        border: '1px solid rgba(56, 189, 248, 0.35)',
                        background: 'rgba(15, 23, 42, 0.85)',
                        color: '#7dd3fc',
                        cursor: 'pointer',
                        fontWeight: 600,
                      }}
                    >
                      分身 ×{clones.length} · 收回
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#f8fafc' }}>{pet.name}</div>
                    <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                      体型 {Math.round(pet.scale * 100)}% ·{' '}
                      {pet.liveliness === 'calm'
                        ? '安静'
                        : pet.liveliness === 'normal'
                        ? '正常'
                        : '活泼'}
                    </div>
                  </div>
                  <button
                    onClick={() => void window.anypet.patchPet(pet.id, { active: !pet.active })}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: 'none',
                      background: pet.active ? 'rgba(34, 197, 94, 0.2)' : '#ff844b',
                      color: pet.active ? '#86efac' : '#111319',
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {pet.active ? '在桌面 ✓' : '放上桌面'}
                  </button>
                </div>

                <button onClick={() => setActiveModal(`profile:${pet.id}`)}
                  style={{ ...cardSubBtnStyle, flex: 'none', justifyContent: 'space-between', padding: '8px 10px' }}>
                  <span>性格与档案 · {traits[personality(pet)][0]}</span>
                  <span style={{ color: '#ffb690' }}>Lv.{levelOf(pet.progress?.points ?? 0)}　›</span>
                </button>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    onClick={() => {
                      setEditingPet(pet);
                      setTab('workshop');
                    }}
                    style={cardSubBtnStyle}
                  >
                    <Edit3 size={12} /> 编辑
                  </button>
                  <button
                    onClick={() => void window.anypet.duplicatePet(pet.id)}
                    style={cardSubBtnStyle}
                  >
                    <Copy size={12} /> 克隆
                  </button>
                  <button
                    title="导出为 .anypet 分享包发送给朋友"
                    onClick={() => setSharingId(pet.id)}
                    style={cardSubBtnStyle}
                  >
                    <Share2 size={12} /> 导出
                  </button>
                  <button
                    onClick={() => void window.anypet.deletePet(pet.id)}
                    style={{ ...cardSubBtnStyle, color: '#fca5a5' }}
                  >
                    <Trash2 size={12} /> 删除
                  </button>
                </div>
              </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      {dialogPet && (sharingId || activeModal?.startsWith('profile:')) && (
        <CompanionDialog key={sharingId ? 'share:' + sharingId : activeModal}
          pet={dialogPet} share={!!sharingId} notify={showWardrobeToast}
          close={() => { setSharingId(undefined); setActiveModal(null); }} />
      )}
      {activeModal === 'reminders' && (
        <RemindersModal
          bubblesEnabled={state.settings.bubblesEnabled ?? true}
          reminders={state.settings.reminders ?? []}
          hasActivePets={activeCount > 0}
          onToggleBubbles={(enabled) =>
            void window.anypet.updateSettings({ bubblesEnabled: enabled })
          }
          onSaveReminders={async (reminders) => {
            await window.anypet.updateSettings({ reminders });
          }}
          onTestBubble={(text) =>
            void window.anypet.testPetBubble({ text, tone: 'reminder', durationMs: 6500 })
          }
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'update' && (
        <UpdateModal
          updateState={updateState}
          autoDownloadUpdate={Boolean(state.settings.autoDownloadUpdate)}
          showStarBanner={showStarBanner}
          onToggleAutoDownload={(enabled) =>
            void window.anypet.updateSettings({ autoDownloadUpdate: enabled })
          }
          onStarClick={handleStarClick}
          onDismissStar={handleDismissStar}
          onOpenWhatsNew={openWhatsNewHistory}
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'whatsnew' && (
        <WhatsNewModal
          currentVersion={updateState.currentVersion}
          previousVersion={whatsNewPrevVersion}
          mode={whatsNewMode}
          showStarBanner={showStarBanner}
          onStarClick={handleStarClick}
          onDismissStar={handleDismissStar}
          onClose={handleCloseWhatsNew}
        />
      )}

      {activeModal === 'guide' && (
        <GuideModal
          currentVersion={updateState.currentVersion}
          hasUpdate={hasNewUpdate}
          onOpenReminders={() => setActiveModal('reminders')}
          onOpenUpdate={() => setActiveModal('update')}
          onOpenWhatsNew={openWhatsNewHistory}
          onClose={() => setActiveModal(null)}
        />
      )}
    </div>
  );
}

const iconBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '6px 9px',
  borderRadius: 9,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.05)',
  color: '#cbd5e1',
  fontSize: 12,
  cursor: 'pointer',
};

const cardSubBtnStyle: React.CSSProperties = {
  flex: 1,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 4,
  padding: '6px 0',
  borderRadius: 8,
  border: '1px solid rgba(255,255,255,0.1)',
  background: 'rgba(255,255,255,0.04)',
  color: '#cbd5e1',
  fontSize: 12,
  cursor: 'pointer',
};
