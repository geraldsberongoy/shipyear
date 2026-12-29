# shipyear

Everything you shipped on GitHub this year, on one page.

Most "GitHub Wrapped" tools show your stats. shipyear also shows your **projects**: it finds the live site for each repo you worked on, takes a screenshot, and builds:

- **A story that plays itself.** One square for each day of your year. The same squares rearrange from slide to slide into your calendar, your biggest month, your longest streak and your busiest hour.
- **A poster you design.** Take the artwork from any slide, choose your projects and numbers, write your own headline, and save it as a post, a story or a phone wallpaper.
- **Things to post.** A card for any project, a LinkedIn PDF, an Instagram carousel, stories and a video.
- **A searchable gallery** of everything you worked on, with links to the live sites.

![Six slides from the demo page](docs/preview.png)

## Quick start

You need [Node.js](https://nodejs.org) 20 or later, the [GitHub CLI](https://cli.github.com), and Chrome, Chromium, Edge or Brave.

```sh
gh auth login
npx shipyear
```

The page opens when it is done. A year with about 60 projects takes one to two minutes.

To see a sample first, without logging in: `npx shipyear --demo`

## What you can do on the page

`npx shipyear` opens your page and keeps running, so the page can do the rest. Press Ctrl+C when you are done.

- **Edit projects.** Rename, hide, relink, combine or separate them. shipyear guesses names and links, and some repo homepages are out of date, so **check every link before you share**.
- **Make it yours.** Design a poster on the last slide, or a card for any project.
- **Download.** Everything is ready when the page opens:

| File | Where it goes |
| --- | --- |
| LinkedIn carousel | A PDF. Upload it as a document |
| Instagram carousel | 1080×1350 images |
| Stories | 1080×1920 images. Any slide also has its own button |
| Wide images | 1600×900, for X and slide decks |
| Project cards | Your top 10 projects |
| Captions | Text for X, LinkedIn and Instagram |
| Video | 1080×1920, with sound. Press **Make video**. It needs [ffmpeg](https://ffmpeg.org) and takes under a minute on most laptops |

**Sound.** The story has a quiet score timed to the squares. Sound marks a change or a peak: your quarters as four notes, a hit on your biggest month, your streak speeding up. Moving over squares feels like paper, and pressing a day plays it. Turn it off with the speaker button or the `m` key. It is made in the browser from your data.

**Recorded instruments (optional).** With an [ElevenLabs](https://elevenlabs.io) key, **Make sounds** replaces the built-in sound with recorded instruments, tuned and played by your data. On a paid plan the page can also compose a track that plays underneath. Set `ELEVENLABS_API_KEY`, or on a Mac save it in the keychain with `security add-generic-password -a "$USER" -s elevenlabs -w`. shipyear sends only a style and timing, never your projects. Their [sound](https://elevenlabs.io/creative-terms) and [music](https://elevenlabs.io/music-terms) terms apply: free plans have no commercial licence and ask for credit.

To open the page again later, run `npx shipyear --build`. You can also open `shipyear-<year>/index.html` directly: downloads work, but editing and making the video need the command.

## Options

| Option | What it does |
| --- | --- |
| `--year <yyyy>` | Year to cover. Default: this year, or last year in January |
| `--include-private` | Include private repos |
| `--build` | Open the last page again without scanning GitHub |
| `--demo` | Try it with sample data |
| `--refresh` | Retake every screenshot |
| `--out <folder>` | Output folder. Default: `shipyear-<year>` |

For scripts: `--no-open` builds and stops, `--export` also makes the video, and `--project <name> --stats commits,days` makes cards for one project. The files are in `shipyear-<year>/share/`. A later scan adds new repos to `projects.json` and never changes your edits.

## Where links come from

1. The repo's homepage on GitHub, if it loads.
2. A link in the README that carries the repo's name, such as `my-app.vercel.app` or `my-app.com`.

It recognises Vercel, Netlify, Cloudflare Workers and Pages, GitHub Pages, Firebase, Render, Railway, Fly.io, Heroku, Surge, Streamlit and Hugging Face as free hosts. Anything else counts as a custom domain.

## Privacy

- It runs on your computer with your own `gh` login. Nothing is uploaded and there is no tracking. The only exception is the ElevenLabs button, if you use it.
- The page is served on `127.0.0.1` only. Editing needs a random key that only the opened tab has.
- Private repos are left out unless you pass `--include-private`. The contribution total comes from your GitHub calendar, so it can still count private work.
- To share the page, upload `index.html`, `img/`, `slides/`, and `audio/` if you have it. The editing and download section hides itself on a hosted copy. Leave out `share/`, `.data.json` and `projects.json`: they also list hidden projects. If you hid a project after a build, delete its screenshot from `img/` too.
- The page loads its fonts from Google Fonts.

## Limits

- Commits are counted on default branches only, and matched by your GitHub login.
- Forks are skipped. Work you sent upstream shows under the original repo.
- Sites behind a login show their login page.

## Development

There are no dependencies to install. Clone the repo, run it with `node cli.js`, and run the tests with `npm test`.

## License

[MIT](LICENSE)
