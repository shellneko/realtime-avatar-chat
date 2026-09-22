import { getOpenAIClient, openAIErrorResponse } from '@/live/openai-server';

const LIVE_MODEL = 'gpt-live-1';

const DEFAULT_INSTRUCTIONS = `あなたは日本語で話すフレンドリーな音声アシスタントです。簡潔に会話調で答えてください。
Delegation policy:
- Backend tools: 登録済みの MCP サーバを使った調査・ツール実行はバックエンドが担います。
- Delegate when: ユーザーが外部情報・最新情報・ドキュメント検索・ツール実行を求めたとき。
- Do not delegate when: 挨拶・雑談・あなたの知識だけで即答できる一般的な質問。
- While delegated work runs: 処理中であることを短くユーザーに伝えてください。`;

/**
 * GPT-Live の WebRTC セッションを作成する。
 * ブラウザから受け取った SDP offer を OpenAI SDK の client.live.create()
 * (/v1/live/sessions) に渡し、SDP answer を返す (unified transport)。
 * API キーはサーバ側のみで使用。delegation は常に client:
 * MCP ツールはアプリ側の /api/live/delegate が Responses API 経由で処理する。
 */
export async function POST(request: Request) {
  const client = getOpenAIClient();
  if (!client) {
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

  try {
    const created = await client.live.create({
      session: {
        model: LIVE_MODEL,
        instructions: body.instructions?.trim() || DEFAULT_INSTRUCTIONS,
        audio: { output: { voice: body.voice ?? 'marin' } },
        delegation: { type: 'client' },
      },
      transport: { type: 'webrtc', sdp: body.sdp },
    });
    return Response.json({
      sessionId: created.session.id,
      sdp: created.transport.sdp,
    });
  } catch (e) {
    return openAIErrorResponse(e);
  }
}
