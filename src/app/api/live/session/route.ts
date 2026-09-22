const OPENAI_LIVE_SESSIONS_URL = 'https://api.openai.com/v1/live/sessions';
const LIVE_MODEL = 'gpt-live-1';

const DEFAULT_INSTRUCTIONS = `あなたは日本語で話すフレンドリーな音声アシスタントです。簡潔に会話調で答えてください。
Delegation policy:
- Backend tools: 登録済みの MCP サーバを使った調査・ツール実行はバックエンドが担います。
- Delegate when: ユーザーが外部情報・最新情報・ドキュメント検索・ツール実行を求めたとき。
- Do not delegate when: 挨拶・雑談・あなたの知識だけで即答できる一般的な質問。
- While delegated work runs: 処理中であることを短くユーザーに伝えてください。`;

/**
 * GPT-Live の WebRTC セッションを作成する。
 * ブラウザから受け取った SDP offer をそのまま /v1/live/sessions に渡し、
 * SDP answer を返す (unified transport)。API キーはサーバ側のみで使用。
 * delegation は常に client: MCP ツールはアプリ側の /api/live/delegate が
 * Responses API 経由で処理する。
 */
export async function POST(request: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'OPENAI_API_KEY が設定されていません (.env.local に設定してください)' },
      { status: 500 }
    );
  }

  let body: { sdp?: string; voice?: string; instructions?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  if (typeof body.sdp !== 'string' || !body.sdp.trim()) {
    return Response.json({ error: 'sdp is required' }, { status: 400 });
  }

  const res = await fetch(OPENAI_LIVE_SESSIONS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      session: {
        model: LIVE_MODEL,
        instructions: body.instructions?.trim() || DEFAULT_INSTRUCTIONS,
        audio: { output: { voice: body.voice ?? 'marin' } },
        delegation: { type: 'client' },
      },
      transport: { type: 'webrtc', sdp: body.sdp },
    }),
  });

  if (!res.ok) {
    const detail = await res.text();
    return Response.json(
      { error: `OpenAI API error (${res.status}): ${detail}` },
      { status: 502 }
    );
  }

  const data = (await res.json()) as {
    session: { id: string };
    transport: { type: string; sdp: string };
  };
  return Response.json({ sessionId: data.session.id, sdp: data.transport.sdp });
}
