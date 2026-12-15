// Static covers must be available on the CDN even when the CMS is offline.
import {mkdir} from 'node:fs/promises';
import sharp from 'sharp';

await mkdir('public/social/covers', {recursive:true});
for (const [key, source] of [
  ['factory', 'industry-industrial-960.webp'],
  ['inception', 'onesa-inception-2048.webp'],
  ['lisbon', 'industry-travel-960.webp'],
]) {
  await sharp('public/images/' + source)
    .resize(1200, 630, {fit: key === 'inception' ? 'contain' : 'cover', background:'#ffffff'})
    .flatten({background:'#ffffff'}).jpeg({quality:88})
    .toFile('public/social/covers/' + key + '.jpg');
}
