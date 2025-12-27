import JSZip from 'jszip';
import { PagesFunction } from '../types';

type AssetPayload = {
  type: 'base64' | 'url';
  data: string;
  fileName?: string;
};

const ALLOWED_HOSTS = new Set(['mule-router-assets.muleusercontent.com']);

async function fetchRemoteAsset(urlString: string) {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error('Invalid asset URL');
  }

  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error('Host not allowed');
  }

  const response = await fetch(parsed.toString());
  if (!response.ok) {
    throw new Error(`Failed to fetch asset (${response.status})`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const mimeType = response.headers.get('content-type') ?? 'application/octet-stream';
  return { arrayBuffer, mimeType };
}

function base64ToArrayBuffer(base64: string) {
  const cleaned = base64.replace(/\s+/g, '');
  const binaryString = typeof atob === 'function' ? atob(cleaned) : Buffer.from(cleaned, 'base64').toString('binary');
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

export const onRequest: PagesFunction = async ({ request }) => {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  let payload: { assets?: AssetPayload[]; downloadName?: string } = {};
  try {
    payload = await request.json();
  } catch {
    return new Response('Invalid JSON body', { status: 400 });
  }

  const assets = Array.isArray(payload.assets) ? payload.assets : [];
  if (assets.length === 0) {
    return new Response('No assets provided', { status: 400 });
  }

  const processed = [];
  for (const asset of assets) {
    if (!asset || (asset.type !== 'base64' && asset.type !== 'url') || typeof asset.data !== 'string') {
      return new Response('Invalid asset payload', { status: 400 });
    }

    if (asset.type === 'base64') {
      processed.push({
        buffer: base64ToArrayBuffer(asset.data),
        mimeType: 'image/png',
        fileName: asset.fileName,
      });
    } else {
      try {
        const remote = await fetchRemoteAsset(asset.data);
        processed.push({
          buffer: remote.arrayBuffer,
          mimeType: remote.mimeType,
          fileName: asset.fileName,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Failed to fetch asset';
        return new Response(message, { status: 400 });
      }
    }
  }

  if (processed.length === 1) {
    const single = processed[0];
    return new Response(single.buffer, {
      status: 200,
      headers: {
        'Content-Type': single.mimeType,
        'Content-Disposition': `attachment; filename="${single.fileName || 'asset.png'}"`,
      },
    });
  }

  const zip = new JSZip();
  processed.forEach((item, index) => {
    const name = item.fileName || `asset-${index + 1}.png`;
    zip.file(name, item.buffer);
  });
  const zipped = await zip.generateAsync({ type: 'uint8array' });
  const downloadName = payload.downloadName || `prodent-assets-${Date.now()}.zip`;

  return new Response(zipped, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${downloadName}"`,
    },
  });
};
