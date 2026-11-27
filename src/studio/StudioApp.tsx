import React, { useEffect, useState } from 'react';
import {
  Compass,
  Copy,
  Edit3,
  Eye,
  Lock,
  Sparkles,
  Trash2,
  Unlock,
  Volume2,
  VolumeX,
  LocateFixed,
} from 'lucide-react';
import type { AppStatePayload, AutoImportPayload, PetProfile } from '../shared/types';
import CutoutEditor from './CutoutEditor';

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

  useEffect(() => {
    let mounted = true;
    window.anypet.getState().then((initial) => {
      if (mounted) setState(initial);
    });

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
              桌面正在活跃：{activeCount} 只 · 左键拎起抛甩 / 来回抚摸头顶 / 右键调体型
            </div>
          </div>
        </div>

        {/* Navigation & Quick Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={() => setTab('workshop')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 10,
              border: tab === 'workshop' ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.1)',
              background: tab === 'workshop' ? 'rgba(255,132,75,0.2)' : 'rgba(255,255,255,0.05)',
              color: tab === 'workshop' ? '#ffc3a6' : '#cbd5e1',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            <Sparkles size={15} />
            造物工坊
          </button>

          <button
            onClick={() => setTab('wardrobe')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 10,
              border: tab === 'wardrobe' ? '1px solid #ff844b' : '1px solid rgba(255,255,255,0.1)',
              background: tab === 'wardrobe' ? 'rgba(255,132,75,0.2)' : 'rgba(255,255,255,0.05)',
              color: tab === 'wardrobe' ? '#ffc3a6' : '#cbd5e1',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            🐾 宠物衣柜 ({mainPets.length})
          </button>

          <div style={{ width: 1, height: 22, background: 'rgba(255,255,255,0.12)', margin: '0 4px' }} />

          <button
            title="把所有桌宠召唤回屏幕中央"
            onClick={() => void window.anypet.summonAllToCenter()}
            style={iconBtnStyle}
          >
            <LocateFixed size={15} />
            归位
          </button>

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
                  ? 'rgba(255, 132, 75, 0.65)'
                  : 'rgba(255,255,255,0.12)',
              color:
                (state.settings.movementMode ?? 'roam') === 'roam' ? '#ffc3a6' : '#cbd5e1',
            }}
          >
            <Compass size={15} />
            {(state.settings.movementMode ?? 'roam') === 'roam' ? '全屏漫游' : '底栏行走'}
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
            {state.settings.lockedClickThrough ? <Lock size={15} /> : <Unlock size={15} />}
            {state.settings.lockedClickThrough ? '防误触中' : '可互动'}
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
            {state.settings.soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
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
          <div
            style={{
              height: '100%',
              overflowY: 'auto',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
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
                  {pet.eyes.enabled && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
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

                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    onClick={() => {
                      setEditingPet(pet);
                      setTab('workshop');
                    }}
                    style={cardSubBtnStyle}
                  >
                    <Edit3 size={13} /> 编辑
                  </button>
                  <button
                    onClick={() => void window.anypet.duplicatePet(pet.id)}
                    style={cardSubBtnStyle}
                  >
                    <Copy size={13} /> 克隆
                  </button>
                  <button
                    onClick={() => void window.anypet.deletePet(pet.id)}
                    style={{ ...cardSubBtnStyle, color: '#fca5a5' }}
                  >
                    <Trash2 size={13} /> 删除
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

const iconBtnStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  padding: '7px 11px',
  borderRadius: 9,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.05)',
  color: '#cbd5e1',
  fontSize: 12.5,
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
