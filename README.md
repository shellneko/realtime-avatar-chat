# realtime-avatar-chat

Next.js web app that displays an interactive Live2D 2D avatar, built on the official **Live2D Cubism SDK for Web** (Cubism 5 SDK r.4).

## Features

- Renders a Live2D Cubism model (Haru sample) on a WebGL canvas
- Idle motions (auto-looped), eye blink, breathing, physics
- Pointer drag → avatar gaze follows the cursor
- Tap/click on hit areas → plays `TapBody` motions
- Premultiplied-alpha textures, HiDPI-aware canvas sizing

## Stack

- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4
- Live2D Cubism SDK for Web r.4:
  - `public/live2d/live2dcubismcore.min.js` — Cubism Core (loaded as a global script)
  - `src/live2d/framework/` — vendored Cubism Web Framework (TypeScript source)
  - `src/live2d/live2d-app.ts` — app wrapper (`Live2DApp` + `Live2DModel`)
  - `src/components/Live2DAvatar.tsx` — React component hosting the canvas
  - `public/live2d/Resources/<Model>/` — model data (`*.model3.json`, `.moc3`, textures, motions…)

## Development

```bash
npm install
npm run dev   # http://localhost:3000
npm run build
npm run lint
```

Requires Node 24 (`nvm use 24`).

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
