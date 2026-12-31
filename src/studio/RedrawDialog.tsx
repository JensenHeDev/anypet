import { useI18n } from '../i18n';
import { useLayoutEffect, useRef } from 'react';
import { Send } from 'lucide-react';
import type { CartoonizeRequest } from '../shared/types';
import './companion.css';

interface Props {
  request: CartoonizeRequest;
  provider: string;
  style: string;
  legacy: boolean;
  cancel: () => void;
  send: () => void;
}

export default function RedrawDialog({ request, provider, style, legacy, cancel, send }: Props) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog className="companion redraw" ref={dialog} aria-labelledby="redraw-title"
      aria-describedby="redraw-recipient redraw-photo redraw-charge"
      onCancel={e => { e.preventDefault(); cancel(); }}>
      <header>
        <Send size={23} aria-hidden />
        <div>
          <small>{style} · {request.outputMode === 'sprite_sheet' ? t('四姿态') : t('单张贴纸')}</small>
          <h2 id="redraw-title">{t("确认在线重绘")}</h2>
        </div>
      </header>
      <section>
        <div id="redraw-recipient">
          <strong>{t("服务商 ·")} {provider}</strong>
          <p>{t("接收地址")}　{new URL(request.confirmed.baseUrl).origin}<br />{t("模型")}　{request.confirmed.model}</p>
        </div>
        <div className="redraw-source">
          <img src={request.imageDataUrl} alt={t("本次将发送的图片")} />
          <p id="redraw-photo">{legacy
            ? t('这份旧档没有原照，将发送左侧的主图副本和风格提示词。')
            : t('将发送左侧的原照副本和风格提示词。原照中的背景也会发出，画笔和姿态修改不会发出。')}</p>
        </div>
        <p id="redraw-charge">{t("服务商可能收取 API 费用。每次确认只提交一次，失败不会自动重试。超时或断网后请先核对账单。")}</p>
      </section>
      <footer>
        <button type="button" onClick={cancel}>{t("取消")}</button>
        <button type="button" className="primary" onClick={send}>{t("确认发送并重绘")}</button>
      </footer>
    </dialog>
  );
}
