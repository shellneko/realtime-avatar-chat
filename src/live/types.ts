/** UI で登録する MCP サーバの設定。localStorage に保存される。 */
export interface McpServerConfig {
  id: string;
  /** MCP サーバ識別子 (server_label) */
  serverLabel: string;
  /** https のリモート MCP サーバ URL (OpenAI 側から到達可能である必要がある) */
  serverUrl: string;
  /** OAuth アクセストークン等。空なら送らない */
  authorization?: string;
  /** 全ツール呼び出しに承認を要求するか */
  requireApproval: 'always' | 'never';
  enabled: boolean;
}

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'closing'
  | 'error';

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  final: boolean;
}

/** バックエンド (Responses API) が返してきた MCP 承認リクエスト */
export interface McpApproval {
  requestId: string;
  serverLabel: string;
  toolName: string;
  arguments: string;
}

export interface LogEntry {
  ts: number;
  kind: 'info' | 'mcp' | 'error';
  message: string;
}

export interface StartOptions {
  voice: string;
  instructions: string;
}

export interface LiveClientCallbacks {
  onStateChange(state: ConnectionState): void;
  onSpeakingChange(speaking: boolean): void;
  onUserSpeechChange(speaking: boolean): void;
  /** 再生中音声の音量 0.0-1.0 (リップシンク入力) */
  onAudioLevel(level: number): void;
  onTranscript(entry: TranscriptEntry): void;
  onLog(entry: LogEntry): void;
  /** Live モデルがバックエンドへ作業を委譲した (delegation.id) */
  onDelegationCreated(delegationId: string): void;
}
