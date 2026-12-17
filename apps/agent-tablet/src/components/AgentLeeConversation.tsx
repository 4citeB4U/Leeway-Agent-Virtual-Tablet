// LEX
// HEADER — WHO / WHAT / WHEN / WHERE / HOW / WHY
// Who: Lex (Codex)
// What: Offer text and explicitly activated browser speech for Agent Lee
// When: 2026-12-17, 10:00 CST check-in cycle
// Where: Agent Lee public conversation surface
// How: Call the configured original carrier with per-conversation correlation
// Why: Give website visitors and tablet users a shared service destination
// Engineering Loop Maintained: INVESTIGATE → DIAGNOSE → PLAN → IMPLEMENT → TEST → VALIDATE → REPAIR → RETEST → VERIFY → EVIDENCE → CHECKPOINT → CONTINUE
// LeeWay Standards Upheld: Scoped access, explicit microphone consent, zero overwrite

import React, { useEffect, useRef, useState } from 'react';
import { ChatMessage, makeChatRequest, publicChatEndpoint, readChatAnswer } from '../ecosystem/agentLeeConversation';

type RecognitionEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type BrowserRecognition = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
type RecognitionWindow = Window & {
  SpeechRecognition?: new () => BrowserRecognition;
  webkitSpeechRecognition?: new () => BrowserRecognition;
};

export function AgentLeeConversation() {
  const endpoint = publicChatEndpoint((import.meta as ImportMeta & { env: Record<string, unknown> }).env.VITE_LEEWAY_AGENT_LEE_PUBLIC_CHAT_URL);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const session = useRef('');
  const request = useRef<AbortController | null>(null);
  const recognition = useRef<BrowserRecognition | null>(null);

  useEffect(() => () => {
    request.current?.abort();
    recognition.current?.stop();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }, []);

  function close() {
    recognition.current?.stop();
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setOpen(false);
  }

  function newConversation() {
    request.current?.abort();
    request.current = null;
    session.current = '';
    setMessages([]);
    setDraft('');
    setStatus('');
    setBusy(false);
  }

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (!endpoint || busy) return;
    session.current ||= crypto.randomUUID();
    const turnId = crypto.randomUUID();
    const body = makeChatRequest(draft, messages, session.current, turnId);
    if (!body) {
      setStatus('Start a new conversation if this one has reached its turn limit.');
      return;
    }
    recognition.current?.stop();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 60000);
    setBusy(true);
    setStatus('Waiting for Agent Lee…');
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        credentials: 'omit', redirect: 'error', signal: controller.signal,
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error('unavailable');
      const answer = readChatAnswer(await response.json(), body.sessionId, turnId);
      if (!answer) throw new Error('invalid response');
      if (request.current !== controller) return;
      setMessages([...messages, { role: 'user', text: body.question }, { role: 'agent-lee', text: answer }]);
      setDraft('');
      setStatus('');
    } catch {
      if (request.current === controller) setStatus('Agent Lee is unavailable right now. Your message has been kept.');
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  function useMicrophone() {
    if (listening) {
      recognition.current?.stop();
      return;
    }
    const browser = window as RecognitionWindow;
    const Recognition = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    if (!Recognition) {
      setStatus('Browser speech recognition is unavailable. You can type your message.');
      return;
    }
    const speech = new Recognition();
    recognition.current = speech;
    speech.lang = document.documentElement.lang || 'en-US';
    speech.interimResults = false;
    speech.onresult = event => {
      const transcript = event.results[0]?.[0]?.transcript;
      if (transcript) setDraft(previous => (previous + ' ' + transcript).trim().slice(0, 4096));
    };
    speech.onerror = () => setStatus('Microphone access or browser speech recognition failed.');
    speech.onend = () => { setListening(false); recognition.current = null; };
    try {
      speech.start();
      setListening(true);
      setStatus('Listening. Review your words before sending.');
    } catch {
      setStatus('Microphone could not be started.');
    }
  }

  function readAloud(text: string) {
    if (!('speechSynthesis' in window)) {
      setStatus('Browser voice playback is unavailable.');
      return;
    }
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }

  return (
    <div className="fixed bottom-20 right-4 z-50 text-emerald-50">
      {!open ? (
        <button type="button" onClick={() => setOpen(true)}
          className="rounded-full border border-amber-400 bg-emerald-950 px-4 py-2 font-semibold shadow-xl">
          Talk to Agent Lee
        </button>
      ) : (
        <section aria-label="Agent Lee conversation"
          className="flex max-h-[75vh] w-[min(360px,90vw)] flex-col gap-3 rounded-xl border border-amber-400 bg-emerald-950 p-4 shadow-2xl">
          <header className="flex items-center justify-between">
            <h2 className="font-bold text-amber-300">Agent Lee</h2>
            <button type="button" onClick={close} aria-label="Close conversation">Close</button>
          </header>
          {!endpoint && <p role="status">Live conversation is not connected on this site yet.</p>}
          <div role="log" aria-live="polite" className="min-h-0 space-y-3 overflow-y-auto">
            {messages.map((message, index) => (
              <div key={index} className="rounded bg-black/20 p-2">
                <strong>{message.role === 'user' ? 'You' : 'Agent Lee'}</strong>
                <p className="whitespace-pre-wrap break-words">{message.text}</p>
                {message.role === 'agent-lee' && (
                  <button type="button" className="text-sm underline" onClick={() => readAloud(message.text)}>
                    Read aloud with browser voice
                  </button>
                )}
              </div>
            ))}
          </div>
          <form onSubmit={send} className="space-y-2">
            <label className="block text-sm" htmlFor="agent-lee-message">Your message</label>
            <textarea id="agent-lee-message" value={draft} maxLength={4096}
              onChange={event => setDraft(event.target.value)} disabled={!endpoint || busy}
              className="w-full rounded border border-emerald-500 bg-black/30 p-2" rows={3} />
            <div className="flex flex-wrap gap-3">
              <button type="button" disabled={!endpoint || busy} onClick={useMicrophone} className="underline">
                {listening ? 'Stop microphone' : 'Use browser microphone'}
              </button>
              <button type="submit" disabled={!endpoint || busy || !draft.trim()}
                className="rounded bg-amber-300 px-3 py-1 font-semibold text-black disabled:opacity-50">Send</button>
              <button type="button" onClick={newConversation} className="underline">New conversation</button>
            </div>
            <p className="text-xs">Browser speech may use your browser's speech service. Microphone access starts only when selected.</p>
          </form>
          <p role="status" className="text-sm">{status}</p>
        </section>
      )}
    </div>
  );
}
