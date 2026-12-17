// LEX
// HEADER — WHO / WHAT / WHEN / WHERE / HOW / WHY
// Who: Lex (Codex)
// What: Validate public Agent Lee conversation requests and responses
// When: 2026-12-17, 10:00 CST check-in cycle
// Where: src/ecosystem/agentLeeConversation.ts
// How: Restrict endpoint transport and correlate each turn
// Why: Connect the public surface to the original carrier without exposing credentials
// Engineering Loop Maintained: INVESTIGATE → DIAGNOSE → PLAN → IMPLEMENT → TEST → VALIDATE → REPAIR → RETEST → VERIFY → EVIDENCE → CHECKPOINT → CONTINUE
// LeeWay Standards Upheld: Scoped access, honest availability, zero overwrite

export type ChatMessage = { role: 'user' | 'agent-lee'; text: string };
export const MAX_CHAT_TURNS = 8;

export function publicChatEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !local) || url.username || url.password ||
        url.search || url.hash || url.pathname !== '/public/ask') return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function makeChatRequest(question: string, history: ChatMessage[], sessionId: string, turnId: string) {
  const text = question.trim();
  if (!text || text.length > 4096 || history.length >= MAX_CHAT_TURNS * 2 ||
      history.length % 2 !== 0 || !sessionId || !turnId) return null;
  return { question: text, history, sessionId, turnId };
}

export function readChatAnswer(value: unknown, sessionId: string, turnId: string): string | null {
  if (!value || typeof value !== 'object') return null;
  const result = value as Record<string, unknown>;
  return result.sessionId === sessionId && result.turnId === turnId &&
    typeof result.answer === 'string' && result.answer.trim() ? result.answer.trim() : null;
}
