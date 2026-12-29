import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { builderType, cleanUrl, hostKind, mergeProjects, pageData, readmeUrls, render, streak } from './lib.js';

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
