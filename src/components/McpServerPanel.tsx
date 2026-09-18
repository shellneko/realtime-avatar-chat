'use client';

import { useState } from 'react';
import type { McpServerConfig } from '@/realtime/types';

interface McpServerPanelProps {
  servers: McpServerConfig[];
  onChange(servers: McpServerConfig[]): void;
  disabled?: boolean;
}

const inputClass =
  'w-full rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1.5 text-sm text-zinc-100 placeholder-zinc-500 focus:border-zinc-500 focus:outline-none';

/** MCP サーバの登録・編集パネル。URL は OpenAI 側から到達可能な https が必要。 */
export default function McpServerPanel({
  servers,
  onChange,
  disabled,
}: McpServerPanelProps) {
  const [label, setLabel] = useState('');
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [approval, setApproval] = useState<'always' | 'never'>('never');
  const [error, setError] = useState<string | null>(null);

  const addServer = () => {
    setError(null);
    const serverLabel = label.trim();
    const serverUrl = url.trim();
    if (!serverLabel || !/^[a-zA-Z0-9_-]+$/.test(serverLabel)) {
      setError('ラベルは英数字・ハイフン・アンダースコアのみ使えます');
      return;
    }
    if (!/^https:\/\//.test(serverUrl)) {
      setError('URL は https:// で始まる必要があります (OpenAI 側から到達できるリモート URL)');
      return;
    }
    if (servers.some((s) => s.serverLabel === serverLabel)) {
      setError('同じラベルのサーバが既に登録されています');
      return;
    }
    onChange([
      ...servers,
      {
        id: crypto.randomUUID(),
        serverLabel,
        serverUrl,
        authorization: token.trim() || undefined,
        requireApproval: approval,
        enabled: true,
      },
    ]);
    setLabel('');
    setUrl('');
    setToken('');
    setApproval('never');
  };

  const toggle = (id: string) =>
    onChange(
      servers.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s))
    );

  const remove = (id: string) => onChange(servers.filter((s) => s.id !== id));

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
      <h2 className="mb-3 text-sm font-semibold text-zinc-200">
        MCP サーバ
      </h2>

      {servers.length === 0 && (
        <p className="mb-3 text-xs text-zinc-500">
          登録されたサーバはありません。https URL のリモート MCP サーバを登録すると、音声対話中にモデルがそのツールを使えます。
        </p>
      )}

      <ul className="mb-3 space-y-2">
        {servers.map((s) => (
          <li
            key={s.id}
            className="flex items-center gap-2 rounded-md border border-zinc-800 bg-zinc-950/60 px-2 py-1.5"
          >
            <input
              type="checkbox"
              checked={s.enabled}
              onChange={() => toggle(s.id)}
              className="accent-emerald-500"
              aria-label={`${s.serverLabel} を有効化`}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm text-zinc-200">
                {s.serverLabel}
              </div>
              <div className="truncate text-xs text-zinc-500">{s.serverUrl}</div>
            </div>
            <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-400">
              {s.requireApproval === 'always' ? '要承認' : '自動'}
            </span>
            <button
              type="button"
              onClick={() => remove(s.id)}
              className="shrink-0 rounded px-1.5 py-0.5 text-xs text-zinc-500 hover:text-red-400"
              aria-label={`${s.serverLabel} を削除`}
            >
              ✕
            </button>
          </li>
        ))}
      </ul>

      <div className="space-y-2">
        <div className="flex gap-2">
          <input
            className={inputClass}
            placeholder="ラベル (例: openai_docs)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            disabled={disabled}
          />
          <select
            className={`${inputClass} w-28`}
            value={approval}
            onChange={(e) =>
              setApproval(e.target.value as 'always' | 'never')
            }
            disabled={disabled}
          >
            <option value="never">自動実行</option>
            <option value="always">要承認</option>
          </select>
        </div>
        <input
          className={inputClass}
          placeholder="サーバ URL (例: https://developers.openai.com/mcp)"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={disabled}
        />
        <input
          className={inputClass}
          type="password"
          placeholder="認証トークン (任意)"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          disabled={disabled}
        />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <button
          type="button"
          onClick={addServer}
          disabled={disabled || !label.trim() || !url.trim()}
          className="w-full rounded-md bg-zinc-800 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          サーバを追加
        </button>
      </div>
    </section>
  );
}
