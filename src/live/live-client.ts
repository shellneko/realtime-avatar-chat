import type {
  LiveClientCallbacks,
  LogEntry,
  StartOptions,
} from './types';

const ROW_GAP_MS = 1500;

interface RowState {
  counter: number;
  user: { id: string; text: string; lastAt: number } | null;
  assistant: { id: string; text: string; lastAt: number } | null;
}

/**
 * GPT-Live (OpenAI Live API) との WebRTC セッションを管理するクライアント。
 * マイク入力・音声再生・oai-events データチャネル・出力音量解析を担当し、
 * client delegation 用に delegation.created を上位へ通知する。
 */
export class LiveClient {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private levelRaf = 0;
  private level = 0;
  private speaking = false;
  private userSpeechTimer: ReturnType<typeof setTimeout> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionId: string | null = null;
  private rows: RowState = { counter: 0, user: null, assistant: null };
  private userRowId = 0;
  private assistantRowId = 0;
  /** delegation コンテキスト用の確定済み行リングバッファ */
  private history: { role: 'user' | 'assistant'; text: string }[] = [];

  constructor(private readonly cb: LiveClientCallbacks) {}

  async start(options: StartOptions): Promise<void> {
    this.cb.onStateChange('connecting');
    try {
      this.micStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });

      const pc = new RTCPeerConnection();
      this.pc = pc;
      for (const track of this.micStream.getAudioTracks()) {
        pc.addTrack(track, this.micStream);
      }

      this.audioEl = document.createElement('audio');
      this.audioEl.autoplay = true;
      pc.addEventListener('track', (e) => {
        const stream = new MediaStream([e.track]);
        if (this.audioEl) this.audioEl.srcObject = stream;
        this.attachAnalyser(stream);
      });
      pc.addEventListener('connectionstatechange', () => {
        if (pc.connectionState === 'failed') {
          this.log('error', 'WebRTC 接続に失敗しました');
          this.cb.onStateChange('error');
          this.cleanup();
        }
      });

      const dc = pc.createDataChannel('oai-events');
      this.dc = dc;
      dc.addEventListener('message', (e) => {
        try {
          this.handleEvent(JSON.parse(e.data as string) as Record<string, unknown>);
        } catch {
          // 非 JSON イベントは無視
        }
      });
      dc.addEventListener('close', () => {
        if (this.pc) {
          // 明示的な session.closed なしに切れた場合
          this.log('info', 'データチャネルが閉じました');
          this.cleanup();
          this.cb.onStateChange('idle');
        }
      });

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await this.waitForIceComplete(pc);

      const sdp = pc.localDescription?.sdp;
      if (!sdp) throw new Error('SDP offer を生成できませんでした');

