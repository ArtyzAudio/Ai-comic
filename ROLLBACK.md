# Rollback & Backup Tags

This file tracks annotated Git backup tags created before major updates so you can always restore a previous working version cleanly.

## Backup Tags

| Tag | Commit | Date | Description |
| --- | --- | --- | --- |
| `backup-v5-a5c1388` | `a5c1388` | 2026-12-14 | Working backup before v6 smart layout, panel overview, and OpenAI connector |
| `backup-v6-5864031` | `5864031` | 2026-12-14 | Working backup before v7 zoom-next indicator, panel border integrity, and Puter/OpenRouter 1-click login |
| `backup-v7-9b345e5` | `9b345e5` | 2026-12-14 | Working backup before v8 minimal centered icon zoom indicator and full establishing background panel rule |
| `backup-v8-1529ee3` | `1529ee3` | 2026-12-14 | Working backup before v8.1 fixing wide-panel Smart Text Focus threshold |
| `backup-v8.1-before-gemini4` | `20e4f58` | 2026-12-15 | Working backup before v9 Gemini 4 upgrade, crisp spread textures, and clean prompt |
| `backup-v9-before-carbon-overhaul` | `1473dd2` | 2026-12-15 | Pre-Carbon-High architectural overhaul backup |
| `backup-v10-91b183d` | `91b183d` | 2026-12-15 | Working v10 backup before Free-Tier 4-page batching & 5-RPM smart pacing |
| `backup-v11-277fe4c` | `277fe4c` | 2026-12-15 | Working backup before v12 offline local slicer and .comix.json Antigravity import/export |
| `backup-before-glide-and-crop-fix` | `65e6502` | 2026-12-15 | Backup before fixing Cinema Glide dim flash, pixel-snapper bubble clipping, and 2-page batch accuracy |

---

## How to Restore a Backup

### Option 1: Temporarily inspect / build a backup tag (non-destructive)
```bash
git checkout backup-v5-a5c1388
```
To return to the latest `main` branch afterward:
```bash
git checkout main
```

### Option 2: Permanently roll `main` back to a backup tag (local + GitHub)
```bash
git reset --hard backup-v5-a5c1388 && git push --force-with-lease origin main
```

### Option 3: Fetch tags if cloning fresh
```bash
git fetch --tags
```
- backup-before-revert-to-v7-icons - Saved right before restoring v7 + icon-only ZoomNextIndicator
- backup-before-revert-v7-20261215-120936 - Saved right before restoring v7 + icon-only ZoomNextIndicator

- backup-before-dim0-spread-sharp-20261215-124318 - Backup before hiding squares at dim=0 and sharpening 2-page spreads
- `release-stable-v7-9c0f21e` (`9c0f21e`, 2026-12-15) - Verified working stable version (v7 + icon-only zoom indicator + dim=0 no squares + 3400px spreads)
