import { useI18n } from '../i18n';
import { useLayoutEffect, useRef, useState } from 'react';
import { ImagePlus, Replace } from 'lucide-react';
import { PoseImageError, preparePosePng, type PoseFrame } from './posePng';
import './companion.css';

interface Props {
  label: string;
  current: string;
  size: Pick<HTMLCanvasElement, 'width' | 'height'>;
  apply: (frame: PoseFrame) => void;
  close: () => void;
}

export default function PoseReplacementDialog({ label, current, size, apply, close }: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [candidate, setCandidate] = useState<PoseFrame>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function choose(file?: File) {
    if (!file || busy) return;
    setBusy(true);
    setCandidate(undefined);
    setError('');
    try {
      setCandidate(await preparePosePng(file, size.width, size.height));
    } catch (e) {
      setError(e instanceof PoseImageError ? t(e.message) : t('无法读取这张图片，请重新选择可打开的透明 PNG。'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog className="companion recovery pose-replacement" ref={dialog} aria-labelledby="replace-title"
      onCancel={e => { e.preventDefault(); close(); }}
      onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}
      onDrop={e => { e.preventDefault(); e.stopPropagation(); void choose(e.dataTransfer.files[0]); }}>
      <header>
        <Replace size={24} aria-hidden />
        <div>
          <small>{t("本机处理 · 其余姿态和原照保持不变")}</small>
          <h2 id="replace-title">{t('替换「{0}」姿态', label)}</h2>
        </div>
      </header>
      <section aria-busy={busy}>
        <div className="pose-compare">
          <figure>
            <figcaption>{t("当前姿态")}</figcaption>
            <div><img src={current} alt={t('当前{0}', label)} /></div>
          </figure>
          <figure>
            <figcaption>{t("替换预览")}</figcaption>
            <div>{candidate ? <img src={candidate.dataUrl} alt={t('新{0}', label)} /> :
              <span>{busy ? t('正在读取…') : t('可拖入透明 PNG')}</span>}</div>
          </figure>
        </div>
        <p>{t("图片将等比缩放至")} {size.width} × {size.height} {t("的画布，底部居中。确认后可动态试看，衣柜中的宠物暂不改变。")}</p>
        <input hidden ref={input} type="file" accept="image/png" aria-label={t('选择{0}姿态 PNG', label)}
          disabled={busy} onChange={e => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            void choose(file);
          }} />
        <button type="button" disabled={busy} onClick={() => input.current?.click()}>
          <ImagePlus size={16} aria-hidden />{candidate ? t('重新选择 PNG') : t('选择透明 PNG')}
        </button>
        {error ? <p role="alert" className="error">{error} {t("当前姿态已保留。")}</p> :
          <div role="status">{busy ? t('正在读取图片…') : candidate ? t('预览已就绪。') : t('静态 PNG，最大 16 MiB，宽高各不超过 4096 像素。')}</div>}
      </section>
      <footer>
        <button type="button" onClick={close}>{t("取消")}</button>
        <button type="button" className="primary" disabled={!candidate || busy}
          onClick={() => candidate && apply(candidate)}>{t("确认替换")}</button>
      </footer>
    </dialog>
  );
}
