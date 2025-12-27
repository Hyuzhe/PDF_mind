import { PagesFunction } from '../types';

const ALLOWED_HOSTS = new Set(['mule-router-assets.muleusercontent.com']);

export const onRequest: PagesFunction = async ({ request }) => {
  const url = new URL(request.url);
  const target = url.searchParams.get('url');
  if (!target) {
    return new Response('Missing url parameter', { status: 400 });
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(target);
  } catch {
    return new Response('Invalid url parameter', { status: 400 });
  }

  if (!ALLOWED_HOSTS.has(targetUrl.hostname)) {
    return new Response('Host not allowed', { status: 403 });
  }

  const upstream = await fetch(targetUrl.toString());
  if (!upstream.ok || !upstream.body) {
    return new Response('Failed to fetch asset', { status: upstream.status || 502 });
  }

  const headers = new Headers(upstream.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.delete('content-security-policy');
  headers.delete('content-security-policy-report-only');

  return new Response(upstream.body, {
    status: 200,
    headers,
  });
};
