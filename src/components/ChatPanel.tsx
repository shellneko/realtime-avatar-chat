'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RealtimeClient } from '@/realtime/realtime-client';
import { loadMcpServers, saveMcpServers } from '@/realtime/mcp-store';
import type {
  ApprovalRequest,
  ConnectionState,
  LogEntry,
  McpServerConfig,
  TranscriptEntry,
} from '@/realtime/types';
import McpServerPanel from './McpServerPanel';

const VOICES = [
  'marin',
  'cedar',
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
];

const DEFAULT_INSTRUCTIONS =
  'あなたは日本語で話すフレンドリーな音声アシスタントです。簡潔に会話調で答えてください。';

const inputClass =
  'w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none';

interface ChatPanelProps {
  /** リップシンク音量をアバターへ渡すコールバック */
  onAudioLevel(level: number): void;
}

export default function ChatPanel({ onAudioLevel }: ChatPanelProps) {
  const clientRef = useRef<RealtimeClient | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);

  const [state, setState] = useState<ConnectionState>('idle');
  const [speaking, setSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  // localStorage はクライアント専用 (本コンポーネントは ssr:false で読み込まれる)
  const [servers, setServers] = useState<McpServerConfig[]>(loadMcpServers);
  const [voice, setVoice] = useState('marin');
  const [instructions, setInstructions] = useState(DEFAULT_INSTRUCTIONS);
  const [micEnabled, setMicEnabled] = useState(true);
  const [textInput, setTextInput] = useState('');
  const [showLogs, setShowLogs] = useState(false);

  const connected = state === 'connected';

  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts]);

  const pushLog = useCallback((entry: LogEntry) => {
    setLogs((prev) => [...prev.slice(-99), entry]);
  }, []);

  const upsertTranscript = useCallback((entry: TranscriptEntry) => {
    setTranscripts((prev) => {
      const idx = prev.findIndex((t) => t.id === entry.id);
      if (idx === -1) return [...prev, entry];
      const next = [...prev];
      next[idx] = entry;
      return next;
    });
  }, []);

  const handleServersChange = useCallback(
    (next: McpServerConfig[]) => {
      setServers(next);
      saveMcpServers(next);
      // セッション中の変更は session.update で即反映
      if (connected) clientRef.current?.updateMcpServers(next);
    },
    [connected]
  );

  const start = useCallback(async () => {
    const client = new RealtimeClient({
      onStateChange: setState,
      onSpeakingChange: setSpeaking,
      onUserSpeechChange: setUserSpeaking,
      onAudioLevel,
      onTranscript: upsertTranscript,
      onLog: pushLog,
      onApprovalRequest: (req) => setApprovals((prev) => [...prev, req]),
    });
    clientRef.current = client;
    setTranscripts([]);
    setApprovals([]);
    try {
      await client.start({
        voice,
        instructions: instructions.trim() || DEFAULT_INSTRUCTIONS,
        mcpServers: servers,
      });
    } catch {
      // エラーはログと state=error で報告済み
      clientRef.current = null;
    }
  }, [voice, instructions, servers, onAudioLevel, upsertTranscript, pushLog]);

  const stop = useCallback(() => {
    clientRef.current?.stop();
    clientRef.current = null;
    setApprovals([]);
  }, []);

  useEffect(() => () => clientRef.current?.stop(), []);

  const toggleMic = () => {
    const next = !micEnabled;
    setMicEnabled(next);
    clientRef.current?.setMicEnabled(next);
  };

  const sendText = () => {
    const text = textInput.trim();
    if (!text || !connected) return;
    clientRef.current?.sendText(text);
    upsertTranscript({ id: `text-${Date.now()}`, role: 'user', text, final: true });
    setTextInput('');
  };

  const statusText = () => {
    switch (state) {
      case 'idle':
        return '待機中';
      case 'connecting':
        return '接続中...';
      case 'error':
        return 'エラー (ログを確認してください)';
      case 'connected':
        if (speaking) return 'AI が話しています';
        if (userSpeaking) return '聞き取り中...';
        return '接続中 — 話しかけてください';
    }
  };

  const statusColor = () => {
    if (state === 'error') return 'bg-red-500';
    if (state === 'connected') return speaking ? 'bg-emerald-400' : 'bg-emerald-600';
    if (state === 'connecting') return 'bg-amber-400';
    return 'bg-zinc-600';
  };

  return (
    <div className="flex w-full flex-col gap-3">
      <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="mb-3 flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${statusColor()}`} />
          <span className="text-sm text-zinc-300">{statusText()}</span>
          <div className="ml-auto flex items-center gap-2">
            <select
              className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300"
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              disabled={connected || state === 'connecting'}
              aria-label="音声の選択"
            >
              {VOICES.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            {connected && (
              <button
                type="button"
                onClick={toggleMic}
                className={`rounded-md px-3 py-1.5 text-xs ${
                  micEnabled
                    ? 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'
                    : 'bg-amber-900/60 text-amber-200'
                }`}
              >
                {micEnabled ? 'マイク ON' : 'ミュート中'}
              </button>
            )}
            <button
              type="button"
              onClick={connected ? stop : () => void start()}
              disabled={state === 'connecting'}
              className={`rounded-md px-4 py-1.5 text-sm font-medium disabled:opacity-50 ${
                connected
                  ? 'bg-red-900/70 text-red-100 hover:bg-red-800'
                  : 'bg-emerald-700 text-emerald-50 hover:bg-emerald-600'
              }`}
            >
              {state === 'connecting'
                ? '接続中...'
                : connected
                  ? '会話を終了'
                  : '会話を開始'}
            </button>
          </div>
        </div>

        <details className="mb-1 text-xs text-zinc-500">
          <summary className="cursor-pointer select-none">詳細設定 (instructions)</summary>
          <textarea
            className={`${inputClass} mt-2 h-16 resize-none`}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            disabled={connected || state === 'connecting'}
          />
        </details>
      </section>

      {approvals.length > 0 && (
        <section className="rounded-xl border border-amber-800/60 bg-amber-950/30 p-4">
          <h2 className="mb-2 text-sm font-semibold text-amber-200">
            MCP ツール承認リクエスト
          </h2>
          {approvals.map((a) => (
            <div key={a.id} className="mb-2 rounded-md bg-zinc-950/60 p-2">
              <div className="text-sm text-zinc-200">
                <span className="font-mono text-amber-300">{a.serverLabel}</span>
                {' / '}
                {a.toolName}
              </div>
              <pre className="mt-1 max-h-20 overflow-auto whitespace-pre-wrap break-all text-xs text-zinc-400">
                {a.arguments}
              </pre>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="rounded bg-emerald-700 px-3 py-1 text-xs text-emerald-50 hover:bg-emerald-600"
                  onClick={() => {
                    clientRef.current?.respondToApproval(a.id, true);
                    setApprovals((prev) => prev.filter((x) => x.id !== a.id));
                  }}
                >
                  許可
                </button>
                <button
                  type="button"
                  className="rounded bg-zinc-800 px-3 py-1 text-xs text-zinc-200 hover:bg-zinc-700"
                  onClick={() => {
                    clientRef.current?.respondToApproval(a.id, false);
                    setApprovals((prev) => prev.filter((x) => x.id !== a.id));
                  }}
                >
                  拒否
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="flex h-56 flex-col rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="mb-2 flex-1 space-y-2 overflow-y-auto">
          {transcripts.length === 0 && (
            <p className="text-xs text-zinc-600">
              「会話を開始」を押すとリアルタイム音声対話が始まります。ここに会話の文字起こしが表示されます。
            </p>
          )}
          {transcripts.map((t) => (
            <div
              key={t.id}
              className={`text-sm ${
                t.role === 'user' ? 'text-sky-300' : 'text-zinc-200'
              }`}
            >
              <span className="mr-1 text-xs text-zinc-500">
                {t.role === 'user' ? 'あなた' : 'AI'}
              </span>
              {t.text}
              {!t.final && <span className="text-zinc-600"> …</span>}
            </div>
          ))}
          <div ref={transcriptEndRef} />
        </div>
        <div className="flex gap-2 pt-2">
          <input
            className={inputClass}
            placeholder="テキストで送る (任意)"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && sendText()}
            disabled={!connected}
          />
          <button
            type="button"
            onClick={sendText}
            disabled={!connected || !textInput.trim()}
            className="shrink-0 rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
          >
            送信
          </button>
        </div>
      </section>

      <McpServerPanel
        servers={servers}
        onChange={handleServersChange}
        disabled={state === 'connecting'}
      />

      <button
        type="button"
        onClick={() => setShowLogs((v) => !v)}
        className="text-left text-xs text-zinc-500 hover:text-zinc-400"
      >
        {showLogs ? '▾' : '▸'} イベントログ ({logs.length})
      </button>
      {showLogs && (
        <section className="max-h-40 overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950/60 p-3 font-mono text-[11px] leading-5">
          {logs.map((l, i) => (
            <div
              key={i}
              className={
                l.kind === 'error'
                  ? 'text-red-400'
                  : l.kind === 'mcp'
                    ? 'text-violet-300'
                    : 'text-zinc-400'
              }
            >
              {new Date(l.ts).toLocaleTimeString()} {l.message}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
