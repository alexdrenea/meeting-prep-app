import { useState, useRef, useEffect, useCallback } from 'react';

const API_BASE = 'http://localhost:3001/api';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface ToolActivity {
  tool: string;
  args?: any;
  status: 'running' | 'done';
}

const TOOL_LABELS: Record<string, string> = {
  search_partner: '🔍 Searching PMX CRM',
  get_partner_projects: '📋 Loading projects',
  get_partner_interactions: '💬 Loading interaction history',
  search_partners_cosmos: '🔎 Searching partner database',
  save_meeting_note: '💾 Saving meeting note',
  list_all_partners: '📊 Loading partner portfolio',
  get_m365_context: '📧 Querying Microsoft 365',
  save_meetings_to_cache: '💾 Caching meetings',
  create_notes_from_transcript: '📝 Creating notes from transcript',
  get_cached_meetings: '📅 Loading cached meetings',
};

const SUGGESTIONS = [
  'Show me all my tracked partners',
  'Search for partner OpenText',
  'What interactions have I had with Cinchy?',
  'Help me prepare for a meeting with Avanade',
  'What projects are active for partner Quisitive?',
];

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [tools, setTools] = useState<ToolActivity[]>([]);
  const [health, setHealth] = useState<{ agent: boolean; cosmos: boolean; pmx: boolean } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    fetch(`${API_BASE}/health`).then(r => r.json()).then(h => {
      setHealth({ agent: h.sources?.agent ?? false, cosmos: h.sources?.cosmos ?? false, pmx: h.sources?.pmx ?? false });
    }).catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, tools]);

  const sendMessage = useCallback(async (text?: string) => {
    const msg = text || input.trim();
    if (!msg || streaming) return;

    const userMsg: Message = { role: 'user', content: msg };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput('');
    setStreaming(true);
    setTools([]);

    // Add placeholder assistant message
    setMessages(prev => [...prev, { role: 'assistant', content: '' }]);

    try {
      const response = await fetch(`${API_BASE}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: newMessages.map(m => ({ role: m.role, content: m.content })),
        }),
      });

      if (!response.ok) {
        const err = await response.text();
        setMessages(prev => {
          const updated = [...prev];
          updated[updated.length - 1] = { role: 'assistant', content: `Error: ${err}` };
          return updated;
        });
        setStreaming(false);
        return;
      }

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const chunk = JSON.parse(line.slice(6));

            if (chunk.type === 'content') {
              setMessages(prev => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                updated[updated.length - 1] = { ...last, content: last.content + chunk.text };
                return updated;
              });
            } else if (chunk.type === 'tool_start') {
              setTools(prev => [...prev, { tool: chunk.tool, args: chunk.args, status: 'running' }]);
            } else if (chunk.type === 'tool_end') {
              setTools(prev =>
                prev.map(t => t.tool === chunk.tool && t.status === 'running'
                  ? { ...t, status: 'done' }
                  : t
                )
              );
            } else if (chunk.type === 'error') {
              setMessages(prev => {
                const updated = [...prev];
                updated[updated.length - 1] = { role: 'assistant', content: `Error: ${chunk.text}` };
                return updated;
              });
            }
          } catch {}
        }
      }
    } catch (err: any) {
      setMessages(prev => {
        const updated = [...prev];
        updated[updated.length - 1] = { role: 'assistant', content: `Connection error: ${err.message}` };
        return updated;
      });
    }

    setStreaming(false);
    setTools([]);
  }, [input, messages, streaming]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-80px)]">
      {/* Connection warning */}
      {health !== null && !health.agent && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-sm text-amber-700 text-center">
          ⚠️ Agent not configured — set <code className="bg-amber-100 px-1 rounded">AZURE_OPENAI_ENDPOINT</code> in server/.env and run <code className="bg-amber-100 px-1 rounded">az login</code>
        </div>
      )}
      {health === null && (
        <div className="bg-red-50 border-b border-red-200 px-4 py-2 text-sm text-red-700 text-center">
          ⚠️ Cannot reach API server at {API_BASE} — make sure the server is running
        </div>
      )}
      {/* Messages area */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center space-y-6">
            <div className="space-y-2">
              <div className="text-5xl">🤖</div>
              <h2 className="text-2xl font-bold text-gray-800">Meeting Insights Agent</h2>
              <p className="text-gray-500 max-w-lg">
                Ask me about your partners, meeting history, projects, or prep for upcoming meetings.
                I can search PMX CRM, query your interaction database, and help track follow-ups.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-2xl w-full">
              {SUGGESTIONS.map((s, i) => (
                <button
                  key={i}
                  onClick={() => sendMessage(s)}
                  className="text-left px-4 py-3 border border-gray-200 rounded-xl hover:border-blue-400 hover:bg-blue-50 transition-colors text-sm text-gray-700"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[80%] rounded-2xl px-4 py-3 ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white'
                  : 'bg-white border border-gray-200 text-gray-800'
              }`}
            >
              {msg.role === 'assistant' ? (
                <div className="prose prose-sm max-w-none">
                  <FormattedContent content={msg.content} />
                  {streaming && i === messages.length - 1 && !msg.content && (
                    <span className="inline-block w-2 h-4 bg-gray-400 animate-pulse rounded-sm" />
                  )}
                </div>
              ) : (
                <div className="whitespace-pre-wrap">{msg.content}</div>
              )}
            </div>
          </div>
        ))}

        {/* Tool activity indicators */}
        {tools.length > 0 && (
          <div className="flex justify-start">
            <div className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-2 space-y-1">
              {tools.map((t, i) => (
                <div key={i} className="flex items-center gap-2 text-xs text-gray-600">
                  {t.status === 'running' ? (
                    <span className="inline-block w-3 h-3 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <span className="text-green-500">✓</span>
                  )}
                  <span>{TOOL_LABELS[t.tool] || t.tool}</span>
                  {t.args?.partnerName && <span className="text-gray-400">"{t.args.partnerName}"</span>}
                  {t.args?.name && <span className="text-gray-400">"{t.args.name}"</span>}
                </div>
              ))}
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input area */}
      <div className="border-t border-gray-200 bg-white px-4 py-3">
        <div className="max-w-4xl mx-auto flex gap-3 items-end">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about a partner, meeting prep, or interaction history..."
            rows={1}
            className="flex-1 resize-none border border-gray-300 rounded-xl px-4 py-3 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
            style={{ maxHeight: '120px' }}
            disabled={streaming}
          />
          <button
            onClick={() => sendMessage()}
            disabled={streaming || !input.trim()}
            className="px-5 py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed font-medium text-sm flex-shrink-0"
          >
            {streaming ? (
              <span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
            ) : (
              'Send'
            )}
          </button>
        </div>
        <div className="max-w-4xl mx-auto mt-1 text-xs text-gray-400 text-center">
          Connected to PMX CRM • Cosmos DB • Azure OpenAI ({health === null ? 'API unreachable' : health.agent ? 'ready' : 'not configured'})
        </div>
      </div>
    </div>
  );
}

