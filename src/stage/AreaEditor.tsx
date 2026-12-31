import { useI18n } from '../i18n';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { customArea, type Rect, type Size, type StageArea } from '../shared/stageLayout';
import './area.css';

interface Props {
  work: Size;
  minimum: Size;
  initial?: Rect;
  cancel: () => void;
  apply: (area: StageArea) => void;
}

type Point = { x: number; y: number };

export function AreaEditor({ work, minimum, initial, cancel, apply }: Props) {
  const { t } = useI18n();
  const [rect, setRect] = useState(initial);
  const [below, setBelow] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const start = useRef<Point>();
  const pointer = useRef<number>();
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { root.current?.focus(); }, []);
  const minW = Math.min(work.width, minimum.width);
  const minH = Math.min(work.height, minimum.height);
  const valid = rect && rect.width >= minW && rect.height >= minH;
  const point = (event: React.PointerEvent) => ({
    x: Math.max(0, Math.min(work.width, Math.round(event.clientX))),
    y: Math.max(0, Math.min(work.height, Math.round(event.clientY))),
  });
  const draw = (end: Point) => {
    const a = start.current!;
    const next = { x: Math.min(a.x, end.x), y: Math.min(a.y, end.y),
      width: Math.abs(a.x - end.x), height: Math.abs(a.y - end.y) };
    setRect(next);
    return next;
  };
  const confirm = () => {
    if (valid && !waiting && pointer.current === undefined) apply(customArea(rect, work));
  };
  return (
    <div className="area-editor" role="dialog" aria-modal="true" aria-label={t("自定义活动区域")}
      onContextMenu={e => { e.preventDefault(); cancel(); }}
      onKeyDown={e => {
        if (e.key === 'Enter' && e.target === e.currentTarget) confirm();
      }}
      tabIndex={-1} ref={root}>
      <div className="area-sheet" data-area-sheet style={{ width: work.width, height: work.height }}
        onPointerDown={e => {
          if (e.button !== 0 || pointer.current !== undefined) return;
          pointer.current = e.pointerId;
          root.current?.focus();
          if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
          if (!waiting) start.current = point(e);
          draw(point(e));
        }}
        onPointerMove={e => {
          if (pointer.current === e.pointerId || (waiting && pointer.current === undefined)) draw(point(e));
        }}
        onPointerCancel={() => { pointer.current = undefined; setWaiting(false); setRect(initial); }}
        onPointerUp={e => {
          if (pointer.current !== e.pointerId) return;
          pointer.current = undefined;
          const next = draw(point(e));
          setWaiting(!waiting && next.width < 4 && next.height < 4);
        }}>
        {rect && <div className="area-outline" data-small={!valid} style={{
          left: rect.x, top: rect.y, width: rect.width, height: rect.height,
        }} />}
      </div>
      <div className="area-toolbar" style={below ? { bottom: 16 } : { top: 16 }}>
        <div className="area-legend">
          <strong>{t("活动区域")}{rect && '　' + rect.width + ' × ' + rect.height}</strong>
          <span role="status" data-small={rect && !valid && !waiting}>
            {waiting ? t('再点一下对角，完成画框') : rect && !valid
              ? t('请扩大到至少 {0} × {1}，让最大桌宠也能活动', minW, minH)
              : t('拖动画框或依次点两个对角，按 Esc 取消')}
          </span>
        </div>
        <button type="button" onClick={() => setBelow(!below)}>{below ? t('工具栏移到顶部') : t('工具栏移到底部')}</button>
        <button type="button" onClick={cancel}>{t("取消")}</button>
        <button type="button" className="area-apply" disabled={!valid || waiting} onClick={confirm}>{t("应用区域")}</button>
      </div>
    </div>
  );
}
