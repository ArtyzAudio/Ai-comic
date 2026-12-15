# Antigravity Pro Comic Scan Workflow (`ANTIGRAVITY_SCAN.md`)

Use your **Antigravity Pro** session on Mac to scan any `.cbz` / `.cbr` comic at **zero API cost** and sync it straight to your tablet over Wi-Fi (or import `.comix.json` anywhere).

---

## 3-Step Workflow

1. **Unpack the comic into inspectable JPEG pages (`1500px` single / `2200px` spread):**
   ```bash
   npx tsx scripts/unpackForAntigravity.ts "/path/to/comic.cbz"
   ```
   Pages are written to `local-analyses/tmp-pages/<comicName>/page_001.jpg`, `page_002.jpg`, ...

2. **Ask Antigravity to inspect the pages and write `local-analyses/<comicName>.comix.json`:**
   In any Antigravity chat, say:
   > *"Follow `ANTIGRAVITY_SCAN.md` to scan `local-analyses/tmp-pages/<comicName>/` and save `local-analyses/<comicName>.comix.json`."*

3. **Load on your tablet:**
   - **Automatic Wi-Fi Sync (when running `npm run dev` on Mac):** Open the comic on your tablet — it automatically fetches `/api/local-analysis?name=<comicName>` (or tap **Settings → More → Sync from PC**).
   - **Static / Offline (GitHub Pages):** Tap **Settings → More → Import AI .json** (or **Import AI .json** on the comic card in the Library) and select `<comicName>.comix.json`.

---

## Exact `.comix.json` Output Schema

All bounding boxes (`box_2d`) use normalized `[ymin, xmin, ymax, xmax]` coordinates in range **`0..1000`**.
Page keys in `"pages"` are **0-based page indices** (`"0"` = `page_001.jpg`, `"1"` = `page_002.jpg`, ...).

```json
{
  "format": "comix-ai-analysis",
  "version": 10,
  "comicName": "My Comic #1",
  "pageCount": 24,
  "exportedAt": "2026-12-15T00:00:00.000Z",
  "pages": {
    "0": {
      "is_splash": true,
      "layout_type": "single_standard",
      "panels": [
        {
          "id": "p1",
          "box_2d": [0, 0, 1000, 1000],
          "text_ids": ["t1"]
        }
      ],
      "text_boxes": [
        {
          "id": "t1",
          "box_2d": [45, 120, 180, 880],
          "kind": "title"
        }
      ],
      "reading_order": ["p1"],
      "analyzedByModel": "antigravity-pro",
      "analysisVersion": 10,
      "analyzedAt": 1765756800000
    },
    "1": {
      "is_splash": false,
      "layout_type": "single_standard",
      "panels": [
        {
          "id": "p1",
          "box_2d": [25, 30, 485, 490],
          "text_ids": ["t1"]
        },
        {
          "id": "p2",
          "box_2d": [25, 510, 485, 970],
          "text_ids": []
        }
      ],
      "text_boxes": [
        {
          "id": "t1",
          "box_2d": [40, 50, 145, 290],
          "kind": "bubble"
        }
      ],
      "reading_order": ["p1", "p2"],
      "analyzedByModel": "antigravity-pro",
      "analysisVersion": 10,
      "analyzedAt": 1765756800000
    }
  }
}
```

### Field Reference
- **`panels`**: Array of `{ id, box_2d, text_ids?, story_beat? }`.
- **`text_boxes`**: Array of `{ id, box_2d, kind }` where `kind` is `"bubble" | "caption" | "title"`.
- **`reading_order`**: Array of panel IDs in the exact story reading order (`["p1", "p2", ...]`).
- **`layout_type`**: `"single_standard" | "spread_left_then_right" | "spread_across_gutter" | "complex_custom"`.
- **`is_splash`**: `true` only for true single-panel splash/cover pages (`panels.length === 1`), `false` for multi-panel pages.