// Simple markdown-like formatting for assistant responses
function FormattedContent({ content }: { content: string }) {
  if (!content) return null;

  const lines = content.split('\n');
  const elements: JSX.Element[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('### ')) {
      elements.push(<h3 key={i} className="font-bold text-base mt-3 mb-1">{line.slice(4)}</h3>);
    } else if (line.startsWith('## ')) {
      elements.push(<h2 key={i} className="font-bold text-lg mt-3 mb-1">{line.slice(3)}</h2>);
    } else if (line.startsWith('# ')) {
      elements.push(<h1 key={i} className="font-bold text-xl mt-3 mb-1">{line.slice(2)}</h1>);
    } else if (line.startsWith('- ') || line.startsWith('• ') || line.startsWith('* ')) {
      elements.push(
        <div key={i} className="flex gap-2 ml-2">
          <span className="text-gray-400 flex-shrink-0">•</span>
          <span><InlineFormat text={line.slice(2)} /></span>
        </div>
      );
    } else if (line.match(/^\d+\.\s/)) {
      const match = line.match(/^(\d+)\.\s(.*)$/);
      if (match) {
        elements.push(
          <div key={i} className="flex gap-2 ml-2">
            <span className="text-gray-400 flex-shrink-0">{match[1]}.</span>
            <span><InlineFormat text={match[2]} /></span>
          </div>
        );
      }
    } else if (line.startsWith('|')) {
      // Table row — render as-is for now
      elements.push(<div key={i} className="font-mono text-xs">{line}</div>);
    } else if (line.trim() === '') {
      elements.push(<div key={i} className="h-2" />);
    } else {
      elements.push(<p key={i}><InlineFormat text={line} /></p>);
    }
  }

  return <>{elements}</>;
}

function InlineFormat({ text }: { text: string }) {
  // Bold
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        // Inline code
        const codeParts = part.split(/(`[^`]+`)/g);
        return codeParts.map((cp, j) => {
          if (cp.startsWith('`') && cp.endsWith('`')) {
            return <code key={`${i}-${j}`} className="bg-gray-100 px-1 rounded text-sm">{cp.slice(1, -1)}</code>;
          }
          return <span key={`${i}-${j}`}>{cp}</span>;
        });
      })}
    </>
  );
}
