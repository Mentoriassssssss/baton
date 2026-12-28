import { dispatch, getFeature } from '../lib/features.js';
import { body, json, repoName, route } from '../lib/server.js';

export const GET = route(async (request, gh) =>
  json(await getFeature(gh, repoName(request), new URL(request.url, 'http://localhost').searchParams.get('slug') ?? '')));

export const POST = route(async (request, gh) => {
  await dispatch(gh, repoName(request), await body(request));
  return json({ ok: true }, 202);
});
