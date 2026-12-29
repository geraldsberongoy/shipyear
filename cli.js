#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { exportProject, exportShare, prepareStories } from './export.js';
import { captions, cleanUrl, mergeProjects, pageData, readmeUrls, render } from './lib.js';

const HELP = `shipyear: everything you shipped on GitHub this year, on one page

  npx shipyear                  scan GitHub, take screenshots, build the page
  npx shipyear --build          rebuild from your edited projects.json, without scanning
  npx shipyear --demo           build a sample page, no GitHub login needed
  npx shipyear --build --export make images, a PDF, a video and captions to post

  --year <yyyy>        year to cover (default: this year, or last year in January)
  --include-private    include private repos (off by default)
  --export             also make share files in the share folder (video needs ffmpeg)
  --project <name>     make cards for one project (post, story and wide)
  --stats <list>       stats for that card: commits,prs,days,share,months,language
  --refresh            retake every screenshot
  --out <folder>       output folder (default: shipyear-<year>)
  --no-open            do not open the page when done
  -h, --help           show this help`;

const run = promisify(execFile);
const here = f => new URL(f, import.meta.url);
const readJson = f => JSON.parse(readFileSync(f, 'utf8'));
const saveJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
const fail = m => { console.error('shipyear: ' + m); process.exit(1); };

async function gh(...args) {
  const { stdout } = await run('gh', ['api', ...args], { maxBuffer: 1 << 28 });
  return stdout;
}
const graphql = async (query, vars = {}) =>
  JSON.parse(await gh('graphql', '-f', 'query=' + query, ...Object.entries(vars).flatMap(([k, v]) => ['-f', `${k}=${v}`]))).data;

async function pool(items, size, fn) {
  const queue = [...items.entries()], out = [];
  let done = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    for (let next; (next = queue.shift());) {
      out[next[0]] = await fn(next[1]);
      if (process.stdout.isTTY) process.stdout.write(`\r  ${++done}/${items.length} `);
    }
  }));
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');
  return out;
}

async function isLive(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000), headers: { 'user-agent': 'Mozilla/5.0 shipyear' } });
    await r.body?.cancel();
    return r.ok && !/^(vercel\.com|accounts\.google\.com|.*\.auth0\.com)$/.test(new URL(r.url).hostname);
  } catch { return false; }
}

async function scan(year, includePrivate) {
  const from = `${year}-01-01T00:00:00Z`, to = `${year}-12-31T23:59:59Z`, today = new Date().toLocaleDateString('en-CA');
  const REPO = 'nameWithOwner isPrivate isFork homepageUrl description primaryLanguage{name}';
  const { viewer } = await graphql(`query($from:DateTime!,$to:DateTime!){viewer{login name contributionsCollection(from:$from,to:$to){
    contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}
    commitContributionsByRepository(maxRepositories:100){repository{${REPO}}}
    pullRequestContributionsByRepository(maxRepositories:100){repository{${REPO}}}}}}`, { from, to });
  const c = viewer.contributionsCollection, found = new Map();
  const add = r => { if (!r.fork && (includePrivate || !r.private)) found.set(r.name, r); };
  for (const { repository: r } of [...c.commitContributionsByRepository, ...c.pullRequestContributionsByRepository])
    add({ name: r.nameWithOwner, private: r.isPrivate, fork: r.isFork, homepage: r.homepageUrl, description: r.description, language: r.primaryLanguage?.name });
  // The contributions API can leave out private and org repos, so list everything you can reach too.
  const lines = await gh('--paginate', 'user/repos?per_page=100&affiliation=owner,collaborator,organization_member', '--jq',
    `.[]|select(.pushed_at>="${year}")|{name:.full_name,private,fork,homepage,description,language}`);
  for (const l of lines.split('\n').filter(Boolean)) add(JSON.parse(l));

  const repos = [...found.values()], failed = [];
  console.log(`Counting your commits in ${repos.length} repos...`);
  await pool(repos, 6, async r => {
    try {
      const out = await gh('--paginate', `repos/${r.name}/commits?author=${viewer.login}&since=${from}&until=${to}&per_page=100`, '--jq', '.[].commit.author.date');
      r.commits = out.split('\n').filter(Boolean);
    } catch (e) {
      r.commits = [];
      if (!/HTTP 409/.test(e.stderr)) failed.push(r.name); // 409 is an empty repo
    }
  });
  for (let i = 0; i < repos.length; i += 25) {
    const batch = repos.slice(i, i + 25);
    const res = await graphql('{' + batch.map((r, j) => `r${j}:search(type:ISSUE,first:1,query:${JSON.stringify(
      `repo:${r.name} author:${viewer.login} type:pr created:${year}-01-01..${year}-12-31 sort:created-asc`)}){issueCount nodes{...on PullRequest{createdAt}}}`).join(' ') + '}');
    batch.forEach((r, j) => { r.prs = res['r' + j].issueCount; r.firstPr = res['r' + j].nodes[0]?.createdAt; });
  }
  if (failed.length) console.warn(`  Could not read commits in: ${failed.join(', ')}`);

  const mine = repos.filter(r => r.commits.length || r.prs).sort((a, b) => b.commits.length - a.commits.length);
  console.log(`Looking for live sites across ${mine.length} projects...`);
  await pool(mine, 16, async r => {
    const home = cleanUrl(r.homepage);
    if (home && await isLive(home)) r.url = home;
    else {
      const text = await gh(`repos/${r.name}/readme`, '-H', 'Accept: application/vnd.github.raw').catch(() => '');
      for (const u of readmeUrls(text, r.name).slice(0, 3)) if (await isLive(u)) { r.url = u; break; }
    }
    delete r.homepage;
  });
  const cal = c.contributionCalendar;
  return {
    login: viewer.login, name: viewer.name, year, collected: today, total: cal.totalContributions,
    days: cal.weeks.flatMap(w => w.contributionDays).map(d => [d.date, d.contributionCount]).filter(d => d[0] <= today), repos: mine,
  };
}

