const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';
const DEFAULT_BACKEND_MODEL = 'gpt-5.6-terra';

const BACKEND_INSTRUCTIONS = `あなたは音声アシスタントのバックエンドです。
会話の文字起こしからユーザーの最新の依頼を推定し、必要に応じてMCPツールを使って調査・実行してください。
結果は音声で読み上げられるため、簡潔な日本語の口語体で返してください。
ツールの生の出力やJSONはそのまま返さず、要点だけを伝えてください。
依頼が不明確な場合は、何を確認すべきかを短く述べてください。`;

interface McpServerInput {
  serverLabel?: string;
  serverUrl?: string;
  authorization?: string;
  requireApproval?: 'always' | 'never';
  enabled?: boolean;
}

interface ApprovalDecision {
  requestId: string;
  approve: boolean;
}

interface ResponsesOutputItem {
  type?: string;
  id?: string;
  status?: string;
  name?: string;
  server_label?: string;
  arguments?: string;
  error?: { message?: string } | null;
  content?: { type?: string; text?: string }[];
}

interface ResponsesPayload {
  id?: string;
  status?: string;
  output?: ResponsesOutputItem[];
  error?: { message?: string };
  incomplete_details?: { reason?: string };
}

function buildMcpTools(servers: McpServerInput[]) {
  return (servers ?? [])
    .filter((s) => s.enabled !== false && typeof s.serverUrl === 'string' && s.serverUrl)
    .map((s) => ({
      type: 'mcp',
      server_label: String(s.serverLabel ?? ''),
      server_url: s.serverUrl as string,
      ...(s.authorization ? { authorization: s.authorization } : {}),
      require_approval: s.requireApproval ?? 'never',
    }));
}

function summarize(data: ResponsesPayload) {
  const output = data.output ?? [];
  const approvals = output
    .filter((i) => i.type === 'mcp_approval_request')
    .map((i) => ({
      requestId: String(i.id ?? ''),
      serverLabel: String(i.server_label ?? ''),
      toolName: String(i.name ?? ''),
      arguments: String(i.arguments ?? ''),
    }));
  const toolCalls = output
    .filter((i) => i.type === 'mcp_call' || i.type === 'mcp_list_tools')
    .map((i) => ({
      type: String(i.type),
      name: String(i.name ?? i.type),
      serverLabel: String(i.server_label ?? ''),
      status: i.error ? 'failed' : String(i.status ?? 'completed'),
    }));
  const text = output
    .filter((i) => i.type === 'message')
    .flatMap((i) => i.content ?? [])
    .filter((c) => c.type === 'output_text')
    .map((c) => c.text ?? '')
    .join('');
  return { approvals, toolCalls, text };
}

async function callResponses(apiKey: string, payload: Record<string, unknown>) {
  const res = await fetch(OPENAI_RESPONSES_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Responses API error (${res.status}): ${detail}`);
  }
  return (await res.json()) as ResponsesPayload;
}

/**
 * GPT-Live の client delegation バックエンド。
 * 会話コンテキスト + 登録済み MCP サーバを Responses API に渡して結果を返す。
 * 承認が必要な場合は approval_required と承認リクエスト一覧を返し、
 * クライアントが承認/拒否を決めて decisions 付きで再度呼ぶ。
 */
export async function POST(request: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: 'OPENAI_API_KEY が設定されていません' },
      { status: 500 }
    );
  }

  let body: {
    context?: string;
    responseId?: string;
    decisions?: ApprovalDecision[];
    backendModel?: string;
    mcpServers?: McpServerInput[];
  };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const model = body.backendModel || DEFAULT_BACKEND_MODEL;
  const tools = buildMcpTools(body.mcpServers ?? []);

  try {
    let data: ResponsesPayload;
    if (body.responseId && body.decisions) {
      data = await callResponses(apiKey, {
        model,
        previous_response_id: body.responseId,
        input: body.decisions.map((d) => ({
          type: 'mcp_approval_response',
          approval_request_id: d.requestId,
          approve: d.approve,
        })),
      });
    } else {
      const context = (body.context ?? '').trim();
      if (!context) {
        return Response.json(
          { error: 'context is required' },
          { status: 400 }
        );
      }
      data = await callResponses(apiKey, {
        model,
        instructions: BACKEND_INSTRUCTIONS,
        input: `以下は音声会話の直近の文字起こしです。\n\n${context}\n\nユーザーの最新の依頼に対応してください。`,
        tools,
        tool_choice: 'auto',
        store: true,
      });
    }

    const { approvals, toolCalls, text } = summarize(data);
    if (approvals.length > 0) {
      return Response.json({
        status: 'approval_required',
        responseId: data.id,
        approvals,
        toolCalls,
      });
    }
    const note =
      data.status === 'incomplete'
        ? `(incomplete: ${data.incomplete_details?.reason ?? 'unknown'})`
        : '';
    return Response.json({
      status: 'done',
      responseId: data.id,
      text: text || note || '結果なし',
      toolCalls,
    });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: 502 }
    );
  }
}
