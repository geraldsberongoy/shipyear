import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zip } from './export.js';
import { composeMusic, musicRequest } from './music.js';
import { serve } from './server.js';
import { applyEdits, builderType, captions, cleanUrl, projectFacts, hostKind, mergeProjects, pageData, readmeUrls, render, streak } from './lib.js';

test('cleanUrl accepts public sites and rejects everything else', () => {
  assert.equal(cleanUrl('example.com'), 'https://example.com/');
  for (const bad of ['', null, 'javascript:alert(1)', 'file:///etc/passwd', 'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]/', 'http://user:pw@example.com', 'https://github.com/a/b'])
    assert.equal(cleanUrl(bad), null, String(bad));
});

test('hostKind separates free hosts from custom domains', () => {
  assert.equal(hostKind('https://a.b.workers.dev/'), 'Cloudflare Workers');
  assert.equal(hostKind('https://notvercel.app/'), 'Custom domain');
});

test('readmeUrls keeps only links named after the repo', () => {
  const md = '[live](https://my-app.vercel.app) https://someone-else.vercel.app https://me.github.io/my-app/ https://example.com https://my-app.studio.com https://docs.dev/my-app';
  assert.deepEqual(readmeUrls(md, 'me/my-app'), ['https://my-app.vercel.app/', 'https://me.github.io/my-app/', 'https://my-app.studio.com/']);
});

test('streak finds the longest run across months', () => {
  assert.deepEqual(streak([['2026-01-30', 1], ['2026-01-31', 2], ['2026-02-01', 1], ['2026-02-02', 0], ['2026-02-03', 5]]),
    { length: 3, start: '2026-01-30', end: '2026-02-01' });
  assert.equal(streak([['2026-01-01', 0]]).length, 0);
});

test('mergeProjects keeps edits, groups repos that share a site, hides the profile README', () => {
  const edited = [{ title: 'Mine', description: 'x', url: '', image: '', hide: true, repos: ['me/a', 'me/b'] }];
  const out = mergeProjects(edited, [{ name: 'me/a' }, { name: 'me/b' }, { name: 'me/web', url: 'https://x.com/' }, { name: 'me/api', url: 'https://x.com/' }, { name: 'me/me' }], 'me');
  assert.deepEqual(out[0], edited[0]);
  assert.deepEqual(out[1].repos, ['me/web', 'me/api']);
  assert.equal(out[2].hide, true);
  assert.equal(out.length, 3);
});

const data = { login: 'me', name: '', year: 2026, collected: '2026-12-01', total: 3, days: [['2026-05-01', 3]], repos: [
  { name: 'me/a', commits: ['2026-05-01T10:00:00Z'], prs: 0, private: false, language: 'Go' },
  { name: 'me/secret', commits: ['2026-06-01T10:00:00Z'], prs: 1, private: true, language: 'Rust' }] };
const projects = [{ title: 'A</script>', url: 'javascript:alert(1)', repos: ['me/a'] }, { title: 'S', repos: ['me/secret'] }];

test('private repos never reach a public page', () => {
  const html = render(readFileSync(new URL('template.html', import.meta.url), 'utf8'), pageData(projects, data, false));
  assert.ok(!html.includes('me/secret') && !html.includes('Rust'));
});

test('unsafe titles and links are neutralised', () => {
  const page = pageData(projects, data);
  assert.equal(page.projects[0].url, null);
  assert.ok(!render('/*DATA*/null', page).includes('</script>'));
});

test('builderType picks the strongest trait and survives an empty year', () => {
  const quiet = { projects: [], commits: 0, hours: Array(24).fill(0), streak: { length: 0 }, languages: [] };
  assert.equal(builderType(quiet).name, 'The Builder');
  assert.equal(builderType({ ...quiet, streak: { length: 143 } }).name, 'The Marathoner');
  assert.equal(builderType({ ...quiet, commits: 10, hours: [5, 0, 0, 0, ...Array(20).fill(0)] }).name, 'The Night Owl');
});

test('captions fit X and never name a private project on a public page', () => {
  const c = captions(pageData([projects[0], { title: 'Secret thing', repos: ['me/secret'] }], data, false));
  assert.ok(c.x.length <= 280);
  assert.ok(!Object.values(c).join().includes('Secret thing'));
});

test('projectFacts leads with the strongest stat and drops empty ones', () => {
  const p = { commits: 40, prs: 0, activeDays: 3, span: 3, monthly: [40, ...Array(11).fill(0)], language: '', url: null };
  const f = projectFacts(p, 9, { year: 2026, commits: 100 });
  assert.equal(f.hooks[0], '40 commits in 3 days');
  assert.deepEqual(f.stats.map(s => s.id), ['commits', 'days', 'share', 'months']);
  assert.equal(projectFacts({ ...p, commits: 0, span: 0, activeDays: 0, monthly: Array(12).fill(0) }, 9, { year: 2026, commits: 0 }).hooks[0], 'What I worked on in 2026');
});