function findChrome() {
  const { env } = process;
  return [env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
    ...[env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).flatMap(d => [join(d, 'Google/Chrome/Application/chrome.exe'), join(d, 'Microsoft/Edge/Application/msedge.exe')]),
  ].find(p => p && existsSync(p));
}

async function shoot(chrome, url, file) {
  const profile = mkdtempSync(join(tmpdir(), 'shipyear-')), tmp = join(profile, 'shot.png');
  try {
    await run(chrome, ['--headless=new', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`,
      '--window-size=1280,800', '--force-device-scale-factor=0.625', '--virtual-time-budget=9000', `--screenshot=${tmp}`, url], { timeout: 45000, killSignal: 'SIGKILL' });
  } catch { /* a missing file below covers every failure */ }
  const ok = existsSync(tmp);
  if (ok) writeFileSync(file, readFileSync(tmp));
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return ok;
}

async function main() {
  let opt;
  try {
    opt = parseArgs({ options: {
      year: { type: 'string' }, out: { type: 'string' }, build: { type: 'boolean' }, demo: { type: 'boolean' }, refresh: { type: 'boolean' }, export: { type: 'boolean' }, project: { type: 'string' }, stats: { type: 'string' },
      'include-private': { type: 'boolean' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }).values;
  } catch (e) { fail(e.message + '\n\n' + HELP); }
  if (opt.help) return console.log(HELP);

  const now = new Date(), year = Number(opt.year ?? now.getFullYear() - (now.getMonth() === 0 ? 1 : 0));
  if (!Number.isInteger(year) || year < 2008 || year > now.getFullYear()) fail(`--year must be between 2008 and ${now.getFullYear()}`);
  const out = resolve(opt.out ?? (opt.demo ? 'shipyear-demo' : `shipyear-${year}`));
  const page = join(out, 'index.html'), list = join(out, 'projects.json'), cache = join(out, '.data.json');
  mkdirSync(join(out, 'img'), { recursive: true });
  const template = readFileSync(here('template.html'), 'utf8');
  const finish = async data => {
    writeFileSync(page, render(template, data));
    const slug = p => p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
    const chrome = findChrome();
    if (chrome) {
      console.log('Preparing a story image of each slide...');
      try {
        data.slides = await prepareStories({ chrome, page, out });
        writeFileSync(page, render(template, data));
      } catch (e) { console.warn(`  Skipped: ${e.message}`); }
    }
    console.log(`\nDone: ${data.projects.length} projects, ${data.projects.filter(p => p.url).length} live.\n  ${page}`);
    if ((opt.export || opt.project) && !chrome) fail('--export and --project need Chrome, Edge or Brave. Set CHROME_PATH to point to one.');
    if (opt.project) {
      const q = opt.project.toLowerCase(), names = p => [p.title, ...p.repos, ...p.repos.map(r => r.split('/')[1])].map(v => v.toLowerCase());
      const exact = data.projects.filter(p => names(p).includes(q)), hits = exact.length ? exact : data.projects.filter(p => names(p).some(v => v.includes(q)));
      if (hits.length !== 1) fail(hits.length ? `"${opt.project}" matches several projects: ${hits.map(p => p.title).join(', ')}` : `no project matches "${opt.project}"`);
      const p = hits[0], stats = opt.stats?.split(',').map(v => v.trim()), bad = stats?.filter(v => !p.stats.some(x => x.id === v));
      if (bad?.length) fail(`${p.title} has no stat called ${bad.join(', ')}. Choose from: ${p.stats.map(x => x.id).join(', ')}`);
      const dir = await exportProject({ chrome, page, out, index: data.projects.indexOf(p), name: slug(p), stats, caption: p.caption });
      console.log(`\nReady to post: ${dir}\n  post.png, story.png, wide.png, caption.txt`);
      if (p.private) console.log('  This project is from a private repo. Check the card before you share it.');
    }
    if (opt.export) {
      const c = captions(data);
      const { share, video } = await exportShare({ chrome, page, out, cards: [...data.projects].sort((a, b) => b.commits - a.commits).filter(p => p.commits).slice(0, 10).map(p => ({ index: data.projects.indexOf(p), name: slug(p) })), log: m => console.log(m), captions: `X\n\n${c.x}\n\n\nLINKEDIN\n\n${c.linkedin}\n\n\nINSTAGRAM\n\n${c.instagram}\n` });
      console.log(`\nReady to post: ${share}
  carousel.pdf   LinkedIn (upload as a document)
  carousel/      Instagram carousel
  reel.mp4       Reels, TikTok, Shorts${video ? '' : ' (skipped: install ffmpeg to get it)'}
  projects/      a card for each of your top projects
  stories/       Instagram and Facebook stories
  wide/          X and slide decks
  captions.txt   text for each one`);
    }
    if (!opt['no-open']) {
      const [cmd, ...args] = { darwin: ['open'], win32: ['explorer'] }[process.platform] ?? ['xdg-open'];
      await run(cmd, [...args, page]).catch(() => {});
    }
  };

  if (opt.demo) {
    const { projects, data } = readJson(here('demo.json'));
    return finish(pageData(projects, data));
  }

  let data;
  if (opt.build) {
    if (!existsSync(cache) || !existsSync(list)) fail(`nothing to build in ${out}. Run shipyear without --build first.`);
    data = readJson(cache);
  } else {
    await run('gh', ['auth', 'status', '--active']).catch(e => fail(e.code === 'ENOENT'
      ? 'the GitHub CLI is missing. Install it from https://cli.github.com, then run: gh auth login' : 'you are not logged in to GitHub. Run: gh auth login'));
    console.log(`Reading your ${year} on GitHub...`);
    data = await scan(year, opt['include-private']);
    saveJson(cache, data);
  }
  let projects = existsSync(list) ? readJson(list) : [];
  if (!opt.build) saveJson(list, projects = mergeProjects(projects, data.repos, data.login));

  const result = pageData(projects, data, opt.build || opt['include-private']);
  const needed = [];
  for (const p of result.projects) {
    if (p.image || !p.url) continue;
    p.image = `img/${new URL(p.url).hostname}-${createHash('sha1').update(p.url).digest('hex').slice(0, 6)}.png`;
    if (opt.refresh || !existsSync(join(out, p.image))) needed.push(p);
  }
  const chrome = findChrome();
  if (needed.length && !chrome) console.warn('No Chrome, Edge or Brave found, so there are no screenshots. Set CHROME_PATH to point to one.');
  else if (needed.length) {
    console.log(`Taking ${needed.length} screenshots...`);
    await pool(needed, 5, p => shoot(chrome, p.url, join(out, p.image)));
  }
  for (const p of result.projects) if (p.image && !/^https?:/.test(p.image) && !existsSync(join(out, p.image))) {
    console.warn(`  No image for ${p.title} (${p.image})`);
    p.image = '';
  }
  // A page opened from disk cannot export a canvas that used a file image, so each image gets a script copy to load on demand.
  for (const p of result.projects) if (p.image && !/^https?:/.test(p.image)) {
    const type = /\.jpe?g$/i.test(p.image) ? 'jpeg' : /\.webp$/i.test(p.image) ? 'webp' : 'png';
    writeFileSync(join(out, p.image + '.js'), `(window.shipyearImages??={})[${JSON.stringify(p.image)}]="data:image/${type};base64,${readFileSync(join(out, p.image)).toString('base64')}"`);
  }
  await finish(result);
  if (!opt.build) console.log(`\nCheck the links and titles in ${list}\nthen run: npx shipyear --build${opt.out ? ` --out ${opt.out}` : ''}${opt.year ? ` --year ${year}` : ''}`);
  if (result.projects.some(p => p.private)) console.log('\nThis page names private repos. Check it before you share it.');
}

main().catch(e => fail(e.stderr?.trim() || e.message));
