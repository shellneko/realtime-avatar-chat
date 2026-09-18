'use client';

import { useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import Live2DAvatar, {
  type Live2DAvatarHandle,
} from '@/components/Live2DAvatar';
import { LIVE2D_RESOURCES_PATH } from '@/live2d/live2d-app';

// localStorage を読むため SSR しない
const ChatPanel = dynamic(() => import('@/components/ChatPanel'), {
  ssr: false,
});

export default function Home() {
  const avatarRef = useRef<Live2DAvatarHandle>(null);

  const handleAudioLevel = useCallback((level: number) => {
    avatarRef.current?.setLipSync(level);
  }, []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-10">
        <header>
          <h1 className="text-2xl font-semibold tracking-tight">
            Realtime Avatar Chat
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Live2D アバター × OpenAI Realtime API (gpt-realtime) —
            ボタンを押すと音声対話が始まり、返答に合わせて口が動きます。
          </p>
        </header>
        <div className="flex flex-col gap-6 md:flex-row">
          <div className="w-full shrink-0 md:w-80">
            <div className="sticky top-6 aspect-square w-full overflow-hidden rounded-2xl border border-zinc-800 bg-gradient-to-b from-zinc-900 to-zinc-950">
              <Live2DAvatar
                ref={avatarRef}
                modelDir={`${LIVE2D_RESOURCES_PATH}Haru/`}
                modelJson="Haru.model3.json"
                className="h-full w-full"
              />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <ChatPanel onAudioLevel={handleAudioLevel} />
          </div>
        </div>
      </main>
    </div>
  );
}
