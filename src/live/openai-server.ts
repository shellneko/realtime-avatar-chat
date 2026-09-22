import OpenAI from 'openai';

let client: OpenAI | null = null;

/**
 * サーバ専用の OpenAI クライアント (シングルトン)。
 * OPENAI_API_KEY はサーバ側のみで参照し、ブラウザには一切出さない。
 * 未設定の場合は null を返す (呼び出し側で 500 を返す)。
 */
export function getOpenAIClient(): OpenAI | null {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;
  client ??= new OpenAI({ apiKey });
  return client;
}

/** OpenAI SDK の APIError を統一した JSON エラーレスポンスに変換する */
export function openAIErrorResponse(e: unknown): Response {
  if (e instanceof OpenAI.APIError) {
    return Response.json(
      { error: `OpenAI API error (${e.status}): ${e.message}` },
      { status: 502 }
    );
  }
  return Response.json(
    { error: e instanceof Error ? e.message : String(e) },
    { status: 502 }
  );
}
