---
name: testing-live2d-avatar
description: How to end-to-end test the Live2D avatar demo page (localhost:3000) — dev server startup, objective proof hooks for motion/look-at/tap, and coordinate quirks of this box.
---

# Testing the Live2D avatar app

## Run
- `export NVM_DIR="$HOME/.nvm" && . "$NVM_DIR/nvm.sh" && nvm use 24` in every new shell, then `npm run dev` → http://localhost:3000. No auth/keys needed. `npm install` safe to re-run.

## Objective verification hooks (don't rely on pixels alone)
- **Tap/TapBody proof**: TapBody motion files are fetched lazily on first tap. Snapshot `performance.getEntriesByType('resource').filter(e=>e.name.includes('motion3.json'))` via the browser_console tool before/after clicking the avatar. Haru: Idle group = `haru_g_idle.motion3.json`, `haru_g_m15.motion3.json`; TapBody group = `haru_g_m06/m09/m20/m26.motion3.json` — a new TapBody filename after a click proves `onTap` + hit-test worked. Other models: read `Motions` groups in `*.model3.json` under `public/live2d/Resources/<model>/`.
- **Animation proof**: the WebGL canvas has no `preserveDrawingBuffer`, so `canvas.toDataURL()` returns blank — use OS screenshots + PIL diffs of the card region instead (see coordinate note).
- **Console**: `browser_console` tool with empty content returns page logs. `[Live2D] [CSM][I]` lines and `current priority: N` (N=2 for tap/Normal, 1 for Idle) come from the Cubism core/framework — useful motion-start evidence. A `devin-hidden` hydration-mismatch error is a known benign environment artifact, not a bug.

## Interaction quirks (from src/components/Live2DAvatar.tsx + live2d-app.ts)
- Look-at only follows while pointer is **held down** (`pointermove` gated by `dragRef.active`); `pointerup` calls `onDrag(0,0)` which eases the face back to center. Screenshot mid-drag, not after release.
- `CubismDragManager` eases the look-at over ~1-2s — hold the pointer at the target position ~2s before screenshotting or the head turn looks partial.
- A click = tap only if **no** pointermove occurred while down (`moved` flag). Move to the target first, then `left_click` at the same spot; any movement makes it a drag and `onTap` never fires.
- Hit areas for Haru: Head + Body — tap the torso (~canvas center) or head, not empty corners.

## Box quirks
- Saved screenshots are at native display resolution (1600x1200), but computer-tool coordinates are scaled (1024x768). Multiply tool coords by 1.5625 to crop the right region in the saved PNG. Cropping with tool coords on the raw PNG silently hits empty background (diffs of 0).
- `wmctrl -r "Realtime Avatar Chat" -b add,maximized_vert,maximized_horz` to maximize; `-e 0,x,y,w,h` (real pixels) to resize for the ResizeObserver test.
- Static asset GETs (model/motion/texture files under public/) are NOT logged in the Next dev log — use `performance.getEntriesByType('resource')` instead of grepping /tmp/next-dev.log.
- **No audio devices on this box** (`/dev/snd` missing, `enumerateDevices()` → []). `getUserMedia` fails outright, so mic-dependent flows (voice session start) cannot run on the stock Chrome. Fix: relaunch Chrome with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` (plus `--autoplay-policy=no-user-gesture-required` for remote-audio autoplay), keeping the same `--user-data-dir=/home/ubuntu/.browser_data_dir` and `--remote-debugging-port=29229` — the computer/browser tools reattach fine. Working launcher script: `/tmp/relaunch-chrome.sh` (regenerate from `pgrep -af chrome` args if missing). The fake device emits a tone that can drive VAD; remote-AI audio still feeds the lip-sync analyser even with `--mute-audio` and no sound hardware.

## Devin Secrets Needed
- none — fully client-side.
