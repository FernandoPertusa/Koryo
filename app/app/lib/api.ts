import axios from 'axios';

const api = axios.create({
  baseURL: process.env.NEXT_PUBLIC_API_URL,
  headers: {
    'ngrok-skip-browser-warning': 'true',
  },
});

api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('koryo-token');
    if (token) config.headers['Authorization'] = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    // A late answer to a request made with an older session must not end the current one
    const sentToken = String(error.config?.headers?.Authorization || '').slice('Bearer '.length);
    const isCurrentSession = typeof window !== 'undefined' && sentToken === (localStorage.getItem('koryo-token') || '');
    if (error.response?.status === 401 && isCurrentSession) {
      localStorage.removeItem('koryo-token');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export default api;

// Error from a streamed AI request; `status` is the HTTP status when the server refused it.
export class StreamError extends Error {
  constructor(message: string, public status?: number) {
    super(message);
  }
}

// AI summary of survey results: written from the computed insights (see server/insights.js)
export type AISummaryFocus = { area: string; why: string; action: string };
export type AISummary = { headline: string; focus: AISummaryFocus[]; strength: { area: string; why: string } | null };

export type AIStreamEvent =
  | { type: 'question'; question: { text: string; category: string; sub: string } }
  | { type: 'text'; text: string }
  | { type: 'start'; focusCount: number }
  | { type: 'headline'; text: string }
  | { type: 'focus'; item: AISummaryFocus }
  | { type: 'done'; summary?: AISummary }
  | { type: 'error'; error: string };

// POSTs to an AI endpoint that streams NDJSON and calls onEvent for each line as it arrives,
// so the page can show the answer while the (slow) model is still writing it.
export async function streamAI(path: string, body: unknown, onEvent: (event: AIStreamEvent) => void, signal?: AbortSignal) {
  const token = typeof window !== 'undefined' ? localStorage.getItem('koryo-token') : null;
  const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || ''}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/x-ndjson',
      'ngrok-skip-browser-warning': 'true',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  });
  if (res.status === 401 && typeof window !== 'undefined') {
    localStorage.removeItem('koryo-token');
    window.location.href = '/login';
  }
  if (!res.ok || !res.body) throw new StreamError(`Request failed (${res.status})`, res.status);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handleLine = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as AIStreamEvent;
    if (event.type === 'error') throw new StreamError(event.error);
    onEvent(event);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handleLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  handleLine(buffer + decoder.decode());
}
