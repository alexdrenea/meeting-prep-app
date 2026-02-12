import { useState, useEffect, useCallback } from 'react';

const API_BASE = 'http://localhost:3001/api';

interface HealthStatus {
  status: string;
  sources: { pmx: boolean; cosmos: boolean; smp: boolean };
}

interface RecentInteraction {
  id: string;
  partnerId: string;
  partnerName: string;
  type: string;
  date: string;
  notes: string;
  actionItems: any[];
}

export default function Dashboard() {
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [recentInteractions, setRecentInteractions] = useState<RecentInteraction[]>([]);
  const [quickSearch, setQuickSearch] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    fetch(`${API_BASE}/health`).then(r => r.json()).then(setHealth).catch(() => {});
    fetch(`${API_BASE}/interactions/recent`).then(r => r.json()).then(setRecentInteractions).catch(() => {});
  }, []);

  const doSearch = useCallback(async () => {
    if (!quickSearch.trim()) return;
    setSearching(true);
    try {
      const res = await fetch(`${API_BASE}/partners/search?name=${encodeURIComponent(quickSearch)}`);
      const data = await res.json();
      setSearchResults((data as any[]).sort((a: any, b: any) => (b.score || 0) - (a.score || 0)).slice(0, 5));
    } catch { setSearchResults([]); }
    finally { setSearching(false); }
  }, [quickSearch]);

  const openActions = recentInteractions.flatMap(i =>
    (i.actionItems || []).filter((a: any) => a.status !== 'done').map((a: any) => ({
      ...a,
      partnerName: i.partnerName,
      interactionDate: i.date,
    }))
  );

  const overdueActions = openActions.filter(a => a.dueDate && new Date(a.dueDate) < new Date());

  return (
    <div className="space-y-6">
      {/* Quick Search */}
      <div className="bg-white rounded-lg border border-gray-200 p-5">
        <h2 className="text-lg font-semibold mb-3">🔍 Quick Partner Lookup</h2>
        <div className="flex gap-3">
          <input
            type="text"
            value={quickSearch}
            onChange={(e) => setQuickSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && doSearch()}
            placeholder="Search for a partner..."
            className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
          />
          <button
            onClick={doSearch}
            disabled={searching}
            className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 font-medium"
          >
            {searching ? '...' : 'Search'}
          </button>
        </div>
        {searchResults.length > 0 && (
          <div className="mt-3 space-y-2">
            {searchResults.map((r: any, i: number) => (
              <a
                key={`${r.ocpId}-${i}`}
                href={`/partners/prep?id=${r.ocpId}&name=${encodeURIComponent(r.name)}`}
                className="flex items-center justify-between p-3 rounded-lg border border-gray-100 hover:border-blue-300 hover:bg-blue-50 transition-colors"
              >
                <div>
                  <span className="font-medium text-sm">{r.name}</span>
                  {r.mpnId && <span className="text-xs text-gray-500 ml-2">MPN: {r.mpnId}</span>}
                </div>
                <span className="text-xs text-blue-600">Open Prep →</span>
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Overdue / Open Action Items */}
        <div className="bg-white rounded-lg border border-gray-200 p-5">
          <h2 className="text-lg font-semibold mb-3">
            ⚠️ Action Items
            {overdueActions.length > 0 && (
              <span className="ml-2 text-sm text-red-600 font-normal">({overdueActions.length} overdue)</span>
            )}
          </h2>
          {openActions.length === 0 ? (
            <p className="text-gray-400 text-sm">No open action items. Create them from meeting notes.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {openActions.map((a: any) => (
                <div key={a.id} className="flex items-start gap-2 p-2 border border-gray-100 rounded text-sm">
                  <span className={`mt-1 w-2 h-2 rounded-full flex-shrink-0 ${
                    a.dueDate && new Date(a.dueDate) < new Date() ? 'bg-red-500' :
                    a.status === 'in-progress' ? 'bg-yellow-500' : 'bg-blue-500'
                  }`}></span>
                  <div className="flex-1">
                    <div>{a.text}</div>
                    <div className="text-xs text-gray-500 mt-0.5">
                      {a.partnerName}
                      {a.assignee && <span> · {a.assignee}</span>}
                      {a.dueDate && (
                        <span className={new Date(a.dueDate) < new Date() ? ' text-red-600 font-medium' : ''}>
                          {' · Due '}{new Date(a.dueDate).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Interactions */}
        <div className="bg-white rounded-lg border border-gray-200 p-5">
          <h2 className="text-lg font-semibold mb-3">📋 Recent Interactions</h2>
          {recentInteractions.length === 0 ? (
            <p className="text-gray-400 text-sm">No recent interactions. Use Meeting Prep to add notes.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {recentInteractions.map((interaction) => (
                <a
                  key={interaction.id}
                  href={`/partners/prep?id=${interaction.partnerId}&name=${encodeURIComponent(interaction.partnerName)}`}
                  className="block p-3 border border-gray-100 rounded-lg hover:border-blue-300 transition-colors"
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-medium text-sm">{interaction.partnerName}</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full ${
                      interaction.type === 'meeting' ? 'bg-blue-100 text-blue-700' :
                      interaction.type === 'email' ? 'bg-purple-100 text-purple-700' :
                      'bg-gray-100 text-gray-700'
                    }`}>{interaction.type}</span>
                  </div>
                  <p className="text-xs text-gray-500 truncate">{interaction.notes}</p>
                  <div className="text-xs text-gray-400 mt-1">
                    {new Date(interaction.date).toLocaleDateString()}
                    {interaction.actionItems?.length > 0 && (
                      <span> · {interaction.actionItems.length} action item(s)</span>
                    )}
                  </div>
                </a>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Data Sources Status */}
      <div className="bg-white rounded-lg border border-gray-200 p-5">
        <h2 className="text-lg font-semibold mb-3">🔌 Data Sources</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${health?.sources?.pmx ? 'bg-green-500' : 'bg-red-500'}`}></span>
            <span>PMX / APIM (CRM)</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${health?.sources?.cosmos ? 'bg-green-500' : 'bg-yellow-500'}`}></span>
            <span>Cosmos DB {health?.sources?.cosmos ? '' : '(in-memory)'}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${health?.sources?.smp ? 'bg-green-500' : 'bg-yellow-500'}`}></span>
            <span>Store Management Portal</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-green-500"></span>
            <span>MCP Server (6 tools)</span>
          </div>
        </div>
      </div>
    </div>
  );
}
