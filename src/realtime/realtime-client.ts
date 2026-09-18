import type {
  ApprovalRequest,
  LogEntry,
  McpServerConfig,
  RealtimeClientCallbacks,
  StartOptions,
} from './types';

const REALTIME_CALLS_URL = 'https://api.openai.com/v1/realtime/calls';

/** MCP サーバ設定を Realtime session の tools 配列に変換する。 */
export function buildMcpTools(servers: McpServerConfig[]) {
  return servers
    .filter((s) => s.enabled && s.serverUrl)
    .map((s) => ({
      type: 'mcp' as const,
      server_label: s.serverLabel,
      server_url: s.serverUrl,
      ...(s.authorization ? { authorization: s.authorization } : {}),
      require_approval: s.requireApproval,
    }));
}

/**
 * OpenAI Realtime API との WebRTC セッションを管理するクライアント。
 * マイク入力とリモート音声再生、データチャネル上のイベント送受信、
 * リップシンク用の出力音量解析を担当する。
 */
export class RealtimeClient {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private levelRaf = 0;
  private level = 0;
  private assistantBuffers = new Map<string, string>();
  private approvalsSeen = new Set<string>();

  constructor(private readonly cb: RealtimeClientCallbacks) {}

  async start(options: StartOptions): Promise<void> {
    this.cb.onStateChange('connecting');
    try {
      const tokenRes = await fetch('/api/realtime/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          voice: options.voice,
          instructions: options.instructions,
          mcpServers: options.mcpServers,
        }),
      });
      if (!tokenRes.ok) {
        const body = await tokenRes.text();
        throw new Error(`セッション作成に失敗しました (${tokenRes.status}): ${body}`);
      }
      const { client_secret } = (await tokenRes.json()) as {
        client_secret: string;
      };

      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });

      const pc = new RTCPeerConnection();
      this.pc = pc;
      pc.addTrack(this.micStream.getTracks()[0]);

      this.audioEl = document.createElement('audio');
      this.audioEl.autoplay = true;
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (this.audioEl) this.audioEl.srcObject = stream;
        this.attachAnalyser(stream);
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          this.cb.onStateChange('error');
        }
      };

      const dc = pc.createDataChannel('oai-events');
      this.dc = dc;
      dc.addEventListener('message', (e) => {
        try {
          this.handleEvent(JSON.parse(e.data as string) as Record<string, unknown>);
        } catch {
          // 非 JSON イベントは無視
        }
      });
      dc.addEventListener('open', () => {
        this.cb.onStateChange('connected');
        this.log('info', 'Realtime セッションに接続しました');
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpRes = await fetch(REALTIME_CALLS_URL, {
        method: 'POST',
        body: offer.sdp,
        headers: {
          Authorization: `Bearer ${client_secret}`,
          'Content-Type': 'application/sdp',
        },
      });
      if (!sdpRes.ok) {
        throw new Error(`Realtime 接続に失敗しました (${sdpRes.status}): ${await sdpRes.text()}`);
      }
      await pc.setRemoteDescription({
        type: 'answer',
        sdp: await sdpRes.text(),
      });
    } catch (e) {
      this.cb.onLog({
        ts: Date.now(),
        kind: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
      this.cb.onStateChange('error');
      this.cleanup();
      throw e;
    }
  }

  private attachAnalyser(stream: MediaStream): void {
    this.audioCtx = new AudioContext();
    const source = this.audioCtx.createMediaStreamSource(stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    source.connect(this.analyser);

    const buf = new Float32Array(this.analyser.fftSize);
    const tick = () => {
      if (!this.analyser) return;
      this.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const target = Math.min(1, rms * 9);
      this.level += (target - this.level) * 0.4;
      this.cb.onAudioLevel(this.level);
      this.levelRaf = requestAnimationFrame(tick);
    };
    this.levelRaf = requestAnimationFrame(tick);
  }

  private send(event: Record<string, unknown>): void {
    if (this.dc?.readyState === 'open') {
      this.dc.send(JSON.stringify(event));
    }
  }

  /** セッション中の MCP サーバ一覧を更新する (tools を全置換)。 */
  updateMcpServers(servers: McpServerConfig[]): void {
    this.send({
      type: 'session.update',
      session: {
        type: 'realtime',
        tools: buildMcpTools(servers),
      },
    });
    this.log('info', `MCP サーバ設定を更新しました (${servers.filter((s) => s.enabled).length} 件)`);
  }

  /** MCP ツール呼び出しの承認/拒否を返す。 */
  respondToApproval(requestId: string, approve: boolean): void {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'mcp_approval_response',
        approval_request_id: requestId,
        approve,
      },
    });
  }

  /** テキストメッセージを送って応答を生成させる (音声と同じ応答経路)。 */
  sendText(text: string): void {
    this.send({
      type: 'conversation.item.create',
      item: {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text }],
      },
    });
    this.send({ type: 'response.create' });
  }

  setMicEnabled(enabled: boolean): void {
    this.micStream?.getAudioTracks().forEach((t) => {
      t.enabled = enabled;
    });
  }

  private handleEvent(event: Record<string, unknown>): void {
    const type = String(event.type ?? '');

    // 承認リクエストは複数のイベント種別で届き得るため item.type を横断的に見る
    const item = event.item as Record<string, unknown> | undefined;
    if (item?.type === 'mcp_approval_request') {
      const id = String(item.id ?? '');
      if (id && !this.approvalsSeen.has(id)) {
        this.approvalsSeen.add(id);
        const req: ApprovalRequest = {
          id,
          serverLabel: String(item.server_label ?? ''),
          toolName: String(item.name ?? ''),
          arguments: String(item.arguments ?? ''),
        };
        this.cb.onApprovalRequest(req);
      }
    }

    switch (type) {
      case 'session.created':
        this.log('info', 'session.created');
        break;
      case 'session.updated':
        this.log('info', 'session.updated');
        break;
      case 'input_audio_buffer.speech_started':
        this.cb.onUserSpeechChange(true);
        break;
      case 'input_audio_buffer.speech_stopped':
        this.cb.onUserSpeechChange(false);
        break;
      case 'output_audio_buffer.started':
        this.cb.onSpeakingChange(true);
        break;
      case 'output_audio_buffer.stopped':
        this.cb.onSpeakingChange(false);
        this.cb.onAudioLevel(0);
        break;
      case 'conversation.item.input_audio_transcription.completed': {
        const transcript = String(event.transcript ?? '');
        if (transcript) {
          this.cb.onTranscript({
            id: String(event.item_id ?? `user-${Date.now()}`),
            role: 'user',
            text: transcript,
            final: true,
          });
        }
        break;
      }
      case 'conversation.item.input_audio_transcription.failed':
        this.log('error', '入力音声の文字起こしに失敗しました');
        break;
      case 'response.output_audio_transcript.delta': {
        const responseId = String(event.response_id ?? '');
        const delta = String(event.delta ?? '');
        const text = (this.assistantBuffers.get(responseId) ?? '') + delta;
        this.assistantBuffers.set(responseId, text);
        this.cb.onTranscript({
          id: responseId,
          role: 'assistant',
          text,
          final: false,
        });
        break;
      }
      case 'response.output_audio_transcript.done': {
        const responseId = String(event.response_id ?? '');
        const text = String(event.transcript ?? this.assistantBuffers.get(responseId) ?? '');
        this.assistantBuffers.delete(responseId);
        if (text) {
          this.cb.onTranscript({ id: responseId, role: 'assistant', text, final: true });
        }
        break;
      }
      case 'mcp_list_tools.in_progress':
        this.log('mcp', 'MCP ツール一覧を取得中...');
        break;
      case 'mcp_list_tools.completed':
        this.log('mcp', 'MCP ツール一覧の取得が完了しました');
        break;
      case 'mcp_list_tools.failed':
        this.log('error', `MCP ツール一覧の取得に失敗しました: ${this.describeError(event)}`);
        break;
      case 'response.mcp_call.in_progress':
        this.log('mcp', 'MCP ツールを実行中...');
        break;
      case 'response.mcp_call_arguments.done':
        this.log('mcp', `MCP 呼び出し引数: ${String(event.arguments ?? '').slice(0, 200)}`);
        break;
      case 'response.mcp_call.failed':
        this.log('error', `MCP ツール実行に失敗しました: ${this.describeError(event)}`);
        break;
      case 'response.output_item.done': {
        const outItem = event.item as Record<string, unknown> | undefined;
        if (outItem?.type === 'mcp_call') {
          const name = outItem.name ?? '?';
          const status = outItem.error ? '失敗' : '成功';
          this.log('mcp', `MCP ツール ${String(name)} (${String(outItem.server_label ?? '')}) → ${status}`);
        }
        if (outItem?.type === 'mcp_list_tools') {
          const tools = outItem.tools as { name?: string }[] | undefined;
          const names = tools?.map((t) => t.name).join(', ') ?? '';
          this.log('mcp', `利用可能なツール: ${names}`);
        }
        break;
      }
      case 'error':
        this.log('error', `API エラー: ${this.describeError(event)}`);
        break;
      default:
        break;
    }
  }

  private describeError(event: Record<string, unknown>): string {
    const err = event.error as Record<string, unknown> | undefined;
    return String(err?.message ?? err?.type ?? JSON.stringify(event).slice(0, 300));
  }

  private log(kind: LogEntry['kind'], message: string): void {
    this.cb.onLog({ ts: Date.now(), kind, message });
  }

  stop(): void {
    this.cleanup();
    this.cb.onStateChange('idle');
    this.cb.onSpeakingChange(false);
    this.cb.onUserSpeechChange(false);
    this.cb.onAudioLevel(0);
  }

  private cleanup(): void {
    cancelAnimationFrame(this.levelRaf);
    this.level = 0;
    this.assistantBuffers.clear();
    this.approvalsSeen.clear();
    this.dc?.close();
    this.dc = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
      this.analyser = null;
    }
    this.pc?.close();
    this.pc = null;
  }
}
