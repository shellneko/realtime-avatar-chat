'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LiveClient } from '@/live/live-client';
import { loadMcpServers, saveMcpServers } from '@/live/mcp-store';
import type {
  ConnectionState,
  LogEntry,
  McpApproval,
  McpServerConfig,
  TranscriptEntry,
} from '@/live/types';
import McpServerPanel from './McpServerPanel';

const VOICES = [
  'marin',
  'cedar',
  'gleam',
  'meridian',
  'quartz',
  'ripple',
  'willow',
  'stone',
  'vesper',
  'alloy',
  'ash',
  'ballad',
  'beacon',
  'bossa',
  'cinder',
  'coral',
  'delta',
  'echo',
  'sage',
  'shimmer',
  'tempo',
  'verse',
];

const DEFAULT_INSTRUCTIONS = `あなたは日本語で話すフレンドリーな音声アシスタントです。簡潔に会話調で答えてください。
Delegation policy:
- Backend tools: 登録済みの MCP サーバを使った調査・ツール実行はバックエンドが担います。
- Delegate when: ユーザーが外部情報・最新情報・ドキュメント検索・ツール実行を求めたとき。
- Do not delegate when: 挨拶・雑談・あなたの知識だけで即答できる一般的な質問。
- While delegated work runs: 処理中であることを短くユーザーに伝えてください。`;

const inputClass =
  'w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none';

interface ChatPanelProps {
  /** リップシンク音量をアバターへ渡すコールバック */
  onAudioLevel(level: number): void;
}

/** 保留中の委譲タスク (バックエンドが MCP 承認を要求している状態) */
interface PendingDelegation {
  delegationId: string;
  responseId: string;
  approvals: McpApproval[];
  decisions: Record<string, boolean>;
}

