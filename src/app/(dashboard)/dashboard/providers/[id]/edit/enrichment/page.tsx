'use client';

import { use } from 'react';

import { EnrichmentReviewPanel } from '@/features/admin/components/EnrichmentReviewPanel';
import { EditSubPageLayout } from '@/components/layout/EditSubPageLayout';
import { useBackOrFallback } from '@/hooks/useBackOrFallback';

export default function EditEnrichmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const goBack = useBackOrFallback('/');

  return (
    <EditSubPageLayout
      primaryButton={{
        label: 'Back to Edit',
        icon: 'material-symbols:arrow-back',
        onClick: goBack,
      }}
      title="Enrichment Review"
    >
      <EnrichmentReviewPanel providerId={id} />
    </EditSubPageLayout>
  );
}
