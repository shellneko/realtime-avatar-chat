import Live2DAvatar from '@/components/Live2DAvatar';
import { LIVE2D_RESOURCES_PATH } from '@/live2d/live2d-app';

export default function Home() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 text-zinc-100">
      <main className="flex w-full max-w-2xl flex-col items-center gap-6 px-6 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">
          Live2D Avatar
        </h1>
        <p className="text-sm text-zinc-400">
          Cubism SDK for Web + Next.js — ドラッグで目線追従、タップでモーション再生
        </p>
        <div className="aspect-square w-full max-w-md overflow-hidden rounded-2xl border border-zinc-800 bg-gradient-to-b from-zinc-900 to-zinc-950">
          <Live2DAvatar
            modelDir={`${LIVE2D_RESOURCES_PATH}Haru/`}
            modelJson="Haru.model3.json"
            className="h-full w-full"
          />
        </div>
      </main>
    </div>
  );
}
