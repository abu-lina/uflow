'use client';

import { Icon } from '@iconify/react';

import { Button } from '@/components/ui/Button';
import { mdiCheck, mdiClose } from '@/lib/icons';
import { useLanguage } from '@/providers/LanguageProvider';

interface ReviewActionRowProps {
  approveDisabled: boolean;
  /** Why approve is disabled, as hover text (food: pending halal enrichment suggestions). */
  approveTitle?: string;
  rejectDisabled: boolean;
  /** Busy state on approve while a review request runs. */
  approving: boolean;
  onApprove: () => void;
  onReject: () => void;
}

/**
 * The approve/reject pair that sits above Save in the bottom action bar (FooterAction topRow).
 * uflow's own treatment (ProviderCard): shared Button, primary/danger, 48px, mdi:check/mdi:close,
 * bundled icons. Used by the admin halal page and the admin provider edit page (#548, #1319).
 */
export function ReviewActionRow({
  approveDisabled,
  approveTitle,
  rejectDisabled,
  approving,
  onApprove,
  onReject,
}: ReviewActionRowProps) {
  const { t } = useLanguage();
  return (
    <div className="flex gap-2">
      <Button
        aria-label={t('adminHalalEdit.review.approve')}
        className="h-12 flex-1 items-center justify-center gap-1.5"
        disabled={approveDisabled}
        icon={
          <div className="flex items-center">
            <Icon height={16} icon={mdiCheck} width={16} />
          </div>
        }
        loading={approving}
        title={approveTitle}
        variant="primary"
        onClick={onApprove}
      >
        {t('adminHalalEdit.review.approve')}
      </Button>
      <Button
        aria-label={t('adminHalalEdit.review.reject')}
        className="h-12 flex-1 items-center justify-center gap-1.5"
        disabled={rejectDisabled}
        icon={
          <div className="flex items-center">
            <Icon height={16} icon={mdiClose} width={16} />
          </div>
        }
        variant="danger"
        onClick={onReject}
      >
        {t('adminHalalEdit.review.reject')}
      </Button>
    </div>
  );
}
