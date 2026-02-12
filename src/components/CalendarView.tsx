import { useState, useEffect, useCallback, useRef } from 'react';

const API_BASE = 'http://localhost:3001/api';

// ── Types ──

interface CalendarEvent {
  id: string;
  title: string;
  date: string; // ISO date
  time?: string;
  endTime?: string;
  type: 'meeting' | 'interaction' | 'email' | 'chat' | 'other';
  source: 'cosmos' | 'agent' | 'manual';
  partner?: string;
  partnerId?: string;
  attendees?: string[];
  notes?: string;
  topic?: string;
  followUps?: any[];
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ToolActivity {
  tool: string;
  args?: any;
  status: 'running' | 'done';
}

// ── Helpers ──

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function getFirstDayOfWeek(year: number, month: number) {
  return new Date(year, month, 1).getDay();
}

function formatDate(d: Date) {
  return d.toISOString().split('T')[0];
}

function isSameDay(d1: string, d2: string) {
  return d1.substring(0, 10) === d2.substring(0, 10);
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const EVENT_COLORS: Record<string, { bg: string; dot: string; text: string }> = {
  meeting: { bg: 'bg-blue-50 border-blue-200', dot: 'bg-blue-500', text: 'text-blue-700' },
  interaction: { bg: 'bg-emerald-50 border-emerald-200', dot: 'bg-emerald-500', text: 'text-emerald-700' },
  email: { bg: 'bg-purple-50 border-purple-200', dot: 'bg-purple-500', text: 'text-purple-700' },
  chat: { bg: 'bg-amber-50 border-amber-200', dot: 'bg-amber-500', text: 'text-amber-700' },
  other: { bg: 'bg-gray-50 border-gray-200', dot: 'bg-gray-500', text: 'text-gray-700' },
};

// Try to extract structured meeting data from agent response
function parseAgentMeetings(text: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  // Match patterns like "- **Meeting Title** — Date, Time" or numbered lists with dates
  const lines = text.split('\n');
  for (const line of lines) {
    // Try to find date patterns (YYYY-MM-DD, MM/DD/YYYY, Month DD, etc.)
    const dateMatch = line.match(/(\d{4}-\d{2}-\d{2})/);
    const altDateMatch = line.match(/(\d{1,2}\/\d{1,2}\/\d{4})/);
    const monthDateMatch = line.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:,?\s*(\d{4}))?/i);
    
    let date: string | null = null;
    if (dateMatch) {
      date = dateMatch[1];
    } else if (altDateMatch) {
      const parts = altDateMatch[1].split('/');
      date = `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
    } else if (monthDateMatch) {
      const monthIdx = MONTH_NAMES.findIndex(m => m.toLowerCase() === monthDateMatch[1].toLowerCase());
      const year = monthDateMatch[3] || new Date().getFullYear().toString();
      date = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${monthDateMatch[2].padStart(2, '0')}`;
    }

    if (!date) continue;

    // Extract time if present
    const timeMatch = line.match(/(\d{1,2}:\d{2}\s*(?:AM|PM|am|pm)?)/);
    
    // Extract title — try bold text, or text before the date
    const boldMatch = line.match(/\*\*([^*]+)\*\*/);
    const title = boldMatch ? boldMatch[1] : line.replace(/^[-•*\d.)\s]+/, '').replace(/\s*\(.*\)/, '').substring(0, 80).trim();

    if (title) {
      events.push({
        id: `agent-${date}-${events.length}`,
        title,
        date,
        time: timeMatch?.[1],
        type: 'meeting',
        source: 'agent',
      });
    }
  }
  return events;
}

// ── Main Component ──

