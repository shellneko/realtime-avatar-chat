'use client';

import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Live2DApp } from '@/live2d/live2d-app';

export interface Live2DAvatarProps {
  /** /live2d/Resources 以下のモデルディレクトリ名 */
  modelDir: string;
  /** model3.json のファイル名 */
  modelJson: string;
  className?: string;
  ref?: React.Ref<Live2DAvatarHandle>;
}

export interface Live2DAvatarHandle {
  /** リップシンク音量 0.0-1.0 をセットする */
  setLipSync(value: number): void;
}

type LoadState = 'loading' | 'ready' | 'error';

export default function Live2DAvatar({
  modelDir,
  modelJson,
  className,
  ref,
}: Live2DAvatarProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const appRef = useRef<Live2DApp | null>(null);
  const dragRef = useRef({ active: false, moved: false });
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState<string | null>(null);

  useImperativeHandle(ref, () => ({
    setLipSync(value: number) {
      appRef.current?.setLipSync(value);
    },
  }));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const app = new Live2DApp(canvas);
    appRef.current = app;
    let cancelled = false;

    app
      .initialize(modelDir, modelJson)
      .then(() => {
        if (cancelled) return;
        app.start();
        setState('ready');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        console.error(e);
        setError(e instanceof Error ? e.message : String(e));
        setState('error');
      });

    const observer = new ResizeObserver(() => app.resize());
    observer.observe(canvas);

    return () => {
      cancelled = true;
      observer.disconnect();
      app.dispose();
      appRef.current = null;
    };
  }, [modelDir, modelJson]);

  const toLocal = (e: React.PointerEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { active: true, moved: false };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active) return;
    dragRef.current.moved = true;
    const { x, y } = toLocal(e);
    appRef.current?.onDrag(x, y);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = toLocal(e);
    const app = appRef.current;
    app?.onDrag(0, 0);
    if (!dragRef.current.moved) {
      app?.onTap(x, y);
    }
    dragRef.current = { active: false, moved: false };
  };

  return (
    <div className={`relative ${className ?? ''}`}>
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />
      {state === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-zinc-400">
          Loading model...
        </div>
      )}
      {state === 'error' && (
        <div className="absolute inset-0 flex items-center justify-center px-4 text-center text-sm text-red-400">
          Failed to load Live2D model: {error}
        </div>
      )}
    </div>
  );
}
