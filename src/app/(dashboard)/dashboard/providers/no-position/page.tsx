'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { PageHeader } from '@/components/layout/PageHeader';
import { NoMapPositionList } from '@/features/admin/components/NoMapPositionList';
import { useLanguage } from '@/providers/LanguageProvider';

const REVIEW_QUEUE = '/dashboard/providers/review';

/** #1370: approved listings with no map position. The dashboard layout lets only admins and moderators in. */
export default function NoMapPositionPage() {
  const router = useRouter();
  const { t } = useLanguage();
  const scrollRef = useRef<HTMLElement>(null);
  const [count, setCount] = useState<number | null>(null);

  return (
    <div className="h-screen-fix flex flex-col">
      <PageHeader
        className="md:hidden"
        scrollContainerRef={scrollRef}
        title={`${t('noMapPosition.title')}${count === null ? '' : ` (${count})`}`}
        variant="back-and-title"
        onBack={() => router.push(REVIEW_QUEUE)}
      />
      <main
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-4 pb-6 pt-24 md:pt-[calc(var(--desktop-header-height)+16px)]"
      >
        <NoMapPositionList onBack={() => router.push(REVIEW_QUEUE)} onCount={setCount} />
      </main>
    </div>
  );
}
