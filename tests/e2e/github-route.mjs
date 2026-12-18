// A fake api.github.com for browser tests, built on the in-memory GitHub of tests/store/helpers.mjs.
// Nothing here ever reaches the real GitHub: every request to api.github.com is answered by page.route/context.route.
import { fakeGitHub, TOKEN as FAKE_TOKEN } from '../store/helpers.mjs';

export { fakeGitHub, FAKE_TOKEN };

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': '*',
};

/**
 * Answer everything sent to https://api.github.com/ in this browser context from `gh` (a fakeGitHub()).
 * Returns {requests}: every request seen, with the Authorization header it carried.
 * When gh.offline is true the request fails like a dropped connection.
 */
export async function routeGitHub(context, gh) {
  const requests = [];
  await context.route('https://api.github.com/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: { ...CORS, 'access-control-allow-methods': 'GET,PUT,DELETE,POST', 'access-control-allow-headers': 'authorization,content-type,accept,x-github-api-version', 'access-control-max-age': '600' } });
    }
    const h = await req.allHeaders();
    requests.push({ url: req.url(), method: req.method(), authorization: h.authorization || null });
    if (gh.offline) return route.abort('internetdisconnected');
    const res = await gh.fetch(req.url(), {
      method: req.method(),
      headers: { Authorization: h.authorization, Accept: h.accept },
      body: req.postData() || undefined,
    });
    const headers = { ...CORS };
    res.headers.forEach((v, k) => { headers[k] = v; });
    return route.fulfill({ status: res.status, headers, body: Buffer.from(await res.arrayBuffer()) });
  });
  return { requests };
}
