'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';

import { IconButton } from '@/components/ui/IconButton';
import { TrustLevelIcon } from '@/components/ui/icons/TrustLevelIcon';
import { DetailListItem } from '@/features/providers/components/DetailListItem';
import { EndorseConfirmModal } from '@/features/providers/components/EndorseConfirmModal';
import { BadgeApiError, useConfirmBadge, useRevokeBadge } from '@/hooks/useBadges';
import { useIsMobile } from '@/hooks/useIsMobile';
import { useMyBadgeConfirmations } from '@/hooks/useMyBadgeConfirmations';
import type { EndorsableBadgeKey } from '@/lib/badges/endorsable';
import { getEndorseEligibility } from '@/lib/badges/endorse-eligibility';
import { useAuth } from '@/providers/auth-provider';
import { useLanguage } from '@/providers/LanguageProvider';
import { TrustLevel } from '@/types/badges';

const LoginModal = dynamic(
  () =>
    import('@/features/auth/components/LoginModal').then((mod) => ({ default: mod.LoginModal })),
  { ssr: false },
);

export interface AmenityRowItem {
  label: string;
  icon: ReactNode;
  /** Set for the five endorsable items only. */
  badgeKey?: EndorsableBadgeKey;
}

interface BadgeLike {
  id: string;
  trust_level: string;
  confirmation_count: number;
  badge_type?: { badge_key?: string } | null;
}

interface Props {
  providerId: string;
  /** Named in the dialog: "Have you experienced this at {provider} yourself?" */
  providerName: string;
  /** Existing badge rows; an item without a row is self-declared with no confirmations. */
  badges: BadgeLike[];
  items: AmenityRowItem[];
  /** provider_owner_id and user_created_id: the same two columns the database treats as the owner. */
  ownerIds: Array<string | null | undefined>;
}

interface View {
  id: string | null;
  count: number;
  trustLevel: string;
  confirmed: boolean;
}

// An unconfirmed item has no level text at all; the legend line under the heading says it once for the whole section.
const LEVEL_KEY: Record<string, string> = {
  [TrustLevel.COMMUNITY_CONFIRMED]: 'badgeTrust.communityLevel',
  [TrustLevel.UMMAH_FLOW_VERIFIED]: 'badgeTrust.verified',
};

const NO_CHANGES: Record<string, View> = {};

/**
 * The Values & Amenities rows. The five endorsable items get a quiet "+" (and a count once someone
 * confirmed); a confirm modal does the work. Counts and levels after a change come from the server response.
 */
