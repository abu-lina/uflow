'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Icon } from '@iconify/react';

import { Button } from '@/components/ui/Button';
import { SECTION_META, type Section } from '@/config/sectionFilters';
import { useLanguage } from '@/providers/LanguageProvider';
import type { NoMapPositionItem } from '@/services/admin/noMapPositionQueue';

const editHref = (id: string) => `/dashboard/providers/${id}/edit`;

const REASON_CHIP =
  'rounded-full border border-amber-300 bg-amber-50 px-3 py-0.5 text-xs font-medium text-amber-900';

interface NoMapPositionListProps {
  onBack: () => void;
  /** The page header shows the count on mobile. */
  onCount?: (count: number) => void;
}

/** Admin list: approved listings with no map position, with the reason (#1370). */
export function NoMapPositionList({ onBack, onCount }: NoMapPositionListProps) {
  const { t } = useLanguage();
  const [items, setItems] = useState<NoMapPositionItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    setLoadFailed(false);
    setItems(null);
    fetch('/api/admin/no-map-position')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('load failed'))))
      .then((json: { data?: NoMapPositionItem[] }) => {
        if (cancelled) return;
        setItems(json.data ?? []);
        onCount?.((json.data ?? []).length);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [onCount]);

  useEffect(() => load(), [load]);

  const section = (type: string) => {
    const meta = SECTION_META[type as Section];
    return meta ? t(meta.labelKey) : type;
  };
  const title = `${t('noMapPosition.title')}${items ? ` (${items.length})` : ''}`;

  return (
    <div className="mx-auto max-w-4xl">
      {/* Desktop title; mobile uses the page header */}
      <div className="hidden md:flex md:items-center md:gap-2 md:pb-4">
        <button
          aria-label={t('common.back')}
          className="text-content-secondary rounded-md p-1 hover:bg-neutral-100 hover:text-content-heading focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
          type="button"
          onClick={onBack}
        >
          <Icon className="h-6 w-6 rtl:rotate-180" icon="material-symbols:chevron-left" />
        </button>
        <h1 className="font-inter-tight text-2xl font-semibold text-content-heading">{title}</h1>
      </div>
      <h1 className="sr-only md:hidden">{title}</h1>

      {loadFailed ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center" role="alert">
          <Icon className="h-12 w-12 text-red-400" icon="material-symbols:error-outline" />
          <p className="font-inter-tight text-base font-semibold text-content-heading">
            {t('noMapPosition.loadError')}
          </p>
          <Button size="sm" variant="secondary" onClick={load}>
            {t('common.retry')}
          </Button>
        </div>
      ) : items === null ? (
        <div aria-label={t('noMapPosition.loading')} className="space-y-3" role="status">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="animate-pulse rounded-xl border border-neutral-200 bg-white px-4 py-4"
            >
              <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
                <div className="h-4 w-40 rounded bg-neutral-200" />
                <div className="h-3 w-24 rounded bg-neutral-100" />
                <div className="h-5 w-32 rounded-full bg-neutral-100 md:ms-auto" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <Icon className="h-12 w-12 text-green-400" icon="material-symbols:check-circle-outline" />
          <p className="font-inter-tight text-base font-semibold text-content-heading">
            {t('noMapPosition.empty')}
          </p>
        </div>
      ) : (
        <>
          {/* Desktop: table */}
          <div className="hidden overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-xs font-semibold uppercase tracking-wide text-content-muted">
                <tr>
                  <th className="px-4 py-3 text-start" scope="col">
                    {t('noMapPosition.name')}
                  </th>
                  <th className="px-4 py-3 text-start" scope="col">
                    {t('noMapPosition.section')}
                  </th>
                  <th className="px-4 py-3 text-start" scope="col">
                    {t('noMapPosition.city')}
                  </th>
                  <th className="px-4 py-3 text-start" scope="col">
                    {t('noMapPosition.reasonHeading')}
                  </th>
                  <th className="px-4 py-3" scope="col">
                    <span className="sr-only">{t('noMapPosition.edit')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100">
                {items.map((item) => (
                  <tr key={item.providerId} className="hover:bg-neutral-50">
                    <td className="px-4 py-3 font-semibold text-content-heading">
                      {item.providerName}
                    </td>
                    <td className="px-4 py-3 text-content-muted">{section(item.listingType)}</td>
                    <td className="px-4 py-3 text-content-muted">{item.city ?? '–'}</td>
                    <td className="px-4 py-3">
                      <span className={REASON_CHIP}>
                        {t(`noMapPosition.reason.${item.reason}`)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-end">
                      <Link
                        className="inline-flex min-h-9 items-center rounded-full border border-neutral-300 px-4 text-sm font-medium text-content-heading hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                        href={editHref(item.providerId)}
                      >
                        {t('noMapPosition.edit')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: one stacked row per listing, the whole row links to Edit */}
          <ul className="space-y-3 md:hidden">
            {items.map((item) => (
              <li key={item.providerId}>
                <Link
                  className="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 shadow-sm hover:bg-neutral-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  href={editHref(item.providerId)}
                >
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="break-words font-inter-tight text-base font-semibold text-content-heading">
                      {item.providerName}
                    </span>
                    <span className="text-sm text-content-muted">
                      {section(item.listingType)}
                      {item.city ? ` · ${item.city}` : ''}
                    </span>
                    <span className={`self-start ${REASON_CHIP}`}>
                      {t(`noMapPosition.reason.${item.reason}`)}
                    </span>
                  </span>
                  <Icon
                    aria-hidden="true"
                    className="h-5 w-5 shrink-0 text-content-muted rtl:rotate-180"
                    icon="material-symbols:chevron-right"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
