// #1225: the lane self-check may only load its own server. Checked on LANE_CHECK_PATH before page.goto()
// and on page.url() after it (redirects). One origin rule covers //host, /\host and absolute URLs.
export function sameOriginUrl(target: string, baseURL: string): URL {
  const origin = new URL(baseURL).origin;
  const url = new URL(target, baseURL);
  if (url.origin !== origin)
    throw new Error(
      `LANE_CHECK_PATH must be a path on this lane's server: ${target} resolves to ${url.href}, which is not on ${origin}.`,
    );
  return url;
}
