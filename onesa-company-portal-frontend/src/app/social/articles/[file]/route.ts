import '@/lib/server/tls-trust';
import sharp from 'sharp';
import {publicImageId} from '@/lib/news-stories';
import {socialImage} from '@/lib/metadata';

async function publicImage(id: string, signal: AbortSignal) {
  const backend = process.env.BACKEND_URL || 'http://127.0.0.1:8300';
  const response = await fetch(backend + '/api/v1/public/files/' + id + '/download', {
    cache: 'no-store', redirect: 'error', credentials: 'omit',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  const type = response.headers.get('content-type')?.split(';')[0];
  if (!response.ok || !type || !['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
    await response.body?.cancel();
    throw new Error('Public image unavailable');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing image');
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 10 * 1024 * 1024) {
      await reader.cancel();
      throw new Error('Image too large');
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

export async function GET(request: Request, {params}: {params: Promise<{file: string}>}) {
  const {file} = await params;
  if (!file.endsWith('.jpg')) return new Response(null, {status: 404});
  const key = file.slice(0, -4);
  if (!publicImageId.test(key)) return new Response(null, {status: 404});
  try {
    const input = await publicImage(key, request.signal);
    const image = sharp(input, {limitInputPixels: 32_000_000});
    const {format} = await image.metadata();
    if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('Unsupported format');
    const jpeg = await image.autoOrient().resize(1200, 630, {
      fit: 'contain', background: '#ffffff',
    }).flatten({background: '#ffffff'}).jpeg({quality: 88}).toBuffer();
    return new Response(new Uint8Array(jpeg), {headers: {
      'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    }});
  } catch {
    return Response.redirect(socialImage.url, 302);
  }
}