test('applyEdits renames, hides, combines and separates without touching the original', () => {
  const list = [{ title: 'A', description: '', url: '', image: '', hide: false, repos: ['me/a'] }, { title: 'B', description: '', url: '', image: '', hide: false, repos: ['me/b', 'me/c-d'] }];
  const out = applyEdits(list, [{ i: 0, title: ' New ', url: 'example.com', hide: true }, { i: 1, split: true }]);
  assert.deepEqual(out.map(p => [p.title, p.url, p.hide, p.repos]), [['New', 'https://example.com/', true, ['me/a']], ['B', '', false, ['me/b']], ['C d', '', false, ['me/c-d']]]);
  assert.deepEqual(applyEdits(list, [{ i: 0, into: 1 }]).map(p => p.repos), [['me/b', 'me/c-d', 'me/a']]);
  assert.equal(list[0].title, 'A');
  for (const bad of [[{ i: 9 }], [{ i: 0, title: '' }], [{ i: 0, url: 'javascript:alert(1)' }], [{ i: 0, into: 0 }], [{ i: 0, into: 1 }, { i: 1, into: 0 }], 'x']) assert.throws(() => applyEdits(list, bad));
});

test('the local server guards its key, its host and its files', async t => {
  const out = mkdtempSync(join(tmpdir(), 'shipyear-test-'));
  mkdirSync(join(out, 'share'));
  for (const f of ['index.html', 'projects.json', '.data.json', 'share/a.txt']) writeFileSync(join(out, f), f);
  const { server, key } = await serve({ out, port: 0, actions: { 'POST echo': b => b } }), { port } = server.address();
  t.after(() => { server.closeAllConnections(); server.close(); });
  const ask = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((ok, no) => {
    const r = request({ host: '127.0.0.1', port, path, method, headers }, res => { let d = ''; res.on('data', c => { d += c; }); res.on('end', () => ok({ code: res.statusCode, d, h: res.headers })); });
    r.on('error', no); r.end(body);
  });
  const code = async (...a) => (await ask(...a)).code;
  assert.equal((await ask('/')).d, 'index.html');
  assert.equal((await ask('/')).h['cross-origin-resource-policy'], 'same-origin');
  assert.equal(await code('/share/a.txt'), 200);
  for (const p of ['/projects.json', '/.data.json', '/share/../projects.json', '/share/%2e%2e/projects.json', '/share/..%2f.data.json', '/share/..%5c.data.json', '/share//../projects.json', '/share/.hidden', '/%2e%2e/x']) assert.equal(await code(p), 404, p);
  assert.equal(await code('/', { headers: { host: 'evil.example' } }), 403);
  assert.equal(await code('/api/echo', { method: 'POST', body: '{}' }), 403);
  assert.equal(await code('/api/echo', { method: 'POST', headers: { 'x-shipyear': 'f'.repeat(48) }, body: '{}' }), 403);
  assert.equal((await ask('/api/echo', { method: 'POST', headers: { 'x-shipyear': key }, body: '{"a":1}' })).d, '{"a":1}');
  assert.equal(await code('/api/echo', { method: 'POST', headers: { 'x-shipyear': key }, body: '{' }), 400);
});

test('zip writes the standard checksum and names', () => {
  const z = zip([{ name: 'a.txt', data: Buffer.from('123456789') }]);
  assert.equal(z.readUInt32LE(14), 0xcbf43926);
  assert.equal(z.toString('latin1').split('a.txt').length, 3);
});

test('music requests carry only a style and timing, and errors never show the key', async () => {
  const marks = { pause: 17, streak: 20, reveal: 38, end: 68.6 }, request = musicRequest({ style: 'calm', marks, title: 'Secret project' });
  assert.equal(request.music_length_ms, 68600);
  assert.ok(request.force_instrumental && !JSON.stringify(request).includes('Secret'));
  assert.throws(() => musicRequest({ style: 'constructor', marks }));
  assert.throws(() => musicRequest({ style: 'calm', marks: { ...marks, end: 'x' } }));
  const reply = (status, body) => async (url, init) => { assert.equal(init.headers['xi-api-key'], 'k123'); return new Response(body, { status }); };
  assert.equal((await composeMusic({ key: 'k123', request, fetcher: reply(200, Buffer.alloc(2000)) })).length, 2000);
  await assert.rejects(composeMusic({ key: 'k123', request, fetcher: reply(401, '{"detail":{"message":"bad"}}') }), e => /did not accept/.test(e.message) && !e.message.includes('k123'));
});
