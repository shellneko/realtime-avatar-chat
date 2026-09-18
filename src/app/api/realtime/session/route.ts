const OPENAI_CLIENT_SECRETS_URL =
  'https://api.openai.com/v1/realtime/client_secrets';
const REALTIME_MODEL = 'gpt-realtime-2.1';

interface McpServerInput {
  serverLabel?: string;
  serverUrl?: string;
  authorization?: string;
  requireApproval?: 'always' | 'never';
  enabled?: boolean;
}

/**
 * エフェメラルトークンを発行する。
 * ブラウザはこのトークンで /v1/realtime/calls に WebRTC 接続する。
 * API キーはサーバ側のみで使用し、クライアントには返さない。
 */
export async function POST(request: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'OPENAI_API_KEY が設定されていません (.env.local に設定してください)' },
      { status: 500 }
    );
  }

  let body: {
    voice?: string;
    instructions?: string;
    mcpServers?: McpServerInput[];
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const tools = (body.mcpServers ?? [])
    .filter((s) => s.enabled && typeof s.serverUrl === 'string' && s.serverUrl)
    .map((s) => ({
      type: 'mcp',
      server_label: String(s.serverLabel ?? ''),
      server_url: s.serverUrl as string,
      ...(s.authorization ? { authorization: s.authorization } : {}),
      require_approval: s.requireApproval ?? 'never',
    }));

  const session = {
    type: 'realtime',
    model: REALTIME_MODEL,
    instructions:
      body.instructions ??
      'あなたは日本語で話すフレンドリーな音声アシスタントです。簡潔に会話調で答えてください。',
    audio: {
      input: {
        transcription: { model: 'gpt-4o-transcribe' },
        turn_detection: { type: 'semantic_vad' },
        noise_reduction: { type: 'near_field' },
      },
      output: {
        voice: body.voice ?? 'marin',
      },
    },
    tools,
    tool_choice: 'auto',
  };

  const res = await fetch(OPENAI_CLIENT_SECRETS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ session }),
  });

  if (!res.ok) {
    const detail = await res.text();
    return Response.json(
      { error: `OpenAI API error (${res.status}): ${detail}` },
      { status: 502 }
    );
  }

  const data = (await res.json()) as { value: string; expires_at?: number };
  return Response.json({
    client_secret: data.value,
    expires_at: data.expires_at,
  });
}
