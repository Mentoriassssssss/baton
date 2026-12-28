import { env, json, route } from '../lib/server.js';

export const GET = route(async (request, gh) => {
  const [user, { installations }] = await Promise.all([gh('/user'), gh('/user/installations?per_page=100')]);
  const lists = await Promise.all(installations.filter((i) => !i.suspended_at)
    .map((i) => gh(`/user/installations/${i.id}/repositories?per_page=100`, { optional: true })));
  const repos = lists.flatMap((l) => l?.repositories ?? []).filter((r) => r.permissions?.push && !r.archived)
    .sort((a, b) => String(b.pushed_at).localeCompare(String(a.pushed_at)))
    .map((r) => ({ name: r.full_name, private: r.private }));
  return json({ user: user.login, repos, more: lists.some((l) => l?.total_count > 100), install: `https://github.com/apps/${env('GITHUB_APP_SLUG')}/installations/new` });
});
