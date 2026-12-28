import { dispatch, getFeature, listFeatures } from '../lib/features.js';
import { body, json, repoName, route, writableRepo } from '../lib/server.js';

export const GET = route(async (request, gh) => {
  const repo = repoName(request);
  const slug = new URL(request.url, 'http://localhost').searchParams.get('slug');
  if (slug === null) return json(await listFeatures(gh, repo));
  const [feature] = await Promise.all([getFeature(gh, repo, slug), writableRepo(gh, repo)]);
  return json(feature);
});

export const POST = route(async (request, gh) => {
  await dispatch(gh, repoName(request), await body(request));
  return json({ ok: true }, 202);
});