export default function ChatPanel({ onAudioLevel }: ChatPanelProps) {
  const clientRef = useRef<LiveClient | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const serversRef = useRef<McpServerConfig[]>([]);

  const [state, setState] = useState<ConnectionState>('idle');
  const [speaking, setSpeaking] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [delegating, setDelegating] = useState(false);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [pending, setPending] = useState<PendingDelegation | null>(null);
  // localStorage はクライアント専用 (本コンポーネントは ssr:false で読み込まれる)
  const [servers, setServers] = useState<McpServerConfig[]>(loadMcpServers);
  const [voice, setVoice] = useState('marin');
  const [instructions, setInstructions] = useState(DEFAULT_INSTRUCTIONS);
  const [micEnabled, setMicEnabled] = useState(true);
  const [textInput, setTextInput] = useState('');
  const [showLogs, setShowLogs] = useState(false);

  const connected = state === 'connected';

  useEffect(() => {
    serversRef.current = servers;
  }, [servers]);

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

  /** client delegation: バックエンド (Responses API + MCP) で処理して結果を話させる */
  const runDelegation = useCallback(
    async (delegationId: string) => {
      const client = clientRef.current;
      if (!client) return;
      setDelegating(true);
      pushLog({ ts: Date.now(), kind: 'mcp', message: 'バックエンドに委譲されました' });
      client.sendThinking(delegationId, 'バックエンドで処理中です。');
      // delegation.created はユーザー発話の末尾の input_transcript delta より
      // 先に届きうるので、コンテキスト確定を少し待つ
      await new Promise((r) => setTimeout(r, 700));
      try {
        const res = await fetch('/api/live/delegate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            context: client.getTranscriptContext(),
            mcpServers: serversRef.current,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(String(data.error ?? res.status));
        for (const t of data.toolCalls ?? []) {
          pushLog({
            ts: Date.now(),
            kind: 'mcp',
            message: `${t.type} ${t.name} (${t.serverLabel}) → ${t.status}`,
          });
        }
        if (data.status === 'approval_required') {
          setPending({
            delegationId,
            responseId: data.responseId,
            approvals: data.approvals,
            decisions: {},
          });
        } else {
          client.sendCommentary(delegationId, String(data.text ?? '結果なし'));
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        pushLog({ ts: Date.now(), kind: 'error', message: `delegation 失敗: ${msg}` });
        client.sendCommentary(
          delegationId,
          '申し訳ありません、バックエンドの処理に失敗しました。'
        );
      } finally {
        setDelegating(false);
      }
    },
    [pushLog]
  );

  const start = useCallback(async () => {
    const client = new LiveClient({
      onStateChange: setState,
      onSpeakingChange: setSpeaking,
      onUserSpeechChange: setUserSpeaking,
      onAudioLevel,
      onTranscript: upsertTranscript,
      onLog: pushLog,
      onDelegationCreated: (id) => void runDelegation(id),
    });
    clientRef.current = client;
    setTranscripts([]);
    setPending(null);
    try {
      await client.start({ voice, instructions });
    } catch {
      clientRef.current = null;
    }
  }, [voice, instructions, onAudioLevel, upsertTranscript, pushLog, runDelegation]);

  const stop = useCallback(() => {
    clientRef.current?.close();
    clientRef.current = null;
    setPending(null);
  }, []);

  useEffect(
    () => () => {
      clientRef.current?.stop();
    },
    []
  );

  const handleServersChange = useCallback((next: McpServerConfig[]) => {
    setServers(next);
    saveMcpServers(next);
    // client delegation ではサーバ一覧は次回の backend 呼び出しにそのまま使われる
  }, []);

  const toggleMic = () => {
    const next = !micEnabled;
    setMicEnabled(next);
    clientRef.current?.setMicEnabled(next);
  };

  const sendText = () => {
    const text = textInput.trim();
    if (!text || !connected) return;
    clientRef.current?.sendTextAsUser(text);
    setTextInput('');
  };

  /** 保留中の MCP 承認に回答し、バックエンドを継続する */
  const decideApproval = useCallback(
    async (requestId: string, approve: boolean) => {
      if (!pending) return;
      const decisions = { ...pending.decisions, [requestId]: approve };
      const allAnswered = pending.approvals.every((a) => a.requestId in decisions);
      if (!allAnswered) {
        setPending({ ...pending, decisions });
        return;
      }
      const client = clientRef.current;
      const { delegationId, responseId, approvals } = pending;
      setPending(null);
      setDelegating(true);
      try {
        const res = await fetch('/api/live/delegate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            responseId,
            decisions: approvals.map((a) => ({
              requestId: a.requestId,
              approve: decisions[a.requestId],
            })),
            mcpServers: serversRef.current,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(String(data.error ?? res.status));
        if (data.status === 'approval_required') {
          setPending({
            delegationId,
            responseId: data.responseId,
            approvals: data.approvals,
            decisions: {},
          });
        } else {
          client?.sendCommentary(delegationId, String(data.text ?? '結果なし'));
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        pushLog({ ts: Date.now(), kind: 'error', message: `delegation 継続失敗: ${msg}` });
        client?.sendCommentary(delegationId, 'バックエンドの処理に失敗しました。');
      } finally {
        setDelegating(false);
      }
    },
    [pending, pushLog]
  );

  const statusText = () => {
    switch (state) {
      case 'idle':
        return '待機中';
      case 'connecting':
        return '接続中...';
      case 'closing':
        return '終了処理中...';
      case 'error':
        return 'エラー (ログを確認してください)';
      case 'connected':
        if (delegating) return 'バックエンド実行中...';
        if (speaking) return 'AI が話しています';
        if (userSpeaking) return '聞き取り中...';
        return '接続中 — 話しかけてください';
    }
  };

  const statusColor = () => {
    if (state === 'error') return 'bg-red-500';
    if (state === 'connected')
      return speaking || delegating ? 'bg-emerald-400' : 'bg-emerald-600';
    if (state === 'connecting' || state === 'closing') return 'bg-amber-400';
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
              className="max-w-28 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-300"
              value={voice}
              onChange={(e) => setVoice(e.target.value)}
              disabled={connected || state === 'connecting' || state === 'closing'}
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
              disabled={state === 'connecting' || state === 'closing'}
              className={`rounded-md px-4 py-1.5 text-sm font-medium disabled:opacity-50 ${
                connected
                  ? 'bg-red-900/70 text-red-100 hover:bg-red-800'
                  : 'bg-emerald-700 text-emerald-50 hover:bg-emerald-600'
              }`}
            >
              {state === 'connecting'
                ? '接続中...'
                : state === 'closing'
                  ? '終了中...'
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
            disabled={connected || state === 'connecting' || state === 'closing'}
          />
        </details>
      </section>

      {pending && (
        <section className="rounded-xl border border-amber-800/60 bg-amber-950/30 p-4">
          <h2 className="mb-2 text-sm font-semibold text-amber-200">
            MCP ツール承認リクエスト
          </h2>
          {pending.approvals.map((a) => {
            const decided = a.requestId in pending.decisions;
            return (
              <div key={a.requestId} className="mb-2 rounded-md bg-zinc-950/60 p-2">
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
                    disabled={decided}
                    className="rounded bg-emerald-700 px-3 py-1 text-xs text-emerald-50 hover:bg-emerald-600 disabled:opacity-40"
                    onClick={() => void decideApproval(a.requestId, true)}
                  >
                    許可
                  </button>
                  <button
                    type="button"
                    disabled={decided}
                    className="rounded bg-zinc-800 px-3 py-1 text-xs text-zinc-200 hover:bg-zinc-700 disabled:opacity-40"
                    onClick={() => void decideApproval(a.requestId, false)}
                  >
                    拒否
                  </button>
                  {decided && (
                    <span className="self-center text-xs text-zinc-500">回答済み</span>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      <section className="flex h-56 flex-col rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="mb-2 flex-1 space-y-2 overflow-y-auto">
          {transcripts.length === 0 && (
            <p className="text-xs text-zinc-600">
              「会話を開始」を押すと音声対話が始まります。ここに会話の文字起こしが表示されます。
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
            placeholder="テキストで話しかける (委譲のテストは音声入力が必要)"
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            // IME 変換確定の Enter (isComposing) では送信しない
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) sendText();
            }}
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
        disabled={state === 'connecting' || state === 'closing'}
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