export default function CalendarView() {
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [loadingCosmos, setLoadingCosmos] = useState(true);

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [tools, setTools] = useState<ToolActivity[]>([]);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Load Cosmos interactions on mount and month change
  useEffect(() => {
    loadCosmosInteractions();
  }, [year, month]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, tools]);

  async function loadCosmosInteractions() {
    setLoadingCosmos(true);
    try {
      const res = await fetch(`${API_BASE}/interactions/calendar?year=${year}&month=${month + 1}`);
      if (res.ok) {
        const data = await res.json();
        const calEvents: CalendarEvent[] = [];

        // Parse interactions
        const interactions = data.interactions || data;
        if (Array.isArray(interactions)) {
          for (const d of interactions) {
            calEvents.push({
              id: d.id,
              title: d.topic || d.partnerName || 'Interaction',
              date: d.date,
              type: (d.type || 'meeting').toLowerCase() as any,
              source: 'cosmos',
              partner: d.partnerName,
              partnerId: d.partnerId,
              notes: d.notes,
              topic: d.topic,
              followUps: d.actionItems,
            });
          }
        }

        // Parse cached meetings
        if (data.meetings && Array.isArray(data.meetings)) {
          for (const m of data.meetings) {
            calEvents.push({
              id: m.id,
              title: m.Title || 'Meeting',
              date: m.Date,
              time: m.Time,
              endTime: m.EndTime,
              type: 'meeting',
              source: 'agent',
              partner: m.PartnerName,
              partnerId: m.partnerId,
              attendees: m.Attendees,
            });
          }
        }

        setEvents(prev => {
          const agentOnly = prev.filter(e => e.source === 'agent' && !calEvents.find(c => c.id === e.id));
          return [...calEvents, ...agentOnly];
        });
      }
    } catch {}
    setLoadingCosmos(false);
  }

  const sendMessage = useCallback(async (text?: string) => {
    const msg = text || input.trim();
    if (!msg || streaming) return;

    const userMsg: ChatMessage = { role: 'user', content: msg };
    const newMessages = [...messages, userMsg];
    setMessages(newMessages);
    setInput('');
    setStreaming(true);
    setTools([]);
    setMessages(prev => [...prev, { role: 'assistant', content: '' }]);

    let fullContent = '';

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
              fullContent += chunk.text;
              setMessages(prev => {
                const updated = [...prev];
                const last = updated[updated.length - 1];
                updated[updated.length - 1] = { ...last, content: last.content + chunk.text };
                return updated;
              });
            } else if (chunk.type === 'tool_start') {
              setTools(prev => [...prev, { tool: chunk.tool, args: chunk.args, status: 'running' }]);
            } else if (chunk.type === 'tool_end') {
              setTools(prev => prev.map(t => t.tool === chunk.tool && t.status === 'running' ? { ...t, status: 'done' } : t));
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

      // Try to extract meetings from the response and add to calendar
      const parsed = parseAgentMeetings(fullContent);
      if (parsed.length > 0) {
        setEvents(prev => {
          const existingIds = new Set(prev.map(e => e.id));
          const newEvents = parsed.filter(e => !existingIds.has(e.id));
          return [...prev, ...newEvents];
        });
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

    // Reload calendar data in case agent saved new meetings
    loadCosmosInteractions();
  }, [input, messages, streaming]);

  // ── Calendar rendering ──

  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfWeek(year, month);
  const totalCells = Math.ceil((firstDay + daysInMonth) / 7) * 7;

  const prevMonth = () => {
    if (month === 0) { setMonth(11); setYear(y => y - 1); }
    else setMonth(m => m - 1);
    setSelectedDay(null);
  };

  const nextMonth = () => {
    if (month === 11) { setMonth(0); setYear(y => y + 1); }
    else setMonth(m => m + 1);
    setSelectedDay(null);
  };

  const goToday = () => {
    setYear(today.getFullYear());
    setMonth(today.getMonth());
    setSelectedDay(formatDate(today));
  };

  function getEventsForDay(dateStr: string) {
    return events.filter(e => isSameDay(e.date, dateStr));
  }

  const selectedEvents = selectedDay ? getEventsForDay(selectedDay) : [];

  const TOOL_LABELS: Record<string, string> = {
    search_partner: '🔍 Searching PMX',
    get_partner_projects: '📋 Projects',
    get_partner_interactions: '💬 History',
    search_partners_cosmos: '🔎 Partners DB',
    save_meeting_note: '💾 Saving note',
    list_all_partners: '📊 Portfolio',
    get_m365_context: '📧 Querying M365',
    save_meetings_to_cache: '💾 Caching meetings',
    create_notes_from_transcript: '📝 Creating notes',
    get_cached_meetings: '📅 Loading cache',
  };

  const QUICK_PROMPTS = [
    `Load my external meetings for ${MONTH_NAMES[month]} ${year} and save them to the calendar`,
    `What partner meetings did I have this week?`,
    `Get transcript from my last meeting with OpenText and create notes`,
    `Show my meetings with Avanade`,
  ];

  return (
    <div className="flex h-[calc(100vh-80px)] gap-0">
      {/* ── Calendar (left) ── */}
      <div className="flex-1 flex flex-col min-w-0 border-r border-gray-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 bg-white border-b border-gray-200">
          <div className="flex items-center gap-4">
            <button onClick={prevMonth} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <h1 className="text-2xl font-bold text-gray-900 min-w-[220px] text-center">
              {MONTH_NAMES[month]} {year}
            </h1>
            <button onClick={nextMonth} className="p-2 hover:bg-gray-100 rounded-lg transition-colors">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={goToday} className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors">
              Today
            </button>
            <div className="flex items-center gap-3 text-xs text-gray-500">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-blue-500" />Meetings</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />Interactions</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-purple-500" />Email</span>
            </div>
          </div>
        </div>

        {/* Day headers */}
        <div className="grid grid-cols-7 bg-gray-50 border-b border-gray-200">
          {DAY_NAMES.map(d => (
            <div key={d} className="px-2 py-2 text-xs font-semibold text-gray-500 text-center uppercase tracking-wider">
              {d}
            </div>
          ))}
        </div>

        {/* Calendar grid */}
        <div className="flex-1 grid grid-cols-7 auto-rows-fr">
          {Array.from({ length: totalCells }, (_, i) => {
            const dayNum = i - firstDay + 1;
            const isValidDay = dayNum >= 1 && dayNum <= daysInMonth;
            const dateStr = isValidDay ? `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}` : '';
            const isToday = isValidDay && dateStr === formatDate(today);
            const isSelected = isValidDay && dateStr === selectedDay;
            const dayEvents = isValidDay ? getEventsForDay(dateStr) : [];
            const isWeekend = i % 7 === 0 || i % 7 === 6;

            return (
              <div
                key={i}
                onClick={() => isValidDay && setSelectedDay(dateStr)}
                className={`border-b border-r border-gray-100 p-1.5 cursor-pointer transition-colors min-h-0 overflow-hidden
                  ${!isValidDay ? 'bg-gray-50/50' : isWeekend ? 'bg-gray-50/30' : 'bg-white'}
                  ${isSelected ? 'ring-2 ring-blue-500 ring-inset bg-blue-50/50' : 'hover:bg-gray-50'}
                `}
              >
                {isValidDay && (
                  <>
                    <div className={`text-sm font-medium mb-0.5 ${
                      isToday ? 'w-7 h-7 bg-blue-600 text-white rounded-full flex items-center justify-center' :
                      'text-gray-700 pl-1'
                    }`}>
                      {dayNum}
                    </div>
                    <div className="space-y-0.5">
                      {dayEvents.slice(0, 3).map(ev => {
                        const color = EVENT_COLORS[ev.type] || EVENT_COLORS.other;
                        return (
                          <div key={ev.id} className={`flex items-center gap-1 px-1 py-0.5 rounded text-[10px] truncate border ${color.bg}`}>
                            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${color.dot}`} />
                            <span className={`truncate ${color.text}`}>{ev.title}</span>
                          </div>
                        );
                      })}
                      {dayEvents.length > 3 && (
                        <div className="text-[10px] text-gray-400 pl-1">+{dayEvents.length - 3} more</div>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Day detail panel (bottom) */}
        {selectedDay && (
          <div className="border-t border-gray-200 bg-white px-6 py-4 max-h-[200px] overflow-y-auto">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-gray-800">
                {new Date(selectedDay + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              </h3>
              <button onClick={() => setSelectedDay(null)} className="text-gray-400 hover:text-gray-600 text-sm">✕</button>
            </div>
            {selectedEvents.length === 0 ? (
              <p className="text-sm text-gray-400">No events on this day. Ask the agent to load meetings.</p>
            ) : (
              <div className="space-y-2">
                {selectedEvents.map(ev => {
                  const color = EVENT_COLORS[ev.type] || EVENT_COLORS.other;
                  return (
                    <div key={ev.id} className={`p-3 rounded-lg border ${color.bg}`}>
                      <div className="flex items-center gap-2 mb-1">
                        <span className={`w-2 h-2 rounded-full ${color.dot}`} />
                        <span className={`font-medium text-sm ${color.text}`}>{ev.title}</span>
                        {ev.time && <span className="text-xs text-gray-500">{ev.time}</span>}
                        <span className={`text-[10px] px-1.5 py-0.5 rounded-full ${color.bg} ${color.text} ml-auto`}>{ev.source}</span>
                      </div>
                      {ev.partner && <div className="text-xs text-gray-600">Partner: {ev.partner}</div>}
                      {ev.notes && <div className="text-xs text-gray-500 mt-1 line-clamp-2">{ev.notes}</div>}
                      {ev.followUps && ev.followUps.length > 0 && (
                        <div className="text-xs text-gray-500 mt-1">{ev.followUps.length} follow-up(s)</div>
                      )}
                      {ev.partnerId && (
                        <a href={`/partners/prep?id=${ev.partnerId}&name=${encodeURIComponent(ev.partner || '')}`}
                           className="text-xs text-blue-600 hover:underline mt-1 inline-block">
                          Open Partner Prep →
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Chat sidebar (right) ── */}
      <div className="w-[380px] flex flex-col bg-white flex-shrink-0">
        <div className="px-4 py-3 border-b border-gray-200 bg-gray-50">
          <h2 className="font-semibold text-gray-800 text-sm">🤖 Meeting Agent</h2>
          <p className="text-xs text-gray-500">Ask about meetings, load calendar data</p>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
          {messages.length === 0 && (
            <div className="space-y-2 mt-4">
              <p className="text-xs text-gray-400 text-center mb-3">Quick prompts:</p>
              {QUICK_PROMPTS.map((p, i) => (
                <button
                  key={i}
                  onClick={() => sendMessage(p)}
                  className="w-full text-left px-3 py-2 border border-gray-200 rounded-lg hover:border-blue-300 hover:bg-blue-50 transition-colors text-xs text-gray-600"
                >
                  {p}
                </button>
              ))}
            </div>
          )}

          {messages.map((msg, i) => (
            <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[90%] rounded-xl px-3 py-2 text-xs ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-800'
              }`}>
                <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                {streaming && msg.role === 'assistant' && i === messages.length - 1 && !msg.content && (
                  <span className="inline-block w-1.5 h-3 bg-gray-400 animate-pulse rounded-sm" />
                )}
              </div>
            </div>
          ))}

          {tools.length > 0 && (
            <div className="bg-gray-50 rounded-lg px-3 py-2 space-y-1">
              {tools.map((t, i) => (
                <div key={i} className="flex items-center gap-1.5 text-[10px] text-gray-500">
                  {t.status === 'running' ? (
                    <span className="inline-block w-2.5 h-2.5 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <span className="text-green-500">✓</span>
                  )}
                  <span>{TOOL_LABELS[t.tool] || t.tool}</span>
                </div>
              ))}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <div className="border-t border-gray-200 px-3 py-2">
          <div className="flex gap-2">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), sendMessage())}
              placeholder="Ask about meetings..."
              disabled={streaming}
              className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
            />
            <button
              onClick={() => sendMessage()}
              disabled={streaming || !input.trim()}
              className="px-3 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 text-xs font-medium"
            >
              {streaming ? '...' : 'Send'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
