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

## Fix the details

shipyear guesses titles and links, and some repo homepages are out of date. **Check every link before you share the page.** Edit `shipyear-<year>/projects.json`:

```json
{
  "title": "Tidepool",
  "description": "Tide times for nearby beaches.",
  "url": "https://tidepool.example",
  "image": "",
  "hide": false,
  "repos": ["sam/tidepool-web", "sam/tidepool-api"]
}
```

- Set `hide` to `true` to leave a project out.
- List several repos in one entry to show them as one project, and delete their other entries.
- Set `image` to a file inside the output folder, such as `img/mine.png`, to replace the screenshot.

Then rebuild with `npx shipyear --build`. A later scan adds new repos and never changes your edits.

## Share it

`npx shipyear --build --export` makes everything you need to post, in `shipyear-<year>/share/`:

| File | Where it goes |
| --- | --- |
| `carousel.pdf` | LinkedIn, uploaded as a document |
| `carousel/` | Instagram carousel (1080×1350) |
| `reel.mp4` | Reels, TikTok and Shorts (1080×1920, no sound). Needs [ffmpeg](https://ffmpeg.org) |
| `stories/` | Instagram and Facebook stories (1080×1920) |
| `wide/` | X and slide decks (1600×900) |
| `projects/` | A card for each of your top 10 projects |
| `link-preview.png` | The preview image if you host the page (1200×630) |
| `captions.txt` | Text for X, LinkedIn and Instagram |

**One slide at a time:** select **Save as story** on any slide to get it as a 1080×1920 image. On a phone, it opens the share sheet.

**One project at a time:** select **Make a card** under any project on the page. Pick a headline, up to four stats, a format and a look, then save it. Or from the terminal:

```sh
npx shipyear --build --project tidepool --stats commits,days,language
```

## Options

| Option | What it does |
| --- | --- |
| `--year <yyyy>` | Year to cover. Default: this year, or last year in January |
| `--include-private` | Include private repos |
| `--build` | Rebuild from `projects.json` without scanning |
| `--export` | Also make images, a PDF, a video and captions |
| `--project <name>` | Make cards for one project |
| `--stats <list>` | Stats for that card: `commits`, `prs`, `days`, `share`, `months`, `language` |
| `--refresh` | Retake every screenshot |
| `--out <folder>` | Output folder. Default: `shipyear-<year>` |
| `--no-open` | Do not open the page when done |
| `--demo` | Build a sample page |

## Where links come from

1. The repo's homepage on GitHub, if it loads.
2. A link in the README that carries the repo's name, such as `my-app.vercel.app` or `my-app.com`.

It recognises Vercel, Netlify, Cloudflare Workers and Pages, GitHub Pages, Firebase, Render, Railway, Fly.io, Heroku, Surge, Streamlit and Hugging Face as free hosts. Anything else counts as a custom domain.

## Privacy

- It runs on your computer with your own `gh` login. There is no server and no tracking.
- Private repos are left out unless you pass `--include-private`. The contribution total comes from your GitHub calendar, so it can still count private work.
- To share the page, upload `index.html`, `img/` and `slides/`. Leave out `.data.json` and `projects.json`: they also list hidden projects. If you hid a project after a build, delete its screenshot from `img/` too.
- The page loads its fonts from Google Fonts.

## Limits

- Commits are counted on default branches only, and matched by your GitHub login.
- Forks are skipped. Work you sent upstream shows under the original repo.
- Sites behind a login show their login page.

## Development

There are no dependencies to install. Clone the repo, run it with `node cli.js`, and run the tests with `npm test`.

## License

[MIT](LICENSE)
