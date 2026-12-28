import { SLUG, HttpError, body, dispatch, feature, features, json, projects, route } from '../lib/server.js';

export const GET = route(async (request) => {
  const slug = new URL(request.url, 'http://localhost').searchParams.get('slug');
  if (slug === null) {
    const [list, names] = await Promise.all([features(), projects()]);
    return json({ features: list, projects: names });
  }
  if (!SLUG.test(slug)) throw new HttpError(400, 'Tên không hợp lệ');
  return json(await feature(slug));
});

export const POST = route(async (request) => {
  await dispatch(await body(request));
  return json({ ok: true }, 202);
});
