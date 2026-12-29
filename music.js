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

// One short recording per instrument. The page plays them at the pitch and moment the data asks for.
export const KIT = {
  note: ['A single soft marimba note, D4, one hit only, felt mallet, close and dry, clean studio recording, short natural decay, no music', 1.2],
  bell: ['A single warm glass bell note, D5, one strike only, celesta and vibraphone blend, long gentle ringing tail, clean studio recording, no music', 3],
  hit: ['Deep warm cinematic impact in D, soft sub bass boom with a gentle glassy shimmer tail, clean, premium, no melody, no voice', 3],
  beat: ['A single low soft heartbeat thump, one beat only, deep, round and close, no music', 0.8],
  tick: ['A single tiny wooden tick, one very short light click of a small wooden block, dry, close', 0.5],
  pad: ['Calm warm ambient drone in D, soft analog synth pad, slow and steady, airy and premium, no melody, no drums, no voice', 20, true],
  rise: ['A smooth rising shimmer building tension for three seconds, airy glass and strings, clean and premium, no drums, no voice', 3.5],
  whoosh: ['A soft airy whoosh passing from left to right, smooth, elegant and short, no impact', 1.4],
  swell: ['A warm final orchestral swell in D major that resolves softly, strings and glass, hopeful, clean, no drums, no voice', 6],
};

export async function composeKit({ key, have = {}, progress = () => {}, fetcher = fetch }) {
  const kit = { ...have }, todo = Object.entries(KIT).filter(([name]) => !kit[name]);
  for (const [i, [name, [text, seconds, loop]]] of todo.entries()) {
    kit[name] = await ask({ key, fetcher, path: 'sound-generation?output_format=mp3_44100_128', what: 'sound effects', body: { text, duration_seconds: seconds, prompt_influence: 0.6, ...(loop && { loop, model_id: 'eleven_text_to_sound_v2' }) } });
    progress((i + 1) / todo.length);
  }
  return kit;
}

export const kitScript = kit => `window.shipyearSounds=${JSON.stringify(Object.fromEntries(Object.entries(kit).map(([k, v]) => [k, v.toString('base64')])))}`;

export const composeMusic = ({ key, request, fetcher = fetch }) => ask({ key, fetcher, path: 'music?output_format=mp3_44100_192', what: 'music', body: request });

async function ask({ key, fetcher, path, what, body }) {
  const res = await fetcher(`https://api.elevenlabs.io/v1/${path}`, {
    method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(300000),
  }).catch(e => { throw new Error(e.name === 'TimeoutError' ? 'ElevenLabs took too long. Try again.' : 'Could not reach ElevenLabs.'); });
  if (!res.ok) {
    const detail = await res.json().then(j => j?.detail?.message ?? (typeof j?.detail === 'string' ? j.detail : ''), () => '');
    const why = { 401: 'ElevenLabs did not accept the key.', 402: `Your ElevenLabs plan does not include the ${what} API.`, 429: 'ElevenLabs is busy, or you are out of credits.' }[res.status] ?? `ElevenLabs refused the request (${res.status}).`;
    throw new Error(detail ? `${why} ${String(detail).slice(0, 200)}` : why);
  }
  const audio = Buffer.from(await res.arrayBuffer());
  if (audio.length < 1000) throw new Error('ElevenLabs sent an empty track. Try again.');
  return audio;
}
