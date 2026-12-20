/**
 * Badge Hooks
 * Endorsement (confirm and revoke through the typed routes) and the admin verify hooks.
 */

import { useState, useCallback } from 'react';

// ============================================================================
// BADGE CONFIRMATION HOOKS
// ============================================================================

/** Error from the badge routes; `code` is the route's typed error code. */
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
 * Confirm one of the endorsable amenities of a provider. The badge row is created on the first confirmation, so
 * this takes the provider and the badge key, not a badge id.
 */
export function useConfirmBadge() {
  const confirmBadge = useCallback(async (providerId: string, badgeKey: string) => {
    const response = await fetch(`/api/providers/${providerId}/badges/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ badgeKey }),
    });
    return readBadgeResponse(response, 'Failed to confirm badge');
  }, []);

  return { confirmBadge };
}

/** Withdraw the signed-in user's confirmation of a badge. */
export function useRevokeBadge() {
  const revokeBadge = useCallback(async (badgeId: string) => {
    const response = await fetch(`/api/badges/${badgeId}/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    return readBadgeResponse(response, 'Failed to revoke badge confirmation');
  }, []);

  return { revokeBadge };
}

// ============================================================================
// ADMIN BADGE HOOKS
// ============================================================================

/**
 * Hook to verify a badge (admin only)
 */
export function useVerifyBadge() {
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const verifyBadge = useCallback(async (badgeId: string, reason?: string) => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/admin/badges/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ badgeId, reason }),
      });

      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || 'Failed to verify badge');
      }

      const result = await response.json();

      if (result.error) {
        throw new Error(result.error);
      }

      return result.data;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to verify badge';
      setError(errorMessage);
      console.error('[useVerifyBadge] Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  return {
    verifyBadge,
    loading,
    error,
  };
}

/**
 * Hook to unverify a badge (admin only)
 */
export function useUnverifyBadge() {
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const unverifyBadge = useCallback(async (badgeId: string) => {
    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/admin/badges/unverify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ badgeId }),
      });

      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || 'Failed to unverify badge');
      }

      const result = await response.json();

      if (result.error) {
        throw new Error(result.error);
      }

      return result.data;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to unverify badge';
      setError(errorMessage);
      console.error('[useUnverifyBadge] Error:', err);
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  return {
    unverifyBadge,
    loading,
    error,
  };
}
