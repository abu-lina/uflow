/**
 * Badge Hooks
 * React hooks for managing badge operations in the frontend
 */

import { useState, useEffect, useCallback } from 'react';
import type { EntityType, BadgeType, BadgeWithConfirmationStatus } from '@/types/badges';

// ============================================================================
// BADGE FETCHING HOOKS
// ============================================================================

/**
 * Hook to fetch badges for an entity (provider or community_service)
 * @param entityId - The entity ID
 * @param entityType - The entity type
 * @param enabled - Whether to enable the query (default: true)
 */
export function useBadges(
  entityId: string | null | undefined,
  entityType: EntityType,
  enabled: boolean = true,
) {
  const [badges, setBadges] = useState<BadgeWithConfirmationStatus[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBadges = useCallback(async () => {
    if (!entityId || !enabled) {
      setBadges([]);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/badges/entity?entityId=${entityId}&entityType=${entityType}`,
      );

      if (!response.ok) {
        throw new Error('Failed to fetch badges');
      }

      const result = await response.json();

      if (result.error) {
        throw new Error(result.error);
      }

      setBadges(result.data || []);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to fetch badges';
      setError(errorMessage);
      console.error('[useBadges] Error:', err);
    } finally {
      setLoading(false);
    }
  }, [entityId, entityType, enabled]);

  useEffect(() => {
    fetchBadges();
  }, [fetchBadges]);

  return {
    badges,
    loading,
    error,
    refetch: fetchBadges,
  };
}

/**
 * Hook to fetch all available badge types
 */
export function useBadgeTypes() {
  const [badgeTypes, setBadgeTypes] = useState<BadgeType[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchBadgeTypes() {
      setLoading(true);
      setError(null);

      try {
        // This would typically be an API endpoint, but for now we'll use the service directly
        // In a production setup, you'd create a GET /api/badges/types endpoint
        const { getBadgeTypes } = await import('@/services/badges');
        const types = await getBadgeTypes();
        setBadgeTypes(types);
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to fetch badge types';
        setError(errorMessage);
        console.error('[useBadgeTypes] Error:', err);
      } finally {
        setLoading(false);
      }
    }

    fetchBadgeTypes();
  }, []);

  return {
    badgeTypes,
    loading,
    error,
  };
}

// ============================================================================
// BADGE CONFIRMATION HOOKS
// ============================================================================

/** Error from /api/badges/:id/(confirm|revoke); `code` is the route's typed error code. */
export class BadgeApiError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'BadgeApiError';
  }
}

async function readBadgeResponse(response: Response, fallbackMessage: string) {
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.error) {
    throw new BadgeApiError(
      body?.error?.code ?? 'UNKNOWN',
      body?.error?.message ?? fallbackMessage,
    );
  }
  return body?.data;
}

/**
 * Hook to confirm one of the endorsable amenities of a provider. The badge row is created on the first
 * confirmation, so this takes the provider and badge key, not a badge id.
 */
export function useConfirmBadge() {
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const confirmBadge = useCallback(async (providerId: string, badgeKey: string) => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/providers/${providerId}/badges/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ badgeKey }),
      });
      return await readBadgeResponse(response, 'Failed to confirm badge');
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to confirm badge';
      setError(errorMessage);
      console.error('[useConfirmBadge] Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  return {
    confirmBadge,
    loading,
    error,
  };
}

/**
 * Hook to revoke a badge confirmation
 */
export function useRevokeBadge() {
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const revokeBadge = useCallback(async (badgeId: string) => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`/api/badges/${badgeId}/revoke`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      return await readBadgeResponse(response, 'Failed to revoke badge confirmation');
    } catch (err) {
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to revoke badge confirmation';
      setError(errorMessage);
      console.error('[useRevokeBadge] Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  return {
    revokeBadge,
    loading,
    error,
  };
}
