const FREE = [
  ['vercel.app', 'Vercel'], ['workers.dev', 'Cloudflare Workers'], ['pages.dev', 'Cloudflare Pages'],
  ['github.io', 'GitHub Pages'], ['netlify.app', 'Netlify'], ['web.app', 'Firebase'], ['firebaseapp.com', 'Firebase'],
  ['onrender.com', 'Render'], ['railway.app', 'Railway'], ['fly.dev', 'Fly.io'], ['herokuapp.com', 'Heroku'],
  ['surge.sh', 'Surge'], ['streamlit.app', 'Streamlit'], ['hf.space', 'Hugging Face'],
];
const freeHost = h => FREE.find(([s]) => h.endsWith('.' + s));
const slug = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// Returns a clean public http(s) URL, or null. Homepages are written by anyone with repo access.
export function cleanUrl(raw) {
  if (!raw?.trim()) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw.trim()) ? raw.trim() : 'https://' + raw.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.port) return null;
  const h = u.hostname;
  if (!h.includes('.') || /^[\d.]+$/.test(h) || h.startsWith('[') || /\.(local|internal|localhost)$/.test(h)) return null;
  if (/^(www\.)?(github|npmjs|youtube|linkedin)\.com$/.test(h)) return null;
  u.hash = '';
  return u.href;
}

export const hostKind = url => url ? freeHost(new URL(url).hostname)?.[1] ?? 'Custom domain' : '';

