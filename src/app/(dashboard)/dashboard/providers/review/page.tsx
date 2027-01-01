'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Icon } from '@iconify/react';

import { PageHeader } from '@/components/layout/PageHeader';
import { ProviderReviewQueue } from '@/features/admin/components/ProviderReviewQueue';
import { useLanguage } from '@/providers/LanguageProvider';

export default function ProviderReviewPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const scrollRef = useRef<HTMLElement>(null);

  return (
    <div className="h-screen-fix flex flex-col">
      {/* Mobile header — hidden on desktop; desktop title is rendered inside the queue */}
      <PageHeader
        className="md:hidden"
        scrollContainerRef={scrollRef}
        title={t('providerReview.title')}
        variant="back-and-title"
        onBack={() => router.push('/food')}
      />
      <main
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 pb-6 pt-24 md:pt-[calc(var(--desktop-header-height)+16px)]"
      >
        {/* #1370: approved listings the map cannot show */}
        <div className="mx-auto flex max-w-4xl justify-end pb-3">
          <Link
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-4 text-sm font-medium text-content-heading hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            href="/dashboard/providers/no-position"
          >
            <Icon
              aria-hidden="true"
              className="h-4 w-4"
              icon="material-symbols:location-off-outline"
            />
            {t('noMapPosition.title')}
          </Link>
        </div>
        <ProviderReviewQueue onBack={() => router.push('/food')} />
      </main>
    </div>
  );
}
