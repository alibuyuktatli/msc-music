const sharp = require('sharp');
const path = require('path');

const BLANK = process.env.MSC_MUSIC_BLANK_PATH || path.join(__dirname, 'assets', 'blank.png');
const FRONT = { left: 26, top: 0, width: 239, height: 255 };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

async function fetchImage(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return Buffer.from(await res.arrayBuffer());
}

async function loadThumb(candidates) {
  for (const url of candidates.filter(Boolean)) {
    try {
      const buf = await fetchImage(url);
      await sharp(buf).metadata();
      return buf;
    } catch { /* Try the next candidate. */ }
  }
  return null;
}

function ytCandidates(id) {
  return ['maxresdefault', 'sddefault', 'hqdefault'].map((n) => `https://i.ytimg.com/vi/${id}/${n}.jpg`);
}

async function buildCover({ title, tracks, thumbBuf, outPath }) {
  const layers = [];

  if (thumbBuf) {
    const front = await sharp(thumbBuf)
      .resize(FRONT.width, FRONT.height, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer();
    layers.push({ input: front, left: FRONT.left, top: FRONT.top });
  }

  const shown = tracks.slice(0, 11);
  const trackText = shown
    .map((t, i) => `<text x="276" y="${46 + i * 19.7}" font-size="11">${esc(clip(`${i + 1}. ${t}`, 40))}</text>`)
    .join('');
  const more = tracks.length > shown.length
    ? `<text x="276" y="${46 + shown.length * 19.7}" font-size="10" fill="#555">+${tracks.length - shown.length} …</text>`
    : '';
  const t = String(title || '');
  let titleFontSize = 10;
  if (t) {
    const measureWidth = Math.max(512, [...t].length * 12 + 16);
    const measureSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${measureWidth}" height="32">
      <rect width="100%" height="100%" fill="#fff"/>
      <text x="0" y="20" font-family="Arial, Helvetica, sans-serif" font-size="10" fill="#000">${esc(t)}</text>
    </svg>`;
    const { data, info } = await sharp(Buffer.from(measureSvg)).raw().toBuffer({ resolveWithObject: true });
    let right = -1;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * info.channels;
        if (data[i] < 128) right = Math.max(right, x);
      }
    }
    if (right >= 0) titleFontSize = Math.min(10, 1800 / (right + 1));
  }
  const discTitle = t
    ? `<text x="390" y="437" font-family="Arial, Helvetica, sans-serif" font-size="${titleFontSize}" font-weight="bold" fill="#111" text-anchor="middle">${esc(t)}</text>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">
    <rect x="7" y="28" width="18" height="227" fill="#000"/>
    <rect x="7" y="262" width="262" height="223" fill="#000"/>
    <g font-family="Arial, Helvetica, sans-serif" fill="#111">
      ${trackText}${more}
    </g>
    ${discTitle}
  </svg>`;
  layers.push({ input: Buffer.from(svg), left: 0, top: 0 });

  await sharp(BLANK).composite(layers).png().toFile(outPath);
}

module.exports = { buildCover, loadThumb, ytCandidates };
