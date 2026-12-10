import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { demoLogin, login, logout, sameOrigin, sessionUser, staffOnly } from '../../../server/auth.ts';
import { confirmPickup, decideClaim, getClaimProof, reviewMatch, submitClaim } from '../../../server/claims.ts';
import { dashboard, desk, finderHandoffs, markRead } from '../../../server/dashboard.ts';
import { RequestError, requireValue } from '../../../server/errors.ts';
import { checkIn, formBody, getPhoto, readBody, recentEvents, reportById, saveReport } from '../../../server/reports.ts';
import { demoMode, isVercel, pollUpdates } from '../../../server/settings.ts';
import { appConfig } from '../../../server/firebase-config.ts';
import { liveResponse } from '../../../server/live.ts';
import { datasetCsv, datasetPage } from '../../../server/dataset.ts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ path: string[] }> };
const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };

function json(payload: unknown, status = 200, cookie?: string) {
  return Response.json(payload, { status, headers: { ...privateHeaders, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
}

function photo(data: Buffer, attachment = false) {
  return new Response(new Uint8Array(data), { headers: {
    ...privateHeaders, 'Content-Type': 'image/webp',
    ...(attachment ? { 'Content-Disposition': 'attachment; filename="amber-trailmark-bottle.webp"' } : {}),
  } });
}

async function fields(request: Request): Promise<Record<string, unknown>> {
  requireValue(request.headers.get('content-type')?.startsWith('application/json'), 415, 'Send a JSON request.');
  const raw = await readBody(request, 12_000);
  try {
    const parsed = JSON.parse(raw.toString('utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // Invalid JSON and non-object values receive the same response.
  }
  throw new RequestError(400, 'The request body is invalid.');
}

async function handle(request: Request, context: Context) {
  const { path } = await context.params;
  const route = path.join('/');
  const method = request.method;
  if (method !== 'GET') sameOrigin(request);
  if (method === 'GET' && route === 'dataset') return json(datasetPage(new URL(request.url).searchParams));
  if (method === 'GET' && route === 'dataset/download') return new Response(datasetCsv(new URL(request.url).searchParams), { headers: {
    'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="delhi-metro-found-items.csv"', 'X-Content-Type-Options': 'nosniff',
  } });
  requireValue(!isVercel(), 503, 'Use the persistent campus workspace for reports and sign-in.');
  if (method === 'POST' && route === 'session/login') {
    requireValue(appConfig().passwordLogin, 404, 'Use Google sign-in.');
    const { email, password } = await fields(request);
    const result = await login(request, email, password);
    return json(result.user, 200, result.cookie);
  }
  if (method === 'POST' && route === 'session/google') {
    const { googleLogin } = await import('../../../server/firebase.ts');
    const result = await googleLogin(request, (await fields(request)).idToken);
    return json(result.user, 200, result.cookie);
  }
  if (method === 'POST' && route === 'session/demo') {
    requireValue(demoMode(), 404, 'This route is unavailable.');
    const result = demoLogin(request, (await fields(request)).role);
    return json(result.user, 200, result.cookie);
  }
  if (method === 'POST' && route === 'session/logout') return json({ ok: true }, 200, logout(request));

  const user = sessionUser(request.headers);
  if (method === 'GET' && route === 'state') return json(dashboard(user));
  if (method === 'GET' && route === 'demo/sample-photo') {
    requireValue(demoMode(), 404, 'This route is unavailable.');
    return photo(await readFile(resolve('demo/assets/amber-0.webp')), new URL(request.url).searchParams.has('download'));
  }
  requireValue(user, 401, 'Sign in to continue.');
  if (method === 'GET' && route === 'live') {
    return pollUpdates() ? new Response(null, { status: 204, headers: privateHeaders }) : liveResponse(request, user);
  }
  if (method === 'GET' && route === 'finder/handoffs') return json(finderHandoffs(user));

  const [area, id, action] = path;
  if (area === 'reports') {
    if (method === 'POST' && path.length === 1) return json(await saveReport(request, user), 201);
    if (method === 'PATCH' && path.length === 2) return json(await saveReport(request, user, id));
    if (method === 'GET' && path.length === 3 && action === 'photo') return photo(await getPhoto(user, id));
    if (method === 'GET' && path.length === 3 && action === 'events') {
      const report = reportById(id);
      requireValue(report && (report.owner_id === user.id || user.role === 'staff'), 404, 'Report was not found.');
      return json(recentEvents(undefined, id));
    }
  }
  if (area === 'notifications' && method === 'POST' && path.length === 3 && action === 'read') return json(markRead(user, id));
  if (area === 'matches' && method === 'POST' && path.length === 3 && action === 'claim') {
    if (request.headers.get('content-type')?.startsWith('multipart/form-data;')) {
      const form = await formBody(request);
      return json(await submitClaim(user, id, { answer: form.get('answer'), supportingNote: form.get('supportingNote'), proof: form.get('proof') }), 201);
    }
    const { answer, supportingNote } = await fields(request);
    return json(await submitClaim(user, id, { answer, supportingNote }), 201);
  }
  if (area === 'desk') {
    staffOnly(user);
    if (method === 'GET' && path.length === 1) return json(desk());
    const target = path[3];
    if (method === 'GET' && id === 'claims' && target === 'proof' && path.length === 5) return photo(await getClaimProof(action, path[4]));
    if (method === 'POST' && path.length === 4) {
      if (id === 'reports' && target === 'check-in') return json(checkIn(user, action));
      if (id === 'matches' && target === 'review') return json(reviewMatch(action, (await fields(request)).decision));
      if (id === 'claims' && target === 'decision') {
        const { decision, reason, method, evidenceChecked } = await fields(request);
        return json(decideClaim(user, action, decision, { reason, method, evidenceChecked }));
      }
      if (id === 'claims' && target === 'pickup') {
        const { code, identityChecked } = await fields(request);
        return json(confirmPickup(user, action, code, identityChecked));
      }
    }
  }
  throw new RequestError(404, 'This route is unavailable.');
}

async function dispatch(request: Request, context: Context) {
  try {
    return await handle(request, context);
  } catch (error) {
    if (error instanceof RequestError) return json({ error: error.message }, error.status);
    console.error('[api]', error instanceof Error ? error.message : 'Unexpected failure');
    return json({ error: 'The request could not be completed. Try again.' }, 500);
  }
}

export { dispatch as GET, dispatch as POST, dispatch as PATCH };
