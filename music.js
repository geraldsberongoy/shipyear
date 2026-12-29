import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const STYLES = {
  calm: 'Calm and warm: soft analog pads, felt piano, gentle sub bass, very light tape texture',
  bright: 'Bright and hopeful: airy synths, soft plucks far in the background, light pulse, rising warmth',
  cinematic: 'Cinematic and wide: slow strings, deep low end, a patient build and a big open ending',
  night: 'Late night and focused: muted electric piano, dusty lo-fi warmth, slow soft beat',
};

// Reads the user's own ElevenLabs key from the environment, or from the macOS keychain.
export async function findKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  if (process.platform !== 'darwin') return '';
  return promisify(execFile)('security', ['find-generic-password', '-s', 'elevenlabs', '-w']).then(r => r.stdout.trim(), () => '');
}

export function musicRequest({ style, marks }) {
  if (!Object.hasOwn(STYLES, style)) throw new Error('Pick a style');
  const at = k => Number(marks?.[k]);
  if (!['pause', 'streak', 'reveal', 'end'].every(k => Number.isFinite(at(k)) && at(k) > 0 && at(k) <= 600)) throw new Error('Bad timing');
  const s = k => Math.round(at(k));
  return {
    model_id: 'music_v2_5', force_instrumental: true, music_length_ms: Math.max(3000, Math.round(at('end') * 1000)),
    prompt: `Instrumental background bed for a calm, premium year-in-review film. ${STYLES[style]}. Key of D major, 84 BPM. Leave plenty of space in the middle and high range, because bell and marimba notes are played on top. No vocals, no lead melody, no busy drums. Starts quietly. Thins out to almost nothing at ${s('pause')} seconds, returns with more energy at ${s('streak')} seconds, thins out again just before ${s('reveal')} seconds, then opens up fully at ${s('reveal')} seconds. Resolves warmly and ends at ${s('end')} seconds.`,
  };
}

export async function composeMusic({ key, request, fetcher = fetch }) {
  const res = await fetcher('https://api.elevenlabs.io/v1/music?output_format=mp3_44100_192', {
    method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(300000),
  }).catch(e => { throw new Error(e.name === 'TimeoutError' ? 'ElevenLabs took too long. Try again.' : 'Could not reach ElevenLabs.'); });
  if (!res.ok) {
    const detail = await res.json().then(j => j?.detail?.message ?? (typeof j?.detail === 'string' ? j.detail : ''), () => '');
    const why = { 401: 'ElevenLabs did not accept the key.', 402: 'Your ElevenLabs plan does not include the music API.', 429: 'ElevenLabs is busy, or you are out of credits.' }[res.status] ?? `ElevenLabs refused the request (${res.status}).`;
    throw new Error(detail ? `${why} ${String(detail).slice(0, 200)}` : why);
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length < 1000) throw new Error('ElevenLabs sent an empty track. Try again.');
  return audio;
}
