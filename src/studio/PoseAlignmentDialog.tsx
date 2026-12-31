import { useI18n } from '../i18n';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlignEndHorizontal, RotateCcw } from 'lucide-react';
import { poseSizeRange, type PoseAlignment } from '../shared/drafts';
import { footMargin, placePose, poseBounds, renderAlignedPose } from './poseAlignment';
import type { PoseFrame } from './posePng';
import './companion.css';

interface Props {
  label: string;
  current: PoseFrame;
  idle?: HTMLCanvasElement;
  editingIdle: boolean;
  alignment?: PoseAlignment<PoseFrame>;
  apply: (frame: PoseFrame, alignment?: PoseAlignment<PoseFrame>) => void;
  close: () => void;
}

export default function PoseAlignmentDialog({ label, current, idle, editingIdle, alignment, apply, close }: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const base = alignment?.base ?? current;
  const { width, height } = base.canvas;
  const bounds = useMemo(() => poseBounds(base.canvas), [base.canvas]);
  const idleBounds = useMemo(() => idle && poseBounds(idle), [idle]);
  const originalBottom = bounds ? footMargin(base.canvas, bounds) : 0;
  const reference = idle && idleBounds ? footMargin(idle, idleBounds, height) : undefined;
  const [overlay, setOverlay] = useState(reference !== undefined);
  const [size, setSize] = useState(alignment?.size ?? 100);
  const [bottom, setBottom] = useState(alignment?.bottom ?? originalBottom);
  const [error, setError] = useState('');
  const changed = size !== (alignment?.size ?? 100) || bottom !== (alignment?.bottom ?? originalBottom);
  const fits = bounds && placePose(base.canvas, bounds, { size, bottom }).fits;
  const result = useMemo(() => bounds && renderAlignedPose(base.canvas, bounds, { size, bottom }),
    [base.canvas, bounds, size, bottom]);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useLayoutEffect(() => {
    const ctx = preview.current?.getContext('2d');
    if (!ctx) {
      setError(t('无法显示预览，请关闭弹窗后重试。'));
      return;
    }
    setError('');
    ctx.clearRect(0, 0, width, height);
    if (!result) return;
    ctx.drawImage(result, 0, 0);
    if (overlay && idle) {
      ctx.globalAlpha = 0.32;
      ctx.drawImage(idle, 0, 0, width, height);
      ctx.globalAlpha = 1;
    }
  }, [width, height, result, idle, overlay]);

  function confirm() {
    if (!changed || !fits || !result) return;
    if (result === base.canvas) return apply(base); // Reset restores the exact input bytes.
    try {
      if (!poseBounds(result)) {
        setError(t('缩小后看不到主体，请调大一些。'));
        return;
      }
      const dataUrl = result.toDataURL('image/png');
      if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error();
      apply({ canvas: result, dataUrl }, { base, size, bottom });
    } catch {
      setError(t('无法生成姿态图，已保留当前画布。请重试。'));
    }
  }

  const warning = !bounds ? t('当前姿态完全透明，请先恢复画笔内容或替换图片。')
    : !result ? t('无法建立预览，请关闭其他图片后重试。')
    : !fits ? t('主体超出画布，请缩小或降低脚底线后再确认。') : error;
  const referenceLabel = editingIdle ? t('调整前') : t('待机');
  return (
    <dialog className="companion recovery pose-alignment" ref={dialog} aria-labelledby="align-title"
      onCancel={e => { e.preventDefault(); close(); }}>
      <header>
        <AlignEndHorizontal size={24} aria-hidden />
        <div>
          <small>{t("姿态对齐 ·")} {width} × {height} {t("像素")}</small>
          <h2 id="align-title">{t('调整「{0}」的脚底线和大小', label)}</h2>
        </div>
      </header>
      <section>
        <div className="alignment-layout">
          <figure>
            <div className="alignment-board">
              <div style={{ aspectRatio: width / height, width: 'min(100cqw, ' + (100 * width / height) + 'cqh)' }}>
                <canvas ref={preview} width={width} height={height} aria-label={t('{0}姿态对齐预览', label)} />
                {bounds && <i style={{ bottom: (100 * bottom / height) + '%' }} />}
                {overlay && reference !== undefined && <i className="reference"
                  style={{ bottom: (100 * reference / height) + '%' }} />}
              </div>
            </div>
            <figcaption>
              <span>{t("当前脚底线")}</span>
              {overlay && <span className="reference">{t('{0}脚底线', referenceLabel)}</span>}
            </figcaption>
          </figure>
          <div className="alignment-controls">
            <div><label htmlFor="pose-bottom">{t("调脚底线")}</label><output htmlFor="pose-bottom">{t("距底")} {bottom} px</output></div>
            <input type="range" id="pose-bottom" min={0} max={height - 1} value={bottom} disabled={!bounds || height === 1}
              aria-valuetext={t('距底部 {0} 像素', bottom)} onChange={e => setBottom(e.target.valueAsNumber)} />
            <div><label htmlFor="pose-size">{t("调大小")}</label><output htmlFor="pose-size">{size}%</output></div>
            <input type="range" id="pose-size" {...poseSizeRange} value={size} disabled={!bounds}
              aria-valuetext={size + '%'} onChange={e => setSize(e.target.valueAsNumber)} />
            <label className="alignment-overlay">
              <input type="checkbox" disabled={reference === undefined} checked={overlay}
                onChange={e => setOverlay(e.target.checked)} />
              {t('与{0}叠图', referenceLabel)}
            </label>
            {!editingIdle && <button type="button" disabled={!bounds || reference === undefined || bottom === reference}
              onClick={() => reference !== undefined && setBottom(reference)}>{t("对齐待机脚底")}</button>}
            {reference === undefined && <small>{t("暂无可见的待机图，可手动调整。")}</small>}
          </div>
        </div>
        {warning ? <p role="alert" className="error">{warning}</p> :
          <p>{t("大小以脚底为基准，拖动滑块或用方向键微调。叠图和辅助线不会保存到图片里。")}</p>}
      </section>
      <footer>
        <button type="button" disabled={size === 100 && bottom === originalBottom}
          onClick={() => { setSize(100); setBottom(originalBottom); }}>
          <RotateCcw size={15} aria-hidden />{t("重置对齐")}
        </button>
        <button type="button" onClick={close}>{t("取消")}</button>
        <button type="button" className="primary" disabled={!!warning || !changed} onClick={confirm}>{t("确认对齐")}</button>
      </footer>
    </dialog>
  );
}