export function EndorsableAmenityList({
  providerId,
  providerName,
  badges,
  items,
  ownerIds,
}: Props) {
  const uid = useId();
  const { t } = useLanguage();
  const { user, isLoading: isAuthLoading } = useAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const isMobile = useIsMobile();
  const { confirmBadge } = useConfirmBadge();
  const { revokeBadge } = useRevokeBadge();
  const userId = user?.id ?? null;

  // Our own results until the page brings different data. Keyed by viewer (another user signing in must not inherit
  // them) and by a signature of the badge data (a refresh with new counts wins over what we saw earlier).
  const signature = `${providerId}|${badges.map((b) => `${b.id}:${b.trust_level}:${b.confirmation_count}`).join(',')}`;
  const [overlay, setOverlay] = useState<{
    userId: string | null;
    signature: string;
    byKey: Record<string, View>;
  }>({ userId, signature, byKey: {} });
  const changes =
    overlay.userId === userId && overlay.signature === signature ? overlay.byKey : NO_CHANGES;
  const [activeKey, setActiveKey] = useState<EndorsableBadgeKey | null>(null);
  // What the modal says, captured when it opens, so its text does not change while it fades out.
  const [shown, setShown] = useState<{
    label: string;
    level: string | null;
    count: number;
    confirmed: boolean;
  } | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  // The item the viewer was working on when the login prompt opened; reopened once they are signed in.
  const [pendingKey, setPendingKey] = useState<EndorsableBadgeKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const inFlight = useRef(false);

  // LoginModal is a fixed desktop card that cannot be used below the md breakpoint, so narrow viewports use the
  // login page and come back to this page. Desktop keeps the modal and returns to the same item.
  const promptLogin = useCallback(
    (key: EndorsableBadgeKey) => {
      if (isMobile) {
        const here = `${window.location.pathname}${window.location.search}`;
        router.push(`/login?returnUrl=${encodeURIComponent(here)}`);
        return;
      }
      setPendingKey(key);
      setShowLogin(true);
    },
    [isMobile, router],
  );

  const badgeIds = useMemo(() => badges.map((b) => b.id), [badges]);
  const mine = useMyBadgeConfirmations(userId, badgeIds);
  const eligibility = useMemo(() => getEndorseEligibility(user), [user]);
  const isOwner = userId !== null && ownerIds.includes(userId);

  const viewOf = useCallback(
    (key: EndorsableBadgeKey | undefined): View => {
      const base = key ? badges.find((b) => b.badge_type?.badge_key === key) : undefined;
      const changed = key ? changes[key] : undefined;
      return (
        changed ?? {
          id: base?.id ?? null,
          count: base?.confirmation_count ?? 0,
          trustLevel: base?.trust_level ?? TrustLevel.SELF_DECLARED,
          confirmed: base ? mine.data.has(base.id) : false,
        }
      );
    },
    [badges, changes, mine.data],
  );

  // The modal's action depends on whether the viewer already confirmed, so it waits for that to be known. An item
  // without a badge row has nothing to read, and our own result after an action is known too.
  const activeBadgeKnown = activeKey
    ? Boolean(changes[activeKey]) || !badges.some((b) => b.badge_type?.badge_key === activeKey)
    : true;
  const confirmationsStatus: 'ready' | 'loading' | 'error' = activeBadgeKnown
    ? 'ready'
    : mine.isLoading || (mine.isError && mine.isFetching)
      ? 'loading'
      : mine.isError
        ? 'error'
        : 'ready';

  // The snapshot is for the fade-out only, so it must hold what was on screen at close, not what was true at open.
  const liveConfirmed = activeKey ? viewOf(activeKey).confirmed : null;
  useEffect(() => {
    if (liveConfirmed === null) return;
    setShown((prev) =>
      prev && prev.confirmed !== liveConfirmed ? { ...prev, confirmed: liveConfirmed } : prev,
    );
  }, [liveConfirmed]);

  const close = useCallback(() => {
    if (inFlight.current) return;
    setActiveKey(null);
    setErrorCode(null);
  }, []);

  const run = useCallback(async () => {
    if (!activeKey || inFlight.current) return;
    const view = viewOf(activeKey);
    inFlight.current = true;
    setBusy(true);
    setErrorCode(null);
    try {
      const data =
        view.confirmed && view.id
          ? await revokeBadge(view.id)
          : await confirmBadge(providerId, activeKey);
      setOverlay({
        userId,
        signature,
        byKey: {
          ...changes,
          [activeKey]: {
            id: data.id ?? view.id,
            count: data.confirmation_count,
            trustLevel: data.trust_level,
            confirmed: Boolean(data.confirmed),
          },
        },
      });
      void queryClient.invalidateQueries({ queryKey: ['my-badge-confirmations', userId] });
      setActiveKey(null);
    } catch (error) {
      const code = error instanceof BadgeApiError ? error.code : 'UNKNOWN';
      if (code === 'UNAUTHENTICATED') {
        // Not an error text: close this modal so only the login prompt is on screen, and come back after login.
        setActiveKey(null);
        promptLogin(activeKey);
      } else {
        setErrorCode(code);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [
    activeKey,
    changes,
    confirmBadge,
    promptLogin,
    providerId,
    queryClient,
    revokeBadge,
    signature,
    userId,
    viewOf,
  ]);

  const levelText = useCallback(
    (trustLevel: string) => (LEVEL_KEY[trustLevel] ? t(LEVEL_KEY[trustLevel]) : null),
    [t],
  );
  const countText = useCallback(
    (count: number) =>
      t(count === 1 ? 'badgeTrust.confirmationsOne' : 'badgeTrust.confirmationsOther', { count }),
    [t],
  );

  const openModal = useCallback(
    (key: EndorsableBadgeKey) => {
      const view = viewOf(key);
      setShown({
        label: items.find((i) => i.badgeKey === key)?.label ?? '',
        level: levelText(view.trustLevel),
        count: view.count,
        confirmed: view.confirmed,
      });
      setActiveKey(key);
    },
    [items, levelText, viewOf],
  );

  // Back to the same item once the login prompt is gone and a user is present. Without a user the wish
  // is dropped after a moment, so a later unrelated sign-in does not open a modal out of nowhere.
  useEffect(() => {
    if (!pendingKey || showLogin) return;
    if (userId) {
      openModal(pendingKey);
      setPendingKey(null);
      return;
    }
    const timer = setTimeout(() => setPendingKey(null), 5000);
    return () => clearTimeout(timer);
  }, [openModal, pendingKey, showLogin, userId]);

  const openFor = (key: EndorsableBadgeKey) => {
    if (!userId) return promptLogin(key);
    setErrorCode(null);
    openModal(key);
  };

  const isShielded = (trustLevel: string) =>
    trustLevel === TrustLevel.COMMUNITY_CONFIRMED || trustLevel === TrustLevel.UMMAH_FLOW_VERIFIED;
  // One plain line says what an unshielded row is, instead of a label on every row.
  const showLegend = items.some((item) => !isShielded(viewOf(item.badgeKey).trustLevel));

  return (
    <>
      {showLegend && (
        <p className="px-2 pb-1 text-sm text-text-secondary">{t('badgeTrust.legend')}</p>
      )}
      {items.map((item, index) => {
        const view = viewOf(item.badgeKey);
        const shielded = isShielded(view.trustLevel);
        const nameId = `${uid}-${index}-name`;
        const countId = `${uid}-${index}-count`;
        const mineId = `${uid}-${index}-mine`;
        const trailing = item.badgeKey ? (
          isAuthLoading ? (
            // Same footprint as the button, so the row does not jump when auth resolves.
            <span aria-hidden="true" className="h-8 w-8" />
          ) : (
            <>
              {view.count > 0 && (
                <>
                  <span aria-hidden="true" className="text-sm tabular-nums text-text-secondary">
                    {view.count}
                  </span>
                  <span className="sr-only" id={countId}>
                    {countText(view.count)}
                  </span>
                </>
              )}
              {!isOwner && (
                <IconButton
                  // The check opens a dialog, so it announces a dialog; the state is in the name, built by the browser from
                  // the text it points to (item, count, "you confirmed this"), not glued together here.
                  aria-haspopup="dialog"
                  aria-label={t('badgeTrust.confirmControl', { item: item.label })}
                  aria-labelledby={[
                    nameId,
                    view.count > 0 ? countId : null,
                    view.confirmed ? mineId : null,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  // 32px shape, 44px hit area (6px of invisible padding on every side), focus ring in the same rounded shape.
                  className="relative after:absolute after:-inset-1.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  icon={
                    // Outlined teal circle-check; the same check filled teal once it is yours.
                    <CircleCheck
                      aria-hidden="true"
                      className={
                        view.confirmed ? 'size-5 fill-primary text-white' : 'size-5 text-primary'
                      }
                    />
                  }
                  size="sm"
                  type="button"
                  variant="quiet"
                  onClick={() => openFor(item.badgeKey as EndorsableBadgeKey)}
                />
              )}
              {!isOwner && (
                <>
                  <span className="sr-only" id={nameId}>
                    {t('badgeTrust.confirmControl', { item: item.label })}
                  </span>
                  {view.confirmed && (
                    <span className="sr-only" id={mineId}>
                      {t('badgeTrust.youConfirmed')}
                    </span>
                  )}
                </>
              )}
            </>
          )
        ) : undefined;

        return (
          <DetailListItem
            key={item.label}
            icon={item.icon}
            label={item.label}
            labelSuffix={
              <>
                {shielded && (
                  <span className="inline-flex shrink-0" data-shield="">
                    <TrustLevelIcon
                      aria-hidden="true"
                      className="h-5 w-5"
                      trustLevel={view.trustLevel as TrustLevel}
                    />
                  </span>
                )}
                {/* For screen readers only: what sighted users get from the legend line and the shield. */}
                <span className="sr-only">
                  {shielded ? levelText(view.trustLevel) : t('badgeTrust.listedByBusiness')}
                </span>
              </>
            }
            trailing={trailing}
          />
        );
      })}

      <EndorseConfirmModal
        busy={busy}
        countLabel={shown && shown.count > 0 ? countText(shown.count) : null}
        eligibility={eligibility}
        errorCode={errorCode}
        isConfirmed={activeKey ? viewOf(activeKey).confirmed : (shown?.confirmed ?? false)}
        isOpen={activeKey !== null}
        itemLabel={shown?.label ?? ''}
        levelLabel={shown?.level ?? null}
        providerName={providerName}
        status={confirmationsStatus}
        onClose={close}
        onConfirm={() => void run()}
        onRetryLoad={mine.refetch}
      />
      {showLogin && <LoginModal onClose={() => setShowLogin(false)} />}
    </>
  );
}
