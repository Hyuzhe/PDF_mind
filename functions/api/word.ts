import { Env, PagesFunctionWithEnv } from '../types';
import { computeRequestFingerprint, ensureAuthorizedSession, isSessionValidationDisabled } from '../session-store';
import { createLogger } from '../logger';

interface WordRequest {
  sessionId?: string;
  sessionToken?: string;
  markdown_base64?: string;
  markdown?: string;
  filename?: string;
}

function collectRequestOriginCandidates(request: Request) {
  const candidates = new Set<string>();

  const originHeader = request.headers.get('Origin');
  if (originHeader) {
    candidates.add(originHeader);
  }

  const referer = request.headers.get('Referer');
  if (referer) {
    try {
      const refererUrl = new URL(referer);
      candidates.add(refererUrl.origin);

      const originParam = refererUrl.searchParams.get('origin');
      if (originParam) {
        candidates.add(originParam);
      }

      const parentOrigin = refererUrl.searchParams.get('parentOrigin');
      if (parentOrigin) {
        candidates.add(parentOrigin);
      }
    } catch {
      // ignore malformed referer values
    }
  }

  return Array.from(candidates);
}

function textToBase64(text: string) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

async function callWordFc(env: Env, payload: { markdown_base64: string; filename?: string }) {
  const url = env.WORD_FC_URL;
  
  if (!url) {
    throw new Error('WORD_FC_URL not configured');
  }

  const bearer = env.WORD_FC_BEARER;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const errorText = await resp.text();
    throw new Error(errorText || `Word FC request failed (${resp.status})`);
  }

  const arrayBuffer = await resp.arrayBuffer();
  const mimeType =
    resp.headers.get('content-type') ??
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  return { arrayBuffer, mimeType };
}

export const onRequestPost: PagesFunctionWithEnv = async (context) => {
  const logger = createLogger(context.env, 'api/word');

  if (context.request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let body: WordRequest;
  try {
    body = await context.request.json() as WordRequest;
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const bypassAuth = isSessionValidationDisabled(context.env);

  const rawSessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  const sessionId = rawSessionId || (bypassAuth ? 'dev-session' : '');
  if (!sessionId) {
    return Response.json({ error: 'Missing sessionId' }, { status: 400 });
  }

  const rawToken = typeof body.sessionToken === 'string' ? body.sessionToken.trim() : '';
  const sessionToken = rawToken || (bypassAuth ? 'dev-token' : '');
  if (!sessionToken && !bypassAuth) {
    return Response.json({ error: 'Missing session token' }, { status: 401 });
  }

  const fingerprint = computeRequestFingerprint(context.request);
  const originCandidates = collectRequestOriginCandidates(context.request);
  if (!bypassAuth || sessionToken) {
    await ensureAuthorizedSession(context.env, sessionId, {
      token: sessionToken,
      fingerprint,
      origin: originCandidates[0] ?? null,
      originCandidates,
    });
  }

  const markdownBase64 =
    typeof body.markdown_base64 === 'string' && body.markdown_base64.trim()
      ? body.markdown_base64.trim()
      : typeof body.markdown === 'string'
        ? textToBase64(body.markdown)
        : '';

  if (!markdownBase64) {
    return Response.json({ error: 'Missing markdown content' }, { status: 400 });
  }

  const filename = typeof body.filename === 'string' && body.filename.trim() ? body.filename.trim() : 'notes.docx';

  try {
    const result = await callWordFc(context.env, {
      markdown_base64: markdownBase64,
      filename,
    });

    return new Response(result.arrayBuffer, {
      status: 200,
      headers: {
        'Content-Type': result.mimeType,
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Word export failed';
    logger.error('Word export error', { error: message });
    return Response.json({ error: message }, { status: 500 });
  }
};

