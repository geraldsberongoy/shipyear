import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FPS = 30, LOUD = 'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100';
const num = i => String(i + 1).padStart(2, '0');

// Talks to Chrome over its debugging pipe, so no WebSocket or browser library is needed.
function launch(chrome, profile) {
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-pipe', '--no-first-run', '--hide-scrollbars', '--mute-audio', '--disable-extensions',
    '--allow-file-access-from-files', `--user-data-dir=${profile}`], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map(), events = [];
  let id = 0, chunks = [];
  const failAll = why => { for (const w of waiting.values()) w.reject(new Error(why)); waiting.clear(); };
  proc.on('error', e => failAll(e.message));
  proc.on('exit', () => failAll('Chrome closed early'));
  proc.stdio[3].on('error', () => {});
  proc.stdio[4].on('data', data => {
    for (let end; (end = data.indexOf(0)) >= 0; data = data.subarray(end + 1)) {
      const msg = JSON.parse(Buffer.concat([...chunks, data.subarray(0, end)]).toString());
      chunks = [];
      if (msg.id) {
        const w = waiting.get(msg.id);
        waiting.delete(msg.id);
        msg.error ? w?.reject(new Error(msg.error.message)) : w?.resolve(msg.result);
      } else for (const e of [...events]) if (e.method === msg.method && e.session === msg.sessionId) { events.splice(events.indexOf(e), 1); e.resolve(); }
    }
    if (data.length) chunks.push(data);
  });
  const send = (method, params = {}, sessionId, wait = 30000) => new Promise((resolve, reject) => {
    const key = ++id, timer = setTimeout(() => { waiting.delete(key); reject(new Error(`Chrome did not answer ${method}`)); }, wait);
    const settle = fn => v => { clearTimeout(timer); fn(v); };
    waiting.set(key, { resolve: settle(resolve), reject: settle(reject) });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
  const open = async (url, width, height, scale) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (m, p, wait) => send(m, p, sessionId, wait);
    await cmd('Page.enable');
    await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    const loaded = new Promise(resolve => events.push({ method: 'Page.loadEventFired', session: sessionId, resolve }));
    await cmd('Page.navigate', { url });
    await loaded;
    const js = async (expression, wait) => {
      const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, wait);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page error');
      return r.result.value;
    };
    await js('document.fonts.ready.then(() => 1)');
    return {
      js, cmd, close: () => send('Target.closeTarget', { targetId }),
      shot: async (format = 'png') => Buffer.from((await cmd('Page.captureScreenshot', { format, ...(format === 'jpeg' && { quality: 92 }) })).data, 'base64'),
    };
  };
  return { open, close: () => proc.kill('SIGKILL') };
}

