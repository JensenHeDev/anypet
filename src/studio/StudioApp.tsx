import { useI18n } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Compass,
  Copy,
  Download,
  Edit3,
  Eye,
  Globe2,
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
  StudioState, WardrobePet,
  AutoImportPayload,
  PackPreview,
  PetProfile,
  StudioModalTarget,
  UpdateStatePayload,
} from '../shared/types';
import { CHANGELOG_RELEASES } from '../shared/changelog';
import { updatePromptDue } from '../shared/updatePrompt';
import CompanionDialog from './CompanionDialog';
import PackDialog from './PackDialog';
import RecoveryDialog from './RecoveryDialog';
import { fileOrBlobToDataUrl, loadImageElement } from './imageUtils';
import { personality, traits, levelOf } from '../shared/companion';
import CutoutEditor from './CutoutEditor';
import GuideModal from './GuideModal';
import RemindersModal from './RemindersModal';
import UpdateModal from './UpdateModal';
import SettingsModal from './SettingsModal';

type TabKey = 'workshop' | 'wardrobe';

export default function StudioApp() {
  const { t, setLanguage } = useI18n();
  const [tab, setTab] = useState<TabKey>('workshop');
  const [state, setState] = useState<StudioState>({
    pets: [],
    settings: {
      language: 'zh-CN',
      lockedClickThrough: false,
      soundEnabled: true,
      groundOffset: 0,
      movementMode: 'roam',
      bubblesEnabled: true,
      reminders: [],
      lastStowedPetIds: [],
    },
  });
  const [editingPet, setEditingPet] = useState<PetProfile | null>(null);
  const [editorInUse, setEditorInUse] = useState(false);
  // An external edit/import starts a fresh editor. Late image decodes from
  // the previous document must not land on the newly selected pet.
  const [editorSession, setEditorSession] = useState(0);
  const [autoImport, setAutoImport] = useState<AutoImportPayload | null>(null);
  const [sharingId, setSharingId] = useState<string>();
  const [preview, setPreview] = useState<PackPreview>();
  const [readingPack, setReadingPack] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [managing, setManaging] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [activeModal, setActiveModal] = useState<StudioModalTarget | 'update-prompt' | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('profile');
    return id ? `profile:${id}` : params.has('update') ? 'update' : null;
  });
  const [initialized, setInitialized] = useState(false);
  const promptedVersion = useRef<string>();
  const [wardrobeToast, setWardrobeToast] = useState<{ text: string; isError?: boolean } | null>(
    null
  );
  const [updateState, setUpdateState] = useState<UpdateStatePayload>({
    stage: 'idle',
    currentVersion: CHANGELOG_RELEASES[0].version,
  });

  const showWardrobeToast = (text: string, isError = false) => {
    setWardrobeToast({ text, isError });
  };
  useEffect(() => {
    if (!wardrobeToast) return;
    const timer = window.setTimeout(() => setWardrobeToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [wardrobeToast]);

  const editRequest = useRef(0);
  const openEditor = async (id: string) => {
    const request = ++editRequest.current;
    const pet = await window.anypet.getPetForEdit(id).catch(() => null);
    if (request !== editRequest.current) return;
    if (!pet) {
      setTab('wardrobe');
      showWardrobeToast(t('找不到宠物或主图，请检查衣柜。'), true);
      return;
    }
    setEditorSession(n => n + 1);
    setEditingPet(pet);
    setTab('workshop');
  };

  useEffect(() => {
    let mounted = true;
    let receivedUpdate = false;
    let receivedState: StudioState | undefined;
    Promise.all([window.anypet.getStudioState(), window.anypet.getUpdateState()]).then(
      ([initial, initialUpdate]) => {
        if (!mounted) return;
        initial = receivedState ?? initial;
        setLanguage(initial.settings.language ?? 'zh-CN');
        setState(initial);
        if (!receivedUpdate) setUpdateState(initialUpdate);
        setInitialized(true);
        if (initial.progressUnavailable || initial.memoryUnavailable || initial.pets.some(p => p.missingImages)) {
          setTab('wardrobe');
          if (initial.progressUnavailable || initial.memoryUnavailable) setRecovery(true);
          return;
        }

        const edit = new URLSearchParams(window.location.search).get('edit');
        if (edit) void openEditor(edit);
      }
    );

    window.anypet.consumePendingImport().then((pending) => {
      if (mounted && pending) {
        editRequest.current++;
        setEditorSession(n => n + 1);
        setEditingPet(null);
        setTab('workshop');
        setAutoImport(pending);
      }
    });

    const offAutoImport = window.anypet.onAutoImport((payload) => {
      if (!mounted) return;
      editRequest.current++;
      setEditorSession(n => n + 1);
      setEditingPet(null);
      setTab('workshop');
      setAutoImport(payload);
    });

    const offState = window.anypet.onStudioStateChanged((next) => {
      receivedState = next;
      if (mounted) {
        setLanguage(next.settings.language ?? 'zh-CN');
        setState(next);
      }
    });

    const offProgress = window.anypet.onProgress((id, progress) => {
      setState(curr => ({ ...curr, pets: curr.pets.map(p => p.id === id ? { ...p, progress } : p) }));
    });

    const offUpdate = window.anypet.onUpdateState((next) => {
      receivedUpdate = true;
      if (mounted) setUpdateState(next);
    });

    const offOpenModal = window.anypet.onStudioOpenModal((modal) => {
      if (!mounted) return;
      setSharingId(undefined);
      setActiveModal(modal);
    });

    const offEdit = window.anypet.onStudioEditPet(id => { void openEditor(id); });

    return () => {
      mounted = false;
      editRequest.current++;
      offAutoImport();
      offState();
      offProgress();
      offUpdate();
      offOpenModal();
      offEdit();
    };
  }, []);

  // Wait for editing, recovery and other dialogs to finish. A user who already
  // opened the update center has seen this release and needs no second dialog.
  const deferPrompt = editorInUse || !!autoImport || !!editingPet || !!sharingId ||
    !!preview || readingPack || recovery || !!state.progressUnavailable || !!state.memoryUnavailable;
  useEffect(() => {
    const version = updateState.latestVersion;
    if (!initialized || !version || promptedVersion.current === version ||
        !updatePromptDue(updateState, state.settings)) return;
    if (activeModal !== 'update') {
      if (activeModal || deferPrompt) return;
      setActiveModal('update-prompt');
    }
    promptedVersion.current = version;
    void window.anypet.updateSettings({
      lastUpdatePromptVersion: version, lastUpdatePromptAt: Date.now(),
    }).catch(() => { /* Keep the in-memory guard if settings are read-only. */ });
  }, [initialized, updateState, state.settings, activeModal, deferPrompt]);

  const mainPets = state.pets.filter((p) => !p.clonedFrom);
  const clonesByMainId = new Map<string, WardrobePet[]>();
  for (const pet of state.pets) {
    if (pet.clonedFrom && pet.active) {
      const list = clonesByMainId.get(pet.clonedFrom) ?? [];
      list.push(pet);
      clonesByMainId.set(pet.clonedFrom, list);
    }
  }
  const activeCount = state.pets.filter((p) => p.active && p.thumbnail).length;
  const selected = mainPets.filter(p => selection?.includes(p.id));
  const manage = async (action: 'deploy' | 'stow' | 'recall', ids = selected.map(p => p.id)) => {
    if (managing || !ids.length) return;
    setManaging(true);
    try {
      const count = await window.anypet.managePets(ids, action);
      if (!count) return showWardrobeToast(t('桌宠状态已变，请重新选择。'), true);
      setSelection(null);
      showWardrobeToast(t("已{0} {1} 只", action === 'deploy' ? t('投放') : t('收回'), count));
    } catch { showWardrobeToast(t('本次操作未完成，请检查本机存档。'), true); }
    finally { setManaging(false); }
  };
  const enabledReminderCount = (state.settings.reminders ?? []).filter((r) => r.enabled).length;
  const stowedValidCount = (state.settings.lastStowedPetIds ?? []).filter((id) =>
    mainPets.some((p) => p.id === id)
  ).length;
  const hasNewUpdate =
    updateState.stage === 'available' || updateState.stage === 'downloaded' ||
    updateState.stage === 'verification-pending';

  const handleImportPack = async () => {
    if (readingPack || preview) return;
    setReadingPack(true);
    setWardrobeToast(null);
    try {
      const result = await window.anypet.previewPetPack();
      if (result.ok) setPreview(result.preview);
      else if (!result.canceled) showWardrobeToast(result.error ? t(result.error) : t('无法预览分享包。'), true);
    } catch {
      showWardrobeToast(t('无法预览分享包，请重新选择。'), true);
    } finally { setReadingPack(false); }
  };

  const repairImage = async (pet: WardrobePet, file: File) => {
    try {
      const imageDataUrl = await fileOrBlobToDataUrl(file);
      const img = await loadImageElement(imageDataUrl);
      await window.anypet.patchPet(pet.id, {
        imageDataUrl, width: img.naturalWidth, height: img.naturalHeight,
      });
      showWardrobeToast(t('已补好主图，保留原照和档案'));
    } catch {
      showWardrobeToast(t('补图失败，请检查 PNG 或 JPEG 图片和磁盘空间'), true);
    }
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
              {t("万物桌宠 AnyPet")}
            </div>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>
              {t("桌面正在活跃：")}{activeCount} {t("只 · 双击连跳 / 长按抱抱 / 右键陪它玩")}
            </div>
          </div>
        </div>

        {/* Navigation & Quick Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <button
            data-tab="workshop" onClick={() => setTab('workshop')}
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
            {t("造物工坊")}
          </button>

          <button
            data-tab="wardrobe" onClick={() => setTab('wardrobe')}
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
            {t("🐾 衣柜 (")}{mainPets.length})
          </button>

          <div style={{ width: 1, height: 20, background: 'rgba(255,255,255,0.12)', margin: '0 2px' }} />

          <button
            title={t("把所有桌宠召唤回屏幕中央")}
            disabled={activeCount === 0}
            onClick={() => void window.anypet.summonAllToCenter()}
            style={{
              ...iconBtnStyle,
              opacity: activeCount === 0 ? 0.45 : 1,
              cursor: activeCount === 0 ? 'not-allowed' : 'pointer',
            }}
          >
            <LocateFixed size={14} />
            {t("归位")}
          </button>

          {activeCount > 0 ? (
            <button
              title={t("一键收纳桌面上所有宠物（全局老板键 Ctrl+Alt+H）")}
              onClick={() => void window.anypet.stowAllPets()}
              style={iconBtnStyle}
            >
              <Inbox size={14} />
              {t("一键收纳")}
            </button>
          ) : (
            <button
              title={t("一键恢复上次收纳的桌面宠物（全局老板键 Ctrl+Alt+H）")}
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
              {t("恢复桌宠")}{stowedValidCount > 0 ? ` (${stowedValidCount})` : ''}
            </button>
          )}

          <button
            title={t("在活动区域内自由漫游或沿下边缘行走。右键桌宠或打开托盘菜单可设置活动区域。")}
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
            {(state.settings.movementMode ?? 'roam') === 'roam' ? t('漫游') : t('贴地')}
          </button>

          <button
            title={t("专注防误触模式：桌宠半透明且完全穿透鼠标")}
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
            {state.settings.lockedClickThrough ? t('防误触') : t('可互动')}
          </button>

          <button
            title={t("番茄钟、桌宠气泡与自定义提醒")}
            data-action="reminders" onClick={() => setActiveModal('reminders')}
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
            {t("提醒")}{enabledReminderCount > 0 ? ` (${enabledReminderCount})` : ''}
          </button>

          <button
            title={t("切换互动音效")}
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
            title={t("使用指南与快捷操作")}
            data-action="guide" onClick={() => setActiveModal('guide')}
            style={iconBtnStyle}
          >
            <HelpCircle size={14} />
          </button>

          <button
            data-action="settings" aria-label={t('设置')} title={t('设置')}
            onClick={() => setActiveModal('settings')}
            style={iconBtnStyle}
          >
            <Globe2 size={14} />
          </button>

          <button
            title={
              hasNewUpdate && updateState.latestVersion
                ? t("发现新版本 v{0}，点击立即更新", updateState.latestVersion)
                : t("当前版本 v{0}，点击检查 GitHub 更新", updateState.currentVersion)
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
            key={editorSession}
            visible={tab === 'workshop'}
            onEditingChange={setEditorInUse}
            editingPet={editingPet}
            autoImport={autoImport}
            aiCartoonSettings={state.ai}
            onAutoImportHandled={() => setAutoImport(null)}
            onDraftOpened={setEditingPet}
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
                {t("共")} <strong>{mainPets.length}</strong> {t("只宠物 · 桌面活跃")}{' '}
                <strong style={{ color: '#ffb18c' }}>{activeCount}</strong> {t("只")}
                {wardrobeToast && (
                  <span
                    role={wardrobeToast.isError ? 'alert' : 'status'}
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
                {!selection && mainPets.length > 0 &&
                  <button type="button" onClick={() => setSelection([])}
                    style={{ ...cardSubBtnStyle, flex: 'none', padding: '7px 11px' }}>{t("批量管理")}</button>}
                <button type="button" onClick={() => setRecovery(true)}
                  style={{ ...cardSubBtnStyle, flex: 'none', padding: '7px 11px' }}>
                  <RotateCcw size={14} />{state.progressUnavailable ? t('成长记录异常 · ') : ''}
                  {state.memoryUnavailable ? t('记忆异常 · ') : ''}{t("本机快照与恢复")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleImportPack()}
                  aria-disabled={readingPack}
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
                  {readingPack ? t('正在读取分享包…') : t('导入宠物包 (.anypet)')}
                </button>
              </div>
            </div>

            {selection && <div className="selection-bar" role="group" aria-label={t("批量管理")}>
              <label><input type="checkbox" disabled={managing}
                checked={!!selected.length && selected.length === mainPets.length}
                onChange={e => setSelection(e.target.checked ? mainPets.map(p => p.id) : [])} />
                {t("全选 · 已选")} {selected.length} {t("只主宠")}</label>
              <button type="button" className="primary" disabled={managing || !selected.some(p => !p.active) ||
                selected.some(p => !p.thumbnail)} onClick={() => void manage('deploy')}>{t("批量投放")}</button>
              <button type="button" disabled={managing || !selected.some(p => p.active || clonesByMainId.has(p.id))}
                onClick={() => void manage('stow')}>{t("收回主宠和分身")}</button>
              <button type="button" disabled={managing || !selected.some(p => clonesByMainId.has(p.id))}
                onClick={() => void manage('recall')}>{t("只收回分身")}</button>
              <button type="button" disabled={managing} onClick={() => setSelection(null)}>{t("取消")}</button>
            </div>}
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
                  border: selection?.includes(pet.id) ? '1px solid #ff915c' : pet.active
                    ? '1px solid rgba(255, 132, 75, 0.55)'
                    : '1px solid rgba(255,255,255,0.09)',
                  borderRadius: 14,
                  padding: 14,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                {selection && <label className="pet-choice">
                  <input type="checkbox" disabled={managing} checked={selection.includes(pet.id)}
                    onChange={e => setSelection(e.target.checked ? [...selection, pet.id] : selection.filter(id => id !== pet.id))} />
                  {t('选择{0}', pet.name)}
                </label>}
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
                  {pet.thumbnail ? <img
                    src={pet.thumbnail}
                    alt={pet.name}
                    style={{ maxWidth: '82%', maxHeight: '86%', objectFit: 'contain' }}
                  /> : <label style={{ textAlign: 'center', color: '#ffd3bd', fontSize: 13 }}>
                    {t("主图缺失或损坏，档案已保留")}
                    <input type="file" aria-label={t('为{0}补主图', pet.name)} accept="image/png,image/jpeg"
                      style={{ display: 'block', maxWidth: 190, margin: '10px auto 0' }}
                      onChange={e => {
                        const file = e.target.files?.[0];
                        if (file) void repairImage(pet, file);
                        e.target.value = '';
                      }} />
                  </label>}
                  <div style={{ position: 'absolute', top: 8, left: 8, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {pet.poseCount >= 2 && (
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
                        🎬 {t('{0}姿态', pet.poseCount)}
                      </span>
                    )}
                    {pet.eyesEnabled && (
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
                        <Eye size={11} /> {t("已点睛")}
                      </span>
                    )}
                  </div>
                  {clones.length > 0 && (
                    <button
                      type="button"
                      title={t("收回该宠物的所有桌面分身")}
                      disabled={managing}
                      onClick={() => void manage('recall', [pet.id])}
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
                      {t("分身 ×")}{clones.length} {t("· 收回")}
                    </button>
                  )}
                </div>

                {pet.missingImages && <div role="status" style={{ color: '#ffd3bd', fontSize: 13 }}>
                  {pet.missingImages.includes('main') && t('请补主图后再投放。')}
                  {pet.missingImages.some(k => k !== 'main' && k !== 'original') && t('缺失姿态将使用主图。')}
                  {pet.missingImages.includes('original') && t('原照不可用，请检查本机快照。')}
                </div>}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: '#f8fafc' }}>{pet.name}</div>
                    <div style={{ fontSize: 11.5, color: '#94a3b8' }}>
                      {t("体型")} {Math.round(pet.scale * 100)}% ·{' '}
                      {pet.liveliness === 'calm'
                        ? t('安静')
                        : pet.liveliness === 'normal'
                        ? t('正常')
                        : t('活泼')}
                    </div>
                  </div>
                  <button
                    disabled={!pet.thumbnail}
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
                    {!pet.thumbnail ? t('待补图') : pet.active ? t('在桌面 ✓') : t('放上桌面')}
                  </button>
                </div>

                <button onClick={() => setActiveModal(`profile:${pet.id}`)}
                  title={t("查看性格、成长与共同回忆，设置记录和主动邀玩")}
                  style={{ ...cardSubBtnStyle, flex: 'none', justifyContent: 'space-between', padding: '8px 10px' }}>
                  <span>{t("性格与档案 ·")} {t(traits[personality(pet)][0])}</span>
                  <span style={{ color: '#ffb690' }}>Lv.{levelOf(pet.progress?.points ?? 0)}　›</span>
                </button>
                <div style={{ display: 'flex', gap: 5 }}>
                  <button
                    disabled={!pet.thumbnail}
                    onClick={() => void openEditor(pet.id)}
                    style={cardSubBtnStyle}
                  >
                    <Edit3 size={12} /> {t("编辑")}
                  </button>
                  <button
                    disabled={!pet.thumbnail}
                    onClick={() => void window.anypet.duplicatePet(pet.id)}
                    style={cardSubBtnStyle}
                  >
                    <Copy size={12} /> {t("克隆")}
                  </button>
                  <button
                    disabled={!pet.thumbnail}
                    title={t("导出为 .anypet 分享包发送给朋友")}
                    onClick={() => setSharingId(pet.id)}
                    style={cardSubBtnStyle}
                  >
                    <Share2 size={12} /> {t("导出")}
                  </button>
                  <button
                    disabled={state.memoryUnavailable}
                    title={state.memoryUnavailable ? t('请先在本机快照与恢复中处理记忆异常') : undefined}
                    onClick={() => void window.anypet.deletePet(pet.id)}
                    style={{ ...cardSubBtnStyle, color: '#fca5a5' }}
                  >
                    <Trash2 size={12} /> {t("删除")}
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
      {preview && <PackDialog preview={preview} close={() => setPreview(undefined)} notify={showWardrobeToast} />}
      {recovery && <RecoveryDialog close={() => setRecovery(false)} />}
      {!recovery && dialogPet && (sharingId || activeModal?.startsWith('profile:')) && (
        <CompanionDialog key={sharingId ? 'share:' + sharingId : activeModal}
          pet={dialogPet} share={!!sharingId} notify={showWardrobeToast}
          close={() => { setSharingId(undefined); setActiveModal(null); }} />
      )}
      {activeModal === 'reminders' && (
        <RemindersModal
          bubblesEnabled={state.settings.bubblesEnabled ?? true}
          reminders={state.settings.reminders ?? []}
          pets={mainPets}
          hasActivePets={activeCount > 0}
          onToggleBubbles={(enabled) =>
            void window.anypet.updateSettings({ bubblesEnabled: enabled })
          }
          onSaveReminders={async (reminders) => {
            await window.anypet.updateSettings({ reminders });
          }}
          onTestBubble={(text, petId) =>
            void window.anypet.testPetBubble({ text, petId, tone: 'reminder', durationMs: 6500 })
          }
          onClose={() => setActiveModal(null)}
        />
      )}

      {initialized && (activeModal === 'update' || activeModal === 'update-prompt') && (
        <UpdateModal
          prompt={activeModal === 'update-prompt'}
          updateState={updateState}
          autoDownloadUpdate={Boolean(state.settings.autoDownloadUpdate)}
          lastSeenVersion={state.settings.lastSeenVersion}
          onToggleAutoDownload={(enabled) =>
            void window.anypet.updateSettings({ autoDownloadUpdate: enabled })
          }
          onClose={() => setActiveModal(null)}
        />
      )}

      {activeModal === 'guide' && (
        <GuideModal
          currentVersion={updateState.currentVersion}
          hasUpdate={hasNewUpdate}
          onOpenReminders={() => setActiveModal('reminders')}
          onOpenUpdate={() => setActiveModal('update')}
          onClose={() => setActiveModal(null)}
        />
      )}
      {activeModal === 'settings' && (
        <SettingsModal settings={state.settings} onClose={() => setActiveModal(null)} />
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
