import type { Page } from '@playwright/test';

// #1225: the lane self-check may only load its own server. One origin rule covers //host, /\host and
// absolute URLs; it runs on LANE_CHECK_PATH before page.goto() and on every main-frame navigation after it.
// The fixture's own-origin collectors use the same rule.
export function isSameOrigin(url: string, baseURL: string): boolean {
  return URL.canParse(url) && new URL(url).origin === new URL(baseURL).origin;
}

// The fixture's own-origin collectors: exact origin, so :3193 does not own :31930. No baseURL owns nothing.
export function ownUrl(baseURL: string | undefined): (url: string) => boolean {
  return (url) => !!baseURL && isSameOrigin(url, baseURL);
}

// Unset means the home page; set but blank is a mistake, not a request for the home page.
export function laneCheckRoute(value: string | undefined): string {
  if (value === undefined) return '/';
  if (!value.trim())
    throw new Error('LANE_CHECK_PATH is set but empty: unset it or give a path like /providers.');
  return value;
}

const offOrigin = (url: string, baseURL: string) =>
  `${url} is not on ${new URL(baseURL).origin}: the lane self-check only loads this lane's server.`;

export function sameOriginUrl(target: string, baseURL: string): URL {
  const url = new URL(target, baseURL);
  if (!isSameOrigin(url.href, baseURL))
    throw new Error(
      `LANE_CHECK_PATH must be a path on this lane's server: ${target} resolves to ${offOrigin(url.href, baseURL)}`,
    );
  return url;
}

// Loads route and returns a check to re-run before the screenshot. Every main-frame navigation off the
// origin is recorded. New navigations (client-side redirects) are aborted before they are sent; server
// redirect hops cannot be intercepted by page.route, so those are only detected.
export async function gotoSameOrigin(
  page: Page,
  route: string,
  baseURL: string,
): Promise<() => void> {
  const target = sameOriginUrl(route, baseURL).href;
  const left: string[] = [];
  const offMainFrame = (req: { isNavigationRequest(): boolean; frame(): unknown; url(): string }) =>
    req.isNavigationRequest() &&
    req.frame() === page.mainFrame() &&
    !isSameOrigin(req.url(), baseURL);
  let leave: () => void = () => {};
  const leftOrigin = new Promise<void>((resolve) => (leave = resolve));
  // page.route never sees server redirect hops; the request event does, as soon as each hop starts.
  page.on('request', (req) => {
    if (!offMainFrame(req)) return;
    left.push(req.url());
    leave();
  });
  await page.route('**/*', (r) => (offMainFrame(r.request()) ? r.abort() : r.fallback()));

  const check = () => {
    const url = left[0] ?? page.url();
    if (!isSameOrigin(url, baseURL))
      throw new Error(`The page navigated away: ${offOrigin(url, baseURL)}`);
  };
  const loaded = page.goto(target);
  loaded.catch(() => {}); // settles after we have already failed on an off-origin hop
  try {
    // Fail on the first off-origin hop instead of waiting for a load that may never come.
    await Promise.race([loaded, leftOrigin]);
  } catch (e) {
    check(); // an aborted or failed off-origin hop reports as such, not as a network error
    throw e;
  }
  check();
  return check;
}

// The only way the self-check writes evidence: check the origin first, screenshot after.
export async function screenshotOnOrigin(
  page: Page,
  assertStillOnOrigin: () => void,
  path: string,
): Promise<void> {
  assertStillOnOrigin();
  await page.screenshot({ path, fullPage: true });
}
