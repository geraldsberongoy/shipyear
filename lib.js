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
      repos: repos.map(r => r.name), commits: dates.length, monthly, prs: repos.reduce((s, r) => s + r.prs, 0),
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
  return page;
}

export const render = (template, page) => template
  .replaceAll('{{year}}', String(page.year))
  .replace('/*DATA*/null', () => JSON.stringify(page).replace(/</g, '\\u003c'));
