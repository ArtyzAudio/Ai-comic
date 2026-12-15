# ComiX AI — Deploy Anywhere Guide (`DEPLOY_ANYWHERE.md`)

This guide explains how to host, run, or restore **ComiX AI** (`release-stable-v7-9c0f21e` / commit `9c0f21e`) **without depending on GitHub**.

---

## Method 1: Drag & Drop `portable-dist/` (10 Seconds, NO GitHub, NO Terminal)

`portable-dist/` is a pre-built static PWA bundle using relative `./` paths, so it works on any static host out of the box.

1. Open **[Netlify Drop](https://app.netlify.com/drop)** (or **Cloudflare Pages** → *Create application* → *Pages* → *Upload assets*).
2. Drag and drop the **`portable-dist/`** folder directly onto the page.
3. Get your instant live **HTTPS PWA link** — open it on your tablet or phone and tap **Install / Add to Home Screen**.

> **RU:** Самый быстрый способ (без GitHub и терминала): перетащите папку `portable-dist/` на [Netlify Drop](https://app.netlify.com/drop) или в Direct Upload на Cloudflare Pages — сразу получите рабочую HTTPS-ссылку PWA.

---

## Method 2: Rebuild From Source on Any PC / Mac

Requirements: **Node.js 20+** and **npm**.

```bash
npm install
npm run build
```

- `npm run build` uses `base: './'` so the generated `dist/` folder works on **any** web host (Netlify, Cloudflare Pages, Vercel, AWS S3, Nginx, Apache).
- If deploying specifically to a GitHub Pages repository subpath (`/Ai-comic/`), run:
  ```bash
  GITHUB_PAGES=true npm run build
  ```

> **RU:** Для сборки на любом ПК/Mac выполните `npm install && npm run build` и загрузите папку `dist/` на любой хостинг. Для подпути `/Ai-comic/` на GitHub Pages используйте `GITHUB_PAGES=true npm run build`.

---

## Method 3: Run Locally on Mac / PC + Read on Tablet Over Wi-Fi

```bash
npm install
npm run dev
```

- Optional: create a `.env` file with `GEMINI_API_KEY=...` if you want the local server `/api/analyze-page` endpoint to use a shared key; otherwise you can enter/connect Puter, OpenRouter, Gemini, or ChatGPT directly in the browser UI.
- Open `http://<YOUR-PC-IP>:3000` in Chrome / Safari on your **Redmi Pad SE** or **iPhone** on the same Wi-Fi network.

> **RU:** Запустите `npm install && npm run dev` на Mac/ПК и откройте `http://<IP-вашего-ПК>:3000` в браузере планшета или телефона в той же Wi-Fi сети.

---

## Method 4: Move Git Repository to GitLab / Codeberg / New GitHub

Because the offline backup archive (`backups/comix-ai-stable-9c0f21e.zip`) includes `.git/`, you can push the full history and tags to any new Git remote at any time:

```bash
git remote set-url origin <NEW_GIT_URL>
git push -u origin main --tags
```

> **RU:** Внутри архива сохранена папка `.git/` со всей историей и тегами. Чтобы перенести репозиторий на другой хостинг (GitLab, Codeberg, новый GitHub), выполните `git remote set-url origin <новый-URL> && git push -u origin main --tags`.
