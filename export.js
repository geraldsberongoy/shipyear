import { execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FPS = 30;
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
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const key = ++id, timer = setTimeout(() => { waiting.delete(key); reject(new Error(`Chrome did not answer ${method}`)); }, 30000);
    const settle = fn => v => { clearTimeout(timer); fn(v); };
    waiting.set(key, { resolve: settle(resolve), reject: settle(reject) });
    proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
  const open = async (url, width, height, scale) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cmd = (m, p) => send(m, p, sessionId);
    await cmd('Page.enable');
    await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
    const loaded = new Promise(resolve => events.push({ method: 'Page.loadEventFired', session: sessionId, resolve }));
    await cmd('Page.navigate', { url });
    await loaded;
    const js = async expression => {
      const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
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

// One story image per slide, stored as scripts so the page can save them even when opened from disk.
export async function prepareStories({ chrome, page, out }) {
  const dir = join(out, 'slides'), tmp = mkdtempSync(join(tmpdir(), 'shipyear-'));
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const browser = launch(chrome, join(tmp, 'profile'));
  try {
    const url = `${pathToFileURL(page).href}#export=story`, tabs = await Promise.all([0, 1, 2].map(() => browser.open(url, 540, 960, 2)));
    const names = (await tabs[0].js('shipyear.names')).map((n, i) => `${num(i)}-${n}`), queue = [...names.entries()];
    await Promise.all(tabs.map(async tab => {
      for (let q; (q = queue.shift());) {
        await tab.js(`shipyear.show(${q[0]})`);
        writeFileSync(join(dir, `${q[1]}.js`), `(window.shipyearSlides??={})[${q[0]}]="data:image/png;base64,${(await tab.shot()).toString('base64')}"`);
      }
    }));
    return names;
  } finally {
    browser.close();
    await new Promise(r => setTimeout(r, 300));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// Cards for one project, in every format.
export async function exportProject({ chrome, page, out, index, name, stats, caption }) {
  const dir = join(out, 'share', 'projects', name), tmp = mkdtempSync(join(tmpdir(), 'shipyear-'));
  mkdirSync(dir, { recursive: true });
  const browser = launch(chrome, join(tmp, 'profile'));
  try {
    const tab = await browser.open(`${pathToFileURL(page).href}#export=wide`, 1280, 720, 1);
    for (const kind of ['post', 'story', 'wide']) save(join(dir, `${kind}.png`), await tab.js(`shipyear.card(${index}, '${kind}', ${JSON.stringify(stats ?? null)})`));
    writeFileSync(join(dir, 'caption.txt'), caption + '\n');
    return dir;
  } finally {
    browser.close();
    await new Promise(r => setTimeout(r, 300));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

export async function exportShare({ chrome, page, out, captions, cards, log }) {
  const share = join(out, 'share'), tmp = mkdtempSync(join(tmpdir(), 'shipyear-')), url = pathToFileURL(page).href;
  mkdirSync(join(share, 'projects'), { recursive: true });
  for (const d of ['carousel', 'stories', 'wide']) rmSync(join(share, d), { recursive: true, force: true });
  for (const f of readdirSync(join(share, 'projects'))) if (/^\d\d-.*\.png$/.test(f)) rmSync(join(share, 'projects', f)); // keeps cards made with --project
  const browser = launch(chrome, join(tmp, 'profile'));
  try {
    const stills = async (kind, dir, w, h, scale) => {
      mkdirSync(join(share, dir));
      const tab = await browser.open(`${url}#export=${kind}`, w, h, scale), names = await tab.js('shipyear.names'), pages = [];
      for (const [i, name] of names.entries()) {
        await tab.js(`shipyear.show(${i})`);
        writeFileSync(join(share, dir, `${num(i)}-${name}.png`), await tab.shot());
        if (kind === 'post') pages.push((await tab.shot('jpeg')).toString('base64'));
      }
      await tab.close();
      return pages;
    };
    log('Making the carousel, stories and wide images...');
    const [pages] = await Promise.all([stills('post', 'carousel', 540, 675, 2), stills('story', 'stories', 540, 960, 2), stills('wide', 'wide', 1280, 720, 1.25)]);

    const doc = join(tmp, 'doc.html');
    writeFileSync(doc, `<style>@page{size:1080px 1350px;margin:0}body{margin:0}img{display:block;width:1080px;height:1350px;break-after:page}img:last-child{break-after:auto}</style>${
      pages.map(p => `<img src="data:image/jpeg;base64,${p}">`).join('')}`);
    const pdf = await browser.open(pathToFileURL(doc).href, 1080, 1350, 1);
    writeFileSync(join(share, 'carousel.pdf'), Buffer.from((await pdf.cmd('Page.printToPDF', { preferCSSPageSize: true, printBackground: true })).data, 'base64'));
    await pdf.close();
    const maker = await browser.open(`${url}#export=wide`, 1280, 720, 1);
    for (const [i, c] of cards.entries()) save(join(share, 'projects', `${num(i)}-${c.name}.png`), await maker.js(`shipyear.card(${c.index}, 'post')`));
    await maker.close();
    const link = await browser.open(`${url}#export=link`, 1200, 630, 1);
    await link.js('shipyear.show(0)');
    writeFileSync(join(share, 'link-preview.png'), await link.shot());
    await link.close();
    writeFileSync(join(share, 'captions.txt'), captions);

    const ffmpeg = await run('ffmpeg', ['-version']).then(() => true, () => false);
    if (!ffmpeg) return { share, video: false };
    const frames = join(tmp, 'frames');
    mkdirSync(frames);
    const tabs = await Promise.all(Array.from({ length: 4 }, () => browser.open(`${url}#export=film`, 540, 960, 2)));
    const times = await tabs[0].js('shipyear.times'), settle = await tabs[0].js('shipyear.settle'), queue = [];
    let n = 0, done = 0;
    times.forEach((ms, slide) => { queue.push({ slide, start: n, count: Math.round(ms / 1000 * FPS) }); n += queue.at(-1).count; });
    log(`Filming ${Math.round(n / FPS)} seconds of video...`);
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
          if (process.stdout.isTTY) process.stdout.write(`\r  ${Math.round(++done / n * 100)}% `);
        }
      }
    }));
    if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frames, '%05d.jpg'), '-c:v', 'libx264', '-crf', '18', '-preset', 'medium',
      '-vf', 'scale=in_range=pc:out_range=tv,format=yuv420p', '-movflags', '+faststart', join(share, 'reel.mp4')]);
    return { share, video: true };
  } finally {
    browser.close();
    await new Promise(r => setTimeout(r, 300));
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
