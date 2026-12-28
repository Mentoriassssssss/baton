import { body, json, repoName, route } from '../lib/server.js';
import { openSetup } from '../lib/setup.js';

export const POST = route(async (request, gh) => json({ url: await openSetup(gh, repoName(request), await body(request)) }, 201));