      const res = await fetch('/api/live/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sdp,
          voice: options.voice,
          instructions: options.instructions,
        }),
      });
      if (!res.ok) {
        throw new Error(`セッション作成に失敗しました (${res.status}): ${await res.text()}`);
      }
      const result = (await res.json()) as {
        sessionId: string;
        sdp: string;
      };
      this.sessionId = result.sessionId;
      await pc.setRemoteDescription({
        type: 'answer',
        sdp: result.sdp,
      });
      // HTTP リクエストでセッション開始済み。session.start は送らない。
    } catch (e) {
      this.log('error', e instanceof Error ? e.message : String(e));
      this.cb.onStateChange('error');
      this.cleanup();
      throw e;
    }
  }

  getSessionId(): string | null {
    return this.sessionId;
  }

  /** 直近の会話文字起こし (delegation のコンテキスト用) */
  getTranscriptContext(): string {
    const parts = this.history
      .slice(-12)
      .map((r) => `${r.role === 'user' ? 'ユーザー' : 'アシスタント'}: ${r.text}`);
    for (const key of ['user', 'assistant'] as const) {
      const row = this.rows[key];
      if (row) {
        parts.push(`${key === 'user' ? 'ユーザー' : 'アシスタント'}: ${row.text}`);
      }
    }
    return parts.join('\n');
  }

  private waitForIceComplete(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pc.removeEventListener('icegatheringstatechange', onState);
        reject(new Error('ICE 候補の収集がタイムアウトしました'));
      }, 10_000);
      const onState = () => {
        if (pc.iceGatheringState !== 'complete') return;
        clearTimeout(timeout);
        pc.removeEventListener('icegatheringstatechange', onState);
        resolve();
      };
      pc.addEventListener('icegatheringstatechange', onState);
      onState();
    });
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

      const nowSpeaking = this.level > 0.03;
      if (nowSpeaking !== this.speaking) {
        this.speaking = nowSpeaking;
        this.cb.onSpeakingChange(nowSpeaking);
      }
      this.levelRaf = requestAnimationFrame(tick);
    };
    this.levelRaf = requestAnimationFrame(tick);
  }

  private send(event: Record<string, unknown>): void {
    if (this.dc?.readyState === 'open') {
      this.dc.send(JSON.stringify(event));
    } else {
      this.log('error', `データチャネル未接続のため送信できません: ${String(event.type)}`);
    }
  }

  /**
   * 委譲された作業の結果をモデルに話させる (client delegation)。
   * commentary.append の content は 500 トークン上限のため、
   * 超過しそうな場合は分割して複数イベントで送る。
   */
  sendCommentary(delegationId: string | null, content: string): void {
    const MAX_CHARS = 400;
    if (content.length <= MAX_CHARS) {
      this.send({
        type: 'session.commentary.append',
        delegation_id: delegationId,
        content,
      });
      return;
    }
    let seq = 0;
    for (let i = 0; i < content.length; i += MAX_CHARS) {
      this.send({
        type: 'session.commentary.append',
        delegation_id: delegationId,
        event_id: `commentary-${delegationId ?? 'session'}-${seq}`,
        content: content.slice(i, i + MAX_CHARS),
      });
      seq += 1;
    }
  }

  /** モデルに話させずコンテキストだけ注入する。 */
  sendThinking(delegationId: string | null, content: string): void {
    this.send({
      type: 'session.thinking.append',
      delegation_id: delegationId,
      content,
    });
  }

  /** テキストで会話に介入する (テスト・マイク無し操作用)。 */
  sendTextAsUser(text: string): void {
    this.sendThinking(null, `ユーザーは「${text}」と言いました。今すぐそれに答えてください。`);
    this.appendDelta('user', `${text}`);
  }

  setMicEnabled(enabled: boolean): void {
    this.micStream?.getAudioTracks().forEach((t) => {
      t.enabled = enabled;
    });
    this.send({ type: enabled ? 'session.input_audio.unmute' : 'session.input_audio.mute' });
  }

  /** 丁寧に終了: session.close を送り session.closed を待つ。 */
  close(): void {
    if (!this.dc || this.dc.readyState !== 'open') {
      this.cleanup();
      this.cb.onStateChange('idle');
      return;
    }
    this.cb.onStateChange('closing');
    this.send({ type: 'session.close' });
    this.closeTimer = setTimeout(() => {
      this.log('info', 'session.closed が来ないため強制終了しました');
      this.cleanup();
      this.cb.onStateChange('idle');
    }, 15_000);
  }

  /** 強制切断 */
  stop(): void {
    this.cleanup();
    this.cb.onStateChange('idle');
    this.cb.onSpeakingChange(false);
    this.cb.onUserSpeechChange(false);
    this.cb.onAudioLevel(0);
  }

  private appendDelta(role: 'user' | 'assistant', delta: string): void {
    const now = Date.now();
    const other = role === 'user' ? 'assistant' : 'user';
    // 話者交代 or 空白時間で前の行を確定
    if (this.rows[other]) {
      this.flushRow(other);
    }
    const row = this.rows[role];
    if (!row || now - row.lastAt > ROW_GAP_MS) {
      if (row) this.flushRow(role);
      const id = `${role}-${role === 'user' ? ++this.userRowId : ++this.assistantRowId}`;
      this.rows[role] = { id, text: delta, lastAt: now };
      this.emitRow(role, false);
    } else {
      row.text += delta;
      row.lastAt = now;
      this.emitRow(role, false);
    }
  }

  private flushRow(role: 'user' | 'assistant'): void {
    if (this.rows[role]) {
      this.emitRow(role, true);
      this.history.push({ role, text: this.rows[role].text });
      if (this.history.length > 40) this.history.shift();
      this.rows[role] = null;
    }
  }

  private emitRow(role: 'user' | 'assistant', final: boolean): void {
    const row = this.rows[role];
    if (!row) return;
    this.cb.onTranscript({
      id: row.id,
      role,
      text: row.text,
      final,
    });
  }

  private handleEvent(event: Record<string, unknown>): void {
    const type = String(event.type ?? '');

    switch (type) {
      case 'session.started': {
        const session = event.session as Record<string, unknown> | undefined;
        this.sessionId = String(session?.id ?? this.sessionId ?? '');
        this.cb.onStateChange('connected');
        this.log('info', `session.started (${this.sessionId})`);
        break;
      }
      case 'session.input_transcript.delta': {
        const delta = String(event.delta ?? '');
        if (delta) {
          this.appendDelta('user', delta);
          this.cb.onUserSpeechChange(true);
          if (this.userSpeechTimer) clearTimeout(this.userSpeechTimer);
          this.userSpeechTimer = setTimeout(
            () => this.cb.onUserSpeechChange(false),
            1500
          );
        }
        break;
      }
      case 'session.output_transcript.delta': {
        const delta = String(event.delta ?? '');
        if (delta) this.appendDelta('assistant', delta);
        break;
      }
      case 'session.delegation.created': {
        const delegation = event.delegation as Record<string, unknown> | undefined;
        const id = String(delegation?.id ?? '');
        const target = String(delegation?.target ?? '');
        this.log('mcp', `delegation.created (target=${target}, id=${id})`);
        if (target === 'client' && id) {
          this.cb.onDelegationCreated(id);
        }
        break;
      }
      case 'session.input_audio.muted':
        this.log('info', 'マイクをミュートしました');
        break;
      case 'session.input_audio.unmuted':
        this.log('info', 'マイクのミュートを解除しました');
        break;
      case 'session.commentary.appended':
        this.log(
          'mcp',
          `commentary を適用しました${event.client_event_id ? ` (${String(event.client_event_id)})` : ''}`
        );
        break;
      case 'session.thinking.appended':
      case 'session.instructions.appended':
        // ack — 詳細ログは省略
        break;
      case 'session.usage_updated':
        break;
      case 'session.updated':
        this.log('info', 'session.updated');
        break;
      case 'session.closed':
        this.log('info', 'session.closed — 会話を終了しました');
        this.flushRow('user');
        this.flushRow('assistant');
        this.cleanup();
        this.cb.onStateChange('idle');
        this.cb.onAudioLevel(0);
        break;
      case 'error':
        this.log('error', `API エラー: ${this.describeError(event)}`);
        break;
      case 'info':
        break;
      default:
        break;
    }
  }

  private describeError(event: Record<string, unknown>): string {
    const err = event.error as Record<string, unknown> | undefined;
    const base = String(err?.message ?? err?.type ?? JSON.stringify(event).slice(0, 300));
    const code = err?.code ? ` [${String(err.code)}]` : '';
    const cid = event.client_event_id ? ` (cmd: ${String(event.client_event_id)})` : '';
    return `${base}${code}${cid}`;
  }

  private log(kind: LogEntry['kind'], message: string): void {
    this.cb.onLog({ ts: Date.now(), kind, message });
  }

  private cleanup(): void {
    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    if (this.userSpeechTimer) {
      clearTimeout(this.userSpeechTimer);
      this.userSpeechTimer = null;
    }
    cancelAnimationFrame(this.levelRaf);
    this.level = 0;
    this.speaking = false;
    this.sessionId = null;
    this.rows = { counter: 0, user: null, assistant: null };
    this.history = [];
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
    this.cb.onSpeakingChange(false);
    this.cb.onUserSpeechChange(false);
  }
}