const save = (file, dataUrl) => writeFileSync(file, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = buf => { let c = ~0; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };

// A plain zip without compression, since images and video are already compressed.
export function zip(files) {
  const parts = [], index = [];
  let at = 0;
  for (const { name, data } of files) {
    const n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46), sum = crc32(data);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(0x21, 12);
    h.writeUInt32LE(sum, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); index.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(index), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

const filesIn = (dir, prefix = '') => readdirSync(join(dir, prefix), { withFileTypes: true }).filter(f => !f.name.startsWith('.') && !f.name.endsWith('.zip')).flatMap(f =>
  f.isDirectory() ? filesIn(dir, join(prefix, f.name)) : [{ name: join(prefix, f.name).split(sep).join('/'), data: readFileSync(join(dir, prefix, f.name)) }]);
const packAll = share => {
  for (const d of ['carousel', 'stories', 'wide', 'projects']) writeFileSync(join(share, `${d}.zip`), zip(filesIn(join(share, d))));
  writeFileSync(join(share, 'everything.zip'), zip(filesIn(share)));
};

async function withChrome(chrome, work) {
  const tmp = mkdtempSync(join(tmpdir(), 'shipyear-')), browser = launch(chrome, join(tmp, 'profile'));
  try { return await work(browser, tmp); } finally {
    browser.close();
    await new Promise(r => setTimeout(r, 300));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// Cards for one project, in every format.
export async function exportProject({ chrome, page, out, index, name, stats, caption }) {
  const dir = join(out, 'share', 'projects', name);
  mkdirSync(dir, { recursive: true });
  await withChrome(chrome, async browser => {
    const tab = await browser.open(`${pathToFileURL(page).href}#export=wide`, 1280, 720, 1);
    for (const kind of ['post', 'story', 'wide']) save(join(dir, `${kind}.png`), await tab.js(`shipyear.card(${index}, '${kind}', ${JSON.stringify(stats ?? null)})`));
  });
  writeFileSync(join(dir, 'caption.txt'), caption + '\n');
  return dir;
}

// Everything except the video. Returns the slide names, which the page needs for its story buttons.
export async function exportFiles({ chrome, page, out, captions, cards }) {
  const share = join(out, 'share'), slides = join(out, 'slides'), url = pathToFileURL(page).href;
  mkdirSync(join(share, 'projects'), { recursive: true });
  for (const d of ['carousel', 'stories', 'wide']) rmSync(join(share, d), { recursive: true, force: true });
  rmSync(slides, { recursive: true, force: true });
  // A video stays until the page it was filmed from changes.
  const mark = join(share, '.page'), now = createHash('sha1').update(readFileSync(page)).digest('hex');
  if (!existsSync(mark) || readFileSync(mark, 'utf8') !== now) rmSync(join(share, 'reel.mp4'), { force: true });
  writeFileSync(mark, now);
  mkdirSync(slides);
  for (const f of readdirSync(join(share, 'projects'))) if (/^\d\d-.*\.png$/.test(f)) rmSync(join(share, 'projects', f)); // keeps cards made with --project
  return withChrome(chrome, async (browser, tmp) => {
    const stills = async (kind, dir, w, h, scale) => {
      mkdirSync(join(share, dir));
      const tab = await browser.open(`${url}#export=${kind}`, w, h, scale), names = (await tab.js('shipyear.names')).map((n, i) => `${num(i)}-${n}`), pages = [];
      for (const [i, name] of names.entries()) {
        await tab.js(`shipyear.show(${i})`);
        const png = await tab.shot();
        writeFileSync(join(share, dir, `${name}.png`), png);
        // The page loads these as scripts, which also works when it is opened from disk.
        if (kind === 'story') writeFileSync(join(slides, `${name}.js`), `(window.shipyearSlides??={})[${i}]="data:image/png;base64,${png.toString('base64')}"`);
        if (kind === 'post') pages.push((await tab.shot('jpeg')).toString('base64'));
      }
      await tab.close();
      return { names, pages };
    };
    const makeCards = async () => {
      const tab = await browser.open(`${url}#export=wide`, 1280, 720, 1);
      for (const [i, c] of cards.entries()) save(join(share, 'projects', `${num(i)}-${c.name}.png`), await tab.js(`shipyear.card(${c.index}, 'post')`));
      await tab.close();
      const link = await browser.open(`${url}#export=link`, 1200, 630, 1);
      await link.js('shipyear.show(0)');
      writeFileSync(join(share, 'link-preview.png'), await link.shot());
      await link.close();
    };
    const [{ names, pages }] = await Promise.all([stills('post', 'carousel', 540, 675, 2), stills('story', 'stories', 540, 960, 2), stills('wide', 'wide', 1280, 720, 1.25), makeCards()]);
    const doc = join(tmp, 'doc.html');
    writeFileSync(doc, `<style>@page{size:1080px 1350px;margin:0}body{margin:0}img{display:block;width:1080px;height:1350px;break-after:page}img:last-child{break-after:auto}</style>${
      pages.map(p => `<img src="data:image/jpeg;base64,${p}">`).join('')}`);
    const pdf = await browser.open(pathToFileURL(doc).href, 1080, 1350, 1);
    writeFileSync(join(share, 'carousel.pdf'), Buffer.from((await pdf.cmd('Page.printToPDF', { preferCSSPageSize: true, printBackground: true })).data, 'base64'));
    writeFileSync(join(share, 'captions.txt'), captions);
    packAll(share);
    return names;
  });
}

export const hasFfmpeg = () => run('ffmpeg', ['-version']).then(() => true, () => false);

export async function exportVideo({ chrome, page, out, progress = () => {} }) {
  const share = join(out, 'share');
  await withChrome(chrome, async (browser, tmp) => {
    const frames = join(tmp, 'frames'), part = join(tmp, 'reel.mp4');
    mkdirSync(frames);
    const tabs = await Promise.all(Array.from({ length: 4 }, () => browser.open(`${pathToFileURL(page).href}#export=film`, 540, 960, 2)));
    writeFileSync(join(tmp, 'sound.wav'), Buffer.from(await tabs[0].js('shipyear.sound()', 120000), 'base64'));
    const times = await tabs[0].js('shipyear.times'), settle = await tabs[0].js('shipyear.settle'), queue = [];
    let n = 0, done = 0;
    times.forEach((ms, slide) => { queue.push({ slide, start: n, count: Math.round(ms / 1000 * FPS) }); n += queue.at(-1).count; });
    await Promise.all(tabs.map(async tab => {
      for (let q; (q = queue.shift());) {
        await tab.js(`shipyear.show(${q.slide})`);
        let frame;
        for (let f = 0; f < q.count; f++) {
          if (!frame || f / FPS * 1000 <= settle[q.slide]) { // nothing moves after this, so the last frame repeats
            await tab.js(`shipyear.seek(${f / FPS * 1000})`);
            frame = await tab.shot('jpeg');
          }
          writeFileSync(join(frames, `${String(q.start + f).padStart(5, '0')}.jpg`), frame);
          progress(++done / n * 0.8);
        }
      }
    }));
    const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-progress', 'pipe:1', '-framerate', String(FPS), '-i', join(frames, '%05d.jpg'), '-i', join(tmp, 'sound.wav'), '-af', LOUD, '-shortest', '-c:a', 'aac', '-b:a', '192k', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium',
      '-vf', 'scale=in_range=pc:out_range=tv,format=yuv420p', '-movflags', '+faststart', part], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    ff.stderr.on('data', d => { err += d; });
    ff.stdout.on('data', d => { const m = [...String(d).matchAll(/frame=(\d+)/g)].at(-1); if (m) progress(0.8 + Math.min(1, m[1] / n) * 0.2); });
    await new Promise((resolve, reject) => { ff.on('error', reject); ff.on('close', c => c ? reject(new Error(`ffmpeg failed: ${err.trim().slice(-300)}`)) : resolve()); });
    copyFileSync(part, join(share, 'reel.mp4'));
  });
  packAll(share);
}
