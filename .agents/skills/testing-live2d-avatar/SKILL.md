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

## GPT-Live (realtime voice) specifics — branch devin/1789726521-realtime-voice
- **Text input ≠ user turn**: the テキスト入力 field sends `session.thinking.append` (quiet context), which produces **no `session.input_transcript` events and cannot trigger `session.delegation.created`** — verified across 5 prompts and 3 instruction sets (model replies verbally or goes silent). To exercise delegation/MCP you must feed real audio: generate a spoken WAV via `POST https://api.openai.com/v1/audio/speech` (key from `.env.local`), convert `ffmpeg -i in.mp3 -acodec pcm_s16le -ar 44100 -ac 1 fake_speech.wav`, then relaunch Chrome adding `--use-file-for-fake-audio-capture=/tmp/fake_speech.wav`.
- **WAV loop pitfall**: the capture WAV loops forever; with no trailing silence, VAD never sees turn-end → one continuous utterance → the model listens forever and never delegates/responds (transcript shows the query repeated N times). Fix: append ~4s silence — `ffmpeg -f lavfi -i anullsrc=r=44100:cl=mono -t 4 sil.wav` then concat → clean turn-ends per loop. Emergency fallback if stuck mid-loop: click ミュート — muting forces turn-end and the pending utterance delegates immediately.
- **Delegation is model-driven**: `delegation:{type:'client'}` only *enables* it. The prompting guide wants a `Delegation policy:` block in instructions listing `Backend tools:` + `Delegate to the backend when:` + `Do not delegate when:` — without named capabilities the model may never delegate. Verified working flow: `delegation.created (target=client)` → `バックエンドに委譲されました` → `mcp_list_tools`/`mcp_call ... → completed` → result spoken via commentary.
- **Datachannel snooping**: the `oai-events` RTCDataChannel is reachable via React fiber — walk `__reactFiber*` from a `section` element, find the object whose `.dc` is an open RTCDataChannel, then `dc.addEventListener('message', ...)` records every event type (catches ones the app silently drops). To capture `session.started`'s full resolved config (proves `delegation:{type:'client'}` applied), hook `RTCPeerConnection.prototype.createDataChannel` before clicking 会話を開始.
- **Status poller**: `「AI が話しています」` is analyser-gated (RMS>0.03); rapid screenshots miss it. Sample the status node every ~80-150ms into `window.__sp` and count occurrences — ~9.5s of speaking during a count-to-20 reply is solid lip-sync-path evidence.
- **Japanese text entry**: computer `type` drops all CJK; `xdotool type` drops some. Reliable: `DISPLAY=:0 xdotool key U3053 U3093 ...` (Unicode keysyms, e.g. こんにちは = U3053 U3093 U306B U3061 U306F). Clear field first with `ctrl+a Delete`. ASCII types fine via computer `type`.
- **Testing the >400-char commentary-chunk path**: backend answers are capped ~200-400字 so production sends are single-chunk. To exercise the split: find the LiveClient via React fiber (`window.__lc`), wrap `__lc.dc.send`/`dc.onmessage` to record protocol JSON, then `__lc.sendCommentary(delegationId|null, text)` — chunks go out as `session.commentary.append` with `event_id:'commentary-<delegationId|"session">-<seq>'` (single-chunk sends carry NO event_id). `session.commentary.appended` acks echo the client event_id. `delegation_id:null` is accepted by the server. Caveat: **acked ≠ spoken verbatim** — commentary is guidance the model may paraphrase/skip (synthetic mid-session text was acked but not recited); real delegation answers arriving on their live delegation DO get spoken. The transcript, not the ack log, is the speech proof.
- MCP server registration persists across reloads (localStorage) — but is **origin-scoped**: switching http→https wipes the server list; re-register after any origin change. `認証トークン` field sits where the URL field appears to be — verify each input's `text` attribute in the DOM dump before clicking サーバを追加.
- **dev:https**: `npm run dev:https` serves https://localhost:3000 with a self-signed cert — Chrome needs `--ignore-certificate-errors` ("Not secure" badge is expected). HTTP port is gone when only dev:https runs.

## Devin Secrets Needed
- `.env.local` `OPENAI_API_KEY` — already provisioned for voice runs; needed for /api/live/* and for generating TTS WAV input.
