import type { Page } from '@playwright/test';

// #1225: the lane self-check may only load its own server. One origin rule covers //host, /\host and
// absolute URLs; it runs on LANE_CHECK_PATH before page.goto() and on page.url() after it (redirects).
// The fixture's own-origin collectors use the same rule.
export function isSameOrigin(url: string, baseURL: string): boolean {
  return URL.canParse(url) && new URL(url).origin === new URL(baseURL).origin;
}

export function sameOriginUrl(target: string, baseURL: string): URL {
  const url = new URL(target, baseURL);
  if (!isSameOrigin(url.href, baseURL))
    throw new Error(
      `LANE_CHECK_PATH must be a path on this lane's server: ${target} resolves to ${url.href}, which is not on ${new URL(baseURL).origin}.`,
    );
  return url;
}

export async function gotoSameOrigin(page: Page, route: string, baseURL: string): Promise<void> {
  await page.goto(sameOriginUrl(route, baseURL).href);
  sameOriginUrl(page.url(), baseURL);
}
