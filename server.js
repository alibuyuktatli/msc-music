const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { buildCover, loadThumb, ytCandidates } = require('./cover');

const PORT = Number(process.env.MSC_MUSIC_PORT || 4577);
const DATA_DIR = process.env.MSC_MUSIC_DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const AUDIO_EXT = /\.(mp3|ogg|wav|flac)$/i;
const loadConfig = () => {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch { return { gamePath: '' }; }
};
const saveConfig = (c) => fs.writeFileSync(CONFIG_PATH, JSON.stringify(c, null, 2));

function findBinary(name) {
  const bundled = process.resourcesPath && path.join(process.resourcesPath, 'bin', name + '.exe');
  if (bundled && fs.existsSync(bundled)) return bundled;
  const local = path.join(__dirname, 'vendor', 'win32-x64', name + '.exe');
  if (fs.existsSync(local)) return local;
  const pkgs = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  const walk = (dir, depth) => {
    if (depth < 0) return null;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
      if (e.isFile() && e.name.toLowerCase() === name + '.exe') return path.join(dir, e.name);
    }
    for (const e of entries) {
      if (e.isDirectory()) { const r = walk(path.join(dir, e.name), depth - 1); if (r) return r; }
    }
    return null;
  };
  return walk(pkgs, 4) || name;
}
const YTDLP = findBinary('yt-dlp');
const FFMPEG = findBinary('ffmpeg');
const FFMPEG_DIR = path.dirname(FFMPEG);

const sanitize = (s) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i').replace(/İ/g, 'I')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 100) || 'track';

const cdDir = (cd) => path.join(loadConfig().gamePath, cd);
const listTracks = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => AUDIO_EXT.test(f)).sort() : []);
const trackName = (f) => f.replace(AUDIO_EXT, '').replace(/^\d+\s*-\s*/, '');
const metaPath = (cd) => path.join(DATA_DIR, cd + '.json');
const readMeta = (cd) => { try { return JSON.parse(fs.readFileSync(metaPath(cd), 'utf8')); } catch { return {}; } };

let clients = [];
let busy = false;
const send = (event, data) => {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  clients.forEach((r) => r.write(msg));
};
const log = (text) => send('log', { text });

function run(cmd, args, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '', err = '';
    const feed = (chunk, isErr) => {
      const s = chunk.toString('utf8');
      if (isErr) err += s; else out += s;
      if (onLine) s.split(/\r?\n/).filter(Boolean).forEach(onLine);
    };
    p.stdout.on('data', (d) => feed(d, false));
    p.stderr.on('data', (d) => feed(d, true));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || 'exit ' + code))));
  });
}

async function resolveUrl(url) {
  const out = await run(YTDLP, ['--flat-playlist', '--ignore-errors', '-J', '--no-warnings', url]);
  const info = JSON.parse(out);
  const pick = (th) => (th && th.length ? th[th.length - 1].url : null);
  if (info._type === 'playlist') {
    const entries = (info.entries || []).filter(Boolean).map((e) => ({
      id: e.id, title: e.title || e.id, url: e.url || `https://www.youtube.com/watch?v=${e.id}`,
    }));
    return { album: info.title, thumb: pick(info.thumbnails), entries };
  }
  return { album: null, thumb: info.thumbnail, entries: [{ id: info.id, title: info.title, url: info.webpage_url || url }] };
}

async function startJob({ urls, cd, title, clear, makeCover }) {
  const dir = cdDir(cd);
  if (!fs.existsSync(dir)) throw new Error('Folder not found: ' + dir);
  if (clear) {
    listTracks(dir).forEach((f) => fs.unlinkSync(path.join(dir, f)));
    log('CD folder cleared.');
  }

  let entries = [], albumGuess = null, thumbUrl = null, firstId = null;
  for (const url of urls) {
    log('Çözümleniyor: ' + url);
    try {
      const r = await resolveUrl(url);
      entries.push(...r.entries);
      if (!albumGuess && r.album) albumGuess = r.album;
      if (!thumbUrl && r.thumb) thumbUrl = r.thumb;
      if (!firstId && r.entries[0]) firstId = r.entries[0].id;
      log(`  Found ${r.entries.length} tracks.`);
    } catch (e) { log('  ERROR: ' + e.message); }
  }
  if (!entries.length) throw new Error('No tracks to download.');

  let n = listTracks(dir).length;
  send('progress', { done: 0, total: entries.length, pct: 0 });
  let done = 0;
  for (const e of entries) {
    n++;
    const base = `${String(n).padStart(2, '0')} - ${sanitize(e.title)}`;
    log(`[${done + 1}/${entries.length}] ${e.title}`);
    try {
      await run(YTDLP, [
        '-x', '--audio-format', 'ogg', '--audio-quality', '0', '--no-playlist', '--no-warnings',
        '--newline', '--ffmpeg-location', FFMPEG_DIR,
        '-o', path.join(dir, base + '.%(ext)s'), e.url,
      ], (line) => {
        const m = line.match(/\[download\]\s+([\d.]+)%/);
        if (m) send('progress', { done, total: entries.length, pct: parseFloat(m[1]) });
      });
    } catch (err) { log('  ERROR: ' + err.message); n--; }
    done++;
    send('progress', { done, total: entries.length, pct: 0 });
  }

  const albumTitle = title || albumGuess || '';
  if (makeCover) {
    const meta = { title: albumTitle, thumbUrl, firstId };
    fs.writeFileSync(metaPath(cd), JSON.stringify(meta));
    await makeCoverFor(cd, meta);
  }
  log('Done ✔');
}