// A README can link to anyone's site, so only trust links that carry the repo's name.
export function readmeUrls(text, repo) {
  const name = slug(repo.split('/')[1]);
  const found = (text.match(/https?:\/\/[^\s)"'<>\]`*]+/g) ?? []).map(cleanUrl).filter(Boolean);
  return [...new Set(found)].filter(u => {
    const { hostname, pathname } = new URL(u);
    if (freeHost(hostname)) return slug(hostname.endsWith('github.io') ? pathname : hostname.split('.')[0]).includes(name);
    return name.length > 3 && pathname === '/' && hostname.split('.').slice(0, -1).some(label => slug(label) === name);
  });
}

export function streak(days) {
  let best = { length: 0, end: null }, run = 0;
  for (const [date, n] of days) {
    run = n ? run + 1 : 0;
    if (run > best.length) best = { length: run, end: date };
  }
  if (best.end) {
    const d = new Date(best.end + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - best.length + 1);
    best.start = d.toISOString().slice(0, 10);
  }
  return best;
}

const title = repo => repo.split('/')[1].replace(/[-_]+/g, ' ').replace(/^./, c => c.toUpperCase());

// Adds newly found repos to the editable list. Never changes an entry that is already there.
export function mergeProjects(existing, repos, login) {
  const known = new Set(existing.flatMap(p => p.repos));
  const out = [...existing];
  for (const r of repos) {
    if (known.has(r.name)) continue;
    const twin = r.url && out.find(p => p.url === r.url && !existing.includes(p));
    if (twin) { twin.repos.push(r.name); continue; }
    const [owner, name] = r.name.split('/');
    out.push({
      title: title(r.name), description: r.description ?? '', url: r.url ?? '', image: '',
      hide: name === '.github' || name.toLowerCase() === login.toLowerCase() && owner === name, repos: [r.name],
    });
  }
  return out;
}

// Applies the edits made in the page to projects.json. Throws on anything it cannot use, and changes nothing then.
export function applyEdits(projects, edits) {
  if (!Array.isArray(edits)) throw new Error('Edits must be a list');
  const out = structuredClone(projects), gone = new Set(), extra = [], text = (v, max) => { if (typeof v !== 'string' || v.length > max) throw new Error('That text is too long'); return v.trim(); };
  const at = i => { if (!Number.isInteger(i) || !out[i]) throw new Error('That project no longer exists. Reload the page.'); return out[i]; };
  for (const e of edits) {
    const p = at(e.i);
    if (e.title !== undefined && !(p.title = text(e.title, 80))) throw new Error('A project needs a name');
    if (e.description !== undefined) p.description = text(e.description, 300);
    if (e.hide !== undefined) p.hide = Boolean(e.hide);
    if (e.url !== undefined) {
      const raw = text(e.url, 500), url = raw && cleanUrl(raw);
      if (raw && !url) throw new Error(`"${raw}" is not a public web address`);
      p.url = url;
    }
    if (e.split) extra.push(...p.repos.splice(1).map(r => ({ title: title(r), description: '', url: '', image: '', hide: false, repos: [r] })));
  }
  for (const e of edits) if (e.into !== undefined) {
    if (e.into === e.i || edits.some(o => o.i === e.into && o.into !== undefined)) throw new Error('Combine projects into one that stays');
    at(e.into).repos.push(...at(e.i).repos);
    gone.add(e.i);
  }
  return [...out.filter((_, i) => !gone.has(i)), ...extra];
}

const count = list => {
  const m = new Map();
  for (const k of list) if (k) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};

// Each score is 1 when a trait is clearly strong. The highest one names the builder.
export function builderType({ projects, commits, hours, streak, languages }) {
  const live = projects.filter(p => p.url).length, top = Math.max(0, ...projects.map(p => p.commits));
  const late = hours.slice(0, 4).reduce((a, b) => a + b, 0), early = hours.slice(5, 9).reduce((a, b) => a + b, 0);
  const pct = n => Math.round(n / (commits || 1) * 100);
  return [
    ['The Launcher', 'rocket', projects.length > 2 ? live / projects.length / 0.5 : 0, `${live} of your ${projects.length} projects are live on the internet.`],
    ['The Marathoner', 'flame', streak.length / 60, `You kept going for ${streak.length} days straight.`],
    ['The Night Owl', 'moon', pct(late) / 25, `${pct(late)}% of your commits landed between midnight and 4 am.`],
    ['The Early Bird', 'sun', pct(early) / 25, `${pct(early)}% of your commits landed between 5 and 9 am.`],
    ['The Deep Diver', 'gem', projects.length > 2 ? pct(top) / 60 : 0, `${pct(top)}% of your commits went into one project.`],
    ['The Explorer', 'map', languages.length / 8, `You worked in ${languages.length} languages.`],
    ['The Builder', 'block', 0.3, 'You showed up and made things.'],
  ].map(([name, icon, score, why]) => ({ name, icon, score, why })).reduce((a, b) => b.score > a.score ? b : a);
}

export function pageData(projects, data, includePrivate = true) {
  const byName = Object.fromEntries(data.repos.map(r => [r.name, r]));
  const hours = Array(24).fill(0), used = [];
  const list = projects.filter(p => !p.hide).flatMap(p => {
    const repos = p.repos.map(n => byName[n]).filter(r => r && (includePrivate || !r.private));
    if (!repos.length) return [];
    used.push(...repos);
    const dates = repos.flatMap(r => r.commits).sort();
    for (const d of dates) hours[new Date(d).getHours()]++;
    const monthly = Array(12).fill(0);
    for (const d of dates) monthly[new Date(d).getMonth()]++;
    const first = new Date([...dates, ...repos.map(r => r.firstPr).filter(Boolean)].sort()[0]);
    const url = cleanUrl(p.url);
    return [{
      title: p.title, description: p.description, url, kind: hostKind(url), image: p.image || '',
      repos: repos.map(r => r.name), commits: dates.length, monthly, activeDays: new Set(dates.map(d => new Date(d).toDateString())).size,
      span: dates.length ? Math.floor((new Date(dates.at(-1)) - new Date(dates[0])) / 864e5) + 1 : 0, prs: repos.reduce((s, r) => s + r.prs, 0),
      language: repos[0].language ?? '', private: repos.every(r => r.private), month: first.getMonth(), first: first.getTime(),
    }];
  });
  const months = Array(12).fill(0);
  for (const [d, n] of data.days) months[+d.slice(5, 7) - 1] += n;
  const page = {
    login: data.login, name: data.name || data.login, year: data.year, collected: data.collected, projects: list,
    total: data.total, calendar: data.days, days: data.days.length, active: data.days.filter(d => d[1]).length, months,
    streak: streak(data.days), busiest: data.days.reduce((a, b) => b[1] > a[1] ? b : a, ['', 0]), hours,
    prs: list.reduce((s, p) => s + p.prs, 0), commits: list.reduce((s, p) => s + p.commits, 0),
    languages: count(used.map(r => r.language)), hosts: count(list.map(p => p.kind)),
    owners: new Set(used.map(r => r.name.split('/')[0])).size, repos: used.length,
  };
  page.type = builderType(page);
  page.captions = captions(page);
  page.caption = page.captions.x;
  [...list].sort((a, b) => b.commits - a.commits).forEach((p, i) => { Object.assign(p, projectFacts(p, i + 1, page)); p.caption = projectCaption(p); });
  return page;
}

// What is worth saying about one project, strongest headline first. Counts are the user's own work that year.
export function projectFacts(p, rank, page) {
  const n = v => v.toLocaleString('en-US'), s = (v, w) => `${n(v)} ${w}${v === 1 ? '' : 's'}`, months = p.monthly.filter(Boolean).length;
  const hooks = [
    p.commits && rank <= 3 && `My #${rank} project of ${page.year}`,
    p.commits >= 10 && p.span <= 7 && `${s(p.commits, 'commit')} in ${s(p.span, 'day')}`,
    p.prs >= 30 && `${s(p.prs, 'pull request')} in ${page.year}`,
    months >= 4 && `Built across ${months} months`,
    p.url && 'Live on the internet',
    `What I worked on in ${page.year}`,
  ].filter(Boolean);
  const stats = [
    ['commits', p.commits === 1 ? 'commit' : 'commits', p.commits && n(p.commits)], ['prs', p.prs === 1 ? 'pull request' : 'pull requests', p.prs && n(p.prs)],
    ['days', p.activeDays === 1 ? 'active day' : 'active days', p.activeDays && n(p.activeDays)], ['share', 'of my commits', p.commits / (page.commits || 1) >= 0.05 && `${Math.round(p.commits / page.commits * 100)}%`],
    ['months', months === 1 ? 'month' : 'months', months && n(months)], ['language', 'main language', p.language],
  ].filter(x => x[2]).map(([id, label, value]) => ({ id, label, value }));
  return { hooks, stats };
}

export const projectCaption = p => [p.hooks[0], [p.title, p.description].filter(Boolean).join(': '), p.stats.slice(0, 3).map(s => `${s.value} ${s.label}`).join(', '), p.url, 'Made with npx shipyear'].filter(Boolean).join('\n\n');

// Ready-to-paste text. The X version stays under 280 characters.
export function captions(page) {
  const n = v => v.toLocaleString('en-US'), s = (v, w) => `${n(v)} ${w}${v === 1 ? '' : 's'}`;
  const live = page.projects.filter(p => p.url).length, tag = 'https://github.com/geraldsberongoy/shipyear';
  const top = [...page.projects].sort((a, b) => b.commits - a.commits).slice(0, 5).filter(p => p.commits);
  const facts = [`${s(page.total, 'contribution')}`, live && `${s(live, 'project')} live on the internet`, page.streak.length > 1 && `${n(page.streak.length)}-day streak`].filter(Boolean);
  return {
    x: `I worked on ${s(page.projects.length, 'project')} in ${page.year}.\n\n${facts.join('\n')}\n\nBuilder type: ${page.type.name}\n\nMake yours: npx shipyear`,
    linkedin: `I worked on ${s(page.projects.length, 'project')} in ${page.year}.\n\n${facts.map(f => '- ' + f).join('\n')}\n\nThe ones that took the most commits:\n${
      top.map((p, i) => `${i + 1}. ${p.title}`).join('\n')}\n\nWhat did you ship this year?\n\nMade with shipyear, free and open source: ${tag}`,
    instagram: `${s(page.projects.length, 'project')}. ${s(page.total, 'contribution')}. One year.\n\nSwipe to see what I shipped in ${page.year}.\n\nMade with shipyear (free on GitHub)\n\n#github #webdev #buildinpublic #coding #developer`,
  };
}

export const render = (template, page) => template
  .replaceAll('{{year}}', String(page.year))
  .replace('/*DATA*/null', () => JSON.stringify(page).replace(/</g, '\\u003c'));
