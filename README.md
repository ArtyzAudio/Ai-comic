# ComiX AI — Умная читалка комиксов (.CBZ / .CBR)

PWA-читалка комиксов с 100% локальной распаковкой архивов `.cbz`/`.cbr` в браузере, кэшированием в IndexedDB и ИИ-нарезкой кадров (Gemini Vision), оптимизированная для 11-дюймовых планшетов (Xiaomi Redmi Pad SE 16:10) и мобильных устройств.

---

## Быстрый локальный запуск (ПК + планшет по Wi-Fi)

### 1. Установите зависимости
```bash
npm install
```

### 2. Настройте `.env` с бесплатным Gemini API Key
Получите бесплатный ключ в [Google AI Studio](https://aistudio.google.com/apikey), затем создайте локальный `.env`:

```bash
cp .env.example .env
```

Откройте `.env` и вставьте свой ключ:
```env
GEMINI_API_KEY=your_free_gemini_api_key_here
PORT=3000
```

### 3. Запустите dev-сервер (Express + Vite)
```bash
npm run dev
```
Сервер слушает `0.0.0.0:3000` (доступен по `http://localhost:3000` на ПК и по `http://<IP_вашего_ПК>:3000` прямо с планшета в одной домашней Wi-Fi сети).

### 4. Сборка для продакшена
```bash
npm run build
```
Для запуска собранного full-stack сервера локально:
```bash
NODE_ENV=production npx tsx server.ts
```

---

## 100% бесплатный статический хостинг (Netlify / Vercel / GitHub Pages)

Поскольку распаковка `.cbz` (JSZip) и `.cbr` (WASM `node-unrar-js` + `/unrar.wasm`) и хранение библиотеки (IndexedDB) полностью работают на стороне клиента, папку `dist/` после `npm run build` можно задеплоить как статический сайт **без Node.js бэкенда**:

1. Выполните `npm run build` и опубликуйте папку `dist/` на **Netlify**, **Vercel** или **Cloudflare Pages**.
2. Откройте приложение на планшете → перейдите в **Размер (⚙️) → вкладка «Ещё»**.
3. Введите свой бесплатный ключ в поле **«Свой Gemini API Key (опционально)»** и нажмите **«Сохранить»**.
4. Ключ сохраняется локально в `localStorage` браузера, и приложение вызывает Gemini REST API напрямую из браузера с той же цепочкой запасных моделей и схемой нарезки.

> **Примечание по безопасности:** при работе с локальным Node.js сервером (`npm run dev`) оставляйте поле «Свой Gemini API Key» пустым — все запросы по умолчанию идут через серверный маршрут `/api/analyze-page` с использованием `.env`.

---

## Полезные скрипты

- `npm run dev` — запуск сервера Express + Vite на `0.0.0.0:3000`
- `npm run build` — production-сборка SPA + PWA (`dist/`, включая `unrar.wasm`)
- `npm run lint` — проверка типов TypeScript (`tsc --noEmit`)
