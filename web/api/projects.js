import { getProject } from '../lib/features.js';
import { listProjects, removeProject, saveProject } from '../lib/projects.js';
import { body, json, repoName, route } from '../lib/server.js';

export const GET = route(async (request, gh) => json(
  new URL(request.url, 'http://localhost').searchParams.has('repo') ? await getProject(gh, repoName(request)) : await listProjects(gh)));

export const POST = route(async (request, gh) => {
  const repo = repoName(request);
  const data = await body(request);
  await (data.remove === true ? removeProject(gh, repo) : saveProject(gh, repo, data));
  return json({ ok: true });
});
