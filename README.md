# realtime-avatar-chat

Next.js web app that displays an interactive Live2D 2D avatar you can talk to in realtime, built on the official **Live2D Cubism SDK for Web** (Cubism 5 SDK r.4) and the **OpenAI Live API** (`gpt-live-1`, speech-to-speech over WebRTC with client delegation).

## Features

- Renders a Live2D Cubism model (Haru sample) on a WebGL canvas
- Idle motions (auto-looped), eye blink, breathing, physics
- Pointer drag → avatar gaze follows the cursor
- Tap/click on hit areas → plays `TapBody` motions
- Premultiplied-alpha textures, HiDPI-aware canvas sizing
- 音声対話: ボタンを押すと OpenAI Live API (gpt-live-1) へ WebRTC 接続し、マイクでそのまま会話できる (フルデュープレックス: 話している途中で割り込める)
- リップシンク: 応答音声の音量を WebAudio Analyser で解析し、アバターの口パクに反映
- 文字起こし表示 (入力音声 + 応答音声の delta)
- MCP: Web UI からリモート MCP サーバ (https URL) を登録すると、委譲されたバックエンド処理 (Responses API) がそのツールを呼び出せる。`mcp_approval` による承認フロー対応
- client delegation: `session.delegation.created` を受けて `/api/live/delegate` が Responses API + MCP で処理し、結果を `session.commentary.append` でモデルに返す

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4
- Live2D Cubism SDK for Web r.4:
  - `public/live2d/live2dcubismcore.min.js` — Cubism Core (loaded as a global script)
  - `src/live2d/framework/` — vendored Cubism Web Framework (TypeScript source)
  - `src/live2d/live2d-app.ts` — app wrapper (`Live2DApp` + `Live2DModel`)
  - `src/components/Live2DAvatar.tsx` — React component hosting the canvas
  - `public/live2d/Resources/<Model>/` — model data (`*.model3.json`, `.moc3`, textures, motions…)
- OpenAI Live API (GPT-Live), via the official `openai` Node SDK (server-side only):
  - `src/app/api/live/session/route.ts` — `client.live.create()` (`/v1/live/sessions`, unified WebRTC: forwards the browser SDP offer, returns the answer). API key stays server-side
  - `src/app/api/live/delegate/route.ts` — client-delegation backend: `client.responses.create()` with the registered MCP tools, including the `mcp_approval_request` / `mcp_approval_response` flow
  - `src/live/openai-server.ts` — shared SDK client (singleton) + APIError → JSON mapping
  - `src/live/live-client.ts` — browser WebRTC client (mic, `oai-events` data channel, remote-audio analyser for lip sync, transcript/delegation/session events)
  - `src/components/ChatPanel.tsx` + `McpServerPanel.tsx` — conversation UI and MCP server management (persisted to localStorage)

## Development

```bash
cp .env.example .env.local   # add your OpenAI API key
npm install
npm run dev                  # http://localhost:3000
npm run dev:https            # https://localhost:3000 (自己署名証明書を自動生成)
npm run build
npm run lint
```

Requires Node 24 (`nvm use 24`). For voice chat the browser needs microphone access (localhost is a secure context, so it just works).

### HTTPS (ローカル開発)

`npm run dev:https` は `next dev --experimental-https` で起動します。初回は mkcert ベースの証明書を `certificates/` に自動生成します (gitignore 済み)。mkcert の CA がローカルの信頼ストアにインストールされるため `https://localhost:3000` に警告なくアクセスできます。ブラウザが別マシンにある場合は、そのマシン側に mkcert の CA (`~/.local/share/mkcert/rootCA.pem`) をインストールしてください。独自証明書を使う場合は `--experimental-https-key <path>` / `--experimental-https-cert <path>` を指定します。

## MCP servers

Register remote MCP servers from the UI (label + `https://` URL + optional bearer token). The session uses **client delegation**: when the Live model delegates a task, `src/app/api/live/delegate/route.ts` calls the Responses API with the registered servers as `type: "mcp"` tools and returns the result via `session.commentary.append`. MCP servers are called by OpenAI's backend, so URLs must be publicly reachable (localhost URLs will not work). Example that works out of the box: `https://developers.openai.com/mcp` (OpenAI docs MCP). Servers registered with 要承認 produce an approval prompt before the tool runs.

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
