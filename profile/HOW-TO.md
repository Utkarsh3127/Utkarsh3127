# How this profile works

- `config.json` is the only file you edit (name, role, About lines, stack, projects, links, colours).
- `render.mjs` draws every card as an animated SVG into `profile/cards/` and rewrites `README.md`.
- `fetch.mjs` reads your real GitHub numbers (needs GITHUB_TOKEN, which the Action provides).
- `.github/workflows/profile-cards.yml` runs both every day and whenever you push changes to `profile/`.

Local preview: `npm ci && node profile/render.mjs`, then open `profile/preview/index.html`.
Before editing again, run `git pull` (the daily update adds its own commits).
