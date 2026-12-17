// LEX
// HEADER — WHO / WHAT / WHEN / WHERE / HOW / WHY
// Who: Lex (Codex)
// What: Test public conversation transport and turn correlation
// When: 2026-12-17, 10:00 CST check-in cycle
// Where: tests/agentLeeConversation.test.ts
// How: Exercise valid and rejected input without a live provider
// Why: Prevent false chat responses and credential-bearing endpoints
// Engineering Loop Maintained: INVESTIGATE → DIAGNOSE → PLAN → IMPLEMENT → TEST → VALIDATE → REPAIR → RETEST → VERIFY → EVIDENCE → CHECKPOINT → CONTINUE
// LeeWay Standards Upheld: Honest evidence, scoped access

import test from 'node:test';
import assert from 'node:assert/strict';
import { publicChatEndpoint, makeChatRequest, readChatAnswer } from '../src/ecosystem/agentLeeConversation';

test('public endpoint requires safe transport and exact route', () => {
  assert.equal(publicChatEndpoint('https://example.com/public/ask'), 'https://example.com/public/ask');
  for (const value of ['http://example.com/public/ask', 'https://user:pass@example.com/public/ask',
    'https://example.com/ask', 'https://example.com/public/ask?token=x', '']) {
    assert.equal(publicChatEndpoint(value), null);
  }
});

test('requests and answers retain turn correlation', () => {
  assert.deepEqual(makeChatRequest(' hello ', [], 's1', 't1'),
    { question: 'hello', history: [], sessionId: 's1', turnId: 't1' });
  assert.equal(makeChatRequest('', [], 's1', 't1'), null);
  assert.equal(makeChatRequest('hello', [{ role: 'user', text: 'old' }], 's1', 't1'), null);
  assert.equal(readChatAnswer({ answer: 'Hi', sessionId: 's1', turnId: 't2' }, 's1', 't1'), null);
  assert.equal(readChatAnswer({ answer: 'Hi', sessionId: 's1', turnId: 't1' }, 's1', 't1'), 'Hi');
});
