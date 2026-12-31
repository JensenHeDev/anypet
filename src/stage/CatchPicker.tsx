import { useI18n } from '../i18n';
import React, { useEffect, useState } from 'react';
import { partnershipMilestone } from '../shared/companion';
import type { PetProfile } from '../shared/types';
import './catch.css';

export function CatchPicker({ ownerId, pets, revision, start }: {
  ownerId: string;
  pets: PetProfile[];
  revision: number;
  start: (id: string) => string | undefined;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [counts, setCounts] = useState<Map<string, number> | null>();
  const partners = pets.filter(p => p.id !== ownerId && p.active && p.imageDataUrl && !p.clonedFrom);
  useEffect(() => {
    if (!open || !partners.length) return;
    let cancelled = false;
    setCounts(undefined);
    void window.anypet.partnerCounts(ownerId).catch(() => null).then(rows => {
      if (!cancelled) setCounts(rows && new Map(rows));
    });
    return () => { cancelled = true; };
  }, [open, ownerId, pets, partners.length, revision]);
  return (
    <div className="catch-picker">
      <button type="button" aria-expanded={open} onClick={() => {
        setOpen(!open);
        setNotice(undefined);
      }}>
        {t("双宠接球")}
        <span>{open ? t('收起') : t('选伙伴')}</span>
      </button>
      {open && <div role="group" aria-label={t("选择接球伙伴")}>
        {!partners.length ? t('再放一只主宠到桌面。分身不能参加接球。') : <>
          <p>{t("选一只空闲主宠，来回传球算一局。点球或拖走任一只可中止。")}</p>
          {counts === null
            ? <p role="status">{t("局数暂不可用，请检查本机存档。")}</p>
            : <p>{t("局数只在本机累计。第")} {partnershipMilestone} {t("局结束时，两只会一起庆祝一次。")}</p>}
          {partners.map((p, index) => (
            <button type="button" key={p.id} onClick={() => setNotice(start(p.id))}>
              <img src={p.poses?.idle || p.imageDataUrl} alt="" width="30" height="30" />
              <span>{partners.length > 1 && (index + 1) + '. '}{p.name}</span>
              {counts && <small>{t("一起玩过")} {counts.get(p.id) ?? 0} {t("局")}</small>}
            </button>
          ))}
          {notice && <p role="status">{notice}</p>}
        </>}
      </div>}
    </div>
  );
}