async function convertFolderToOgg(cd) {
  const dir = cdDir(cd);
  if (!fs.existsSync(dir)) throw new Error('Folder not found: ' + dir);
  const files = listTracks(dir).filter((file) => !file.toLowerCase().endsWith('.ogg'));
  if (!files.length) {
    log('No non-OGG audio files to convert.');
    return;
  }

  log(`Converting ${files.length} tracks to OGG...`);
  let converted = 0;
  for (const file of files) {
    const inputPath = path.join(dir, file);
    const outputPath = path.join(dir, file.replace(AUDIO_EXT, '.ogg'));
    if (fs.existsSync(outputPath)) {
      log(`Skipped ${file}: ${path.basename(outputPath)} already exists.`);
      continue;
    }

    const tempPath = path.join(dir, `.${file}.${process.pid}.${Date.now()}.tmp.ogg`);
    try {
      await run(FFMPEG, [
        '-nostdin', '-hide_banner', '-loglevel', 'error', '-n', '-i', inputPath,
        '-map', '0:a:0', '-map_metadata', '0', '-c:a', 'libvorbis', '-q:a', '5', tempPath,
      ]);
      fs.copyFileSync(tempPath, outputPath, fs.constants.COPYFILE_EXCL);
      converted++;
      log(`Converted: ${file} → ${path.basename(outputPath)}`);
    } catch (error) {
      log(`ERROR converting ${file}: ${error.message}`);
    } finally {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    }
  }
  log(`OGG conversion finished: ${converted}/${files.length} converted.`);
}

async function makeCoverFor(cd, meta) {
  const dir = cdDir(cd);
  const thumbBuf = await loadThumb([meta.thumbUrl, ...(meta.firstId ? ytCandidates(meta.firstId) : [])]);
  if (!thumbBuf) log('Could not load thumbnail; a blank cover will be used.');
  await buildCover({
    title: meta.title,
    tracks: listTracks(dir).map(trackName),
    thumbBuf,
    outPath: path.join(dir, 'coverart.png'),
  });
  log('Album cover created: ' + path.join(dir, 'coverart.png'));
}

const readBody = (req) => new Promise((res) => {
  let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch { res({}); } });
});
const json = (res, obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('\n');
      clients.push(res);
      req.on('close', () => (clients = clients.filter((c) => c !== res)));
      return;
    }
    if (url.pathname === '/api/state') {
      const cfg = loadConfig();
      const cds = ['CD1', 'CD2', 'CD3'].map((cd) => ({ cd, exists: fs.existsSync(cdDir(cd)), tracks: listTracks(cdDir(cd)), title: readMeta(cd).title || '' }));
      return json(res, { gamePath: cfg.gamePath, cds, busy });
    }
    if (url.pathname === '/api/config' && req.method === 'POST') {
      const b = await readBody(req);
      if (!b.gamePath || !fs.existsSync(b.gamePath)) return json(res, { error: 'Folder not found' }, 400);
      saveConfig({ gamePath: b.gamePath });
      return json(res, { ok: true });
    }
    if (url.pathname === '/api/start' && req.method === 'POST') {
      if (busy) return json(res, { error: 'Another operation is in progress' }, 409);
      const b = await readBody(req);
      const urls = (b.urls || []).map((u) => u.trim()).filter(Boolean);
      if (!urls.length || !['CD1', 'CD2', 'CD3'].includes(b.cd)) return json(res, { error: 'Invalid request' }, 400);
      busy = true;
      json(res, { ok: true });
      startJob({ urls, cd: b.cd, title: (b.title || '').trim(), clear: !!b.clear, makeCover: b.makeCover !== false })
        .catch((e) => log('ERROR: ' + e.message))
        .finally(() => { busy = false; send('done', {}); });
      return;
    }
    if (url.pathname === '/api/convert' && req.method === 'POST') {
      if (busy) return json(res, { error: 'Another operation is in progress' }, 409);
      const b = await readBody(req);
      if (!['CD1', 'CD2', 'CD3'].includes(b.cd)) return json(res, { error: 'Invalid request' }, 400);
      if (!fs.existsSync(cdDir(b.cd))) return json(res, { error: 'Folder not found' }, 404);
      busy = true;
      json(res, { ok: true });
      convertFolderToOgg(b.cd)
        .catch((e) => log('ERROR: ' + e.message))
        .finally(() => { busy = false; send('done', {}); });
      return;
    }
    if (url.pathname === '/api/cover' && req.method === 'POST') {
      const b = await readBody(req);
      const meta = { ...readMeta(b.cd), title: (b.title || '').trim() || readMeta(b.cd).title || '' };
      fs.writeFileSync(metaPath(b.cd), JSON.stringify(meta));
      await makeCoverFor(b.cd, meta);
      return json(res, { ok: true });
    }
    if (url.pathname === '/api/cover.png') {
      const f = path.join(cdDir(url.searchParams.get('cd')), 'coverart.png');
      if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return fs.createReadStream(f).pipe(res);
    }
    const file = path.join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
    if (file.startsWith(path.join(__dirname, 'public')) && fs.existsSync(file)) {
      res.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain' });
      return fs.createReadStream(file).pipe(res);
    }
    res.writeHead(404); res.end();
  } catch (e) { json(res, { error: e.message }, 500); }
});

if (require.main === module) {
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`MWC/MSC CD Music Downloader: http://localhost:${PORT}`);
    console.log('yt-dlp:', YTDLP, '\nffmpeg:', FFMPEG);
    if (process.argv.includes('--open')) execFile('cmd', ['/c', 'start', '', `http://localhost:${PORT}`]);
  });
}

module.exports = server;
