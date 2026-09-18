# realtime-avatar-chat

Next.js web app that displays an interactive Live2D 2D avatar you can talk to in realtime, built on the official **Live2D Cubism SDK for Web** (Cubism 5 SDK r.4) and the **OpenAI Realtime API** (`gpt-realtime-2.1`, speech-to-speech over WebRTC).

## Features

- Renders a Live2D Cubism model (Haru sample) on a WebGL canvas
- Idle motions (auto-looped), eye blink, breathing, physics
- Pointer drag → avatar gaze follows the cursor
- Tap/click on hit areas → plays `TapBody` motions
- Premultiplied-alpha textures, HiDPI-aware canvas sizing
- 音声対話: ボタンを押すと OpenAI Realtime API へ WebRTC 接続し、マイクでそのまま会話できる
- リップシンク: 応答音声の音量を WebAudio Analyser で解析し、アバターの口パクに反映
- 文字起こし表示 (入力音声 + 応答音声の両方)
- MCP: Web UI からリモート MCP サーバ (https URL) を登録すると、Realtime モデルがそのツールを呼び出せる。`mcp_approval` による承認フロー対応

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4
- Live2D Cubism SDK for Web r.4:
  - `public/live2d/live2dcubismcore.min.js` — Cubism Core (loaded as a global script)
  - `src/live2d/framework/` — vendored Cubism Web Framework (TypeScript source)
  - `src/live2d/live2d-app.ts` — app wrapper (`Live2DApp` + `Live2DModel`)
  - `src/components/Live2DAvatar.tsx` — React component hosting the canvas
  - `public/live2d/Resources/<Model>/` — model data (`*.model3.json`, `.moc3`, textures, motions…)
- OpenAI Realtime API:
  - `src/app/api/realtime/session/route.ts` — mints ephemeral client secrets (`POST /v1/realtime/client_secrets`); the API key stays server-side
  - `src/realtime/realtime-client.ts` — browser WebRTC client (mic, `oai-events` data channel, remote-audio analyser for lip sync, MCP lifecycle events)
  - `src/components/ChatPanel.tsx` + `McpServerPanel.tsx` — conversation UI and MCP server management (persisted to localStorage)

## Development

```bash
cp .env.example .env.local   # add your OpenAI API key
npm install
npm run dev                  # http://localhost:3000
npm run build
npm run lint
```

Requires Node 24 (`nvm use 24`). For voice chat the browser needs microphone access (localhost is a secure context, so it just works).

## MCP servers

Register remote MCP servers from the UI (label + `https://` URL + optional bearer token). They are attached to the Realtime session via `session.tools` (`type: "mcp"`), and the OpenAI API calls them directly — so the URL must be publicly reachable (localhost URLs will not work). Example that works out of the box: `https://developers.openai.com/mcp` (OpenAI docs MCP).

## Adding a model

1. Copy the exported model directory (containing `*.model3.json`) to `public/live2d/Resources/<Name>/`.
2. Render it:

```tsx
<Live2DAvatar
  modelDir="/live2d/Resources/<Name>/"
  modelJson="<Name>.model3.json"
/>
```

## License notes

- Cubism Core/Framework are governed by the Live2D licenses in `src/live2d/LICENSE.md` and `public/live2d/CORE-LICENSE.md`. Commercial use may require a Cubism SDK Release License (see those files).
- Bundled sample models (Haru) are Live2D sample materials — replace with your own licensed model for production.
