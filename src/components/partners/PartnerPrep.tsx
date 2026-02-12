import { useState, useEffect, useCallback } from 'react';
import MeetingNoteEditor from '../meetings/MeetingNoteEditor';

const API_BASE = 'http://localhost:3001/api';

interface PartnerPrepProps {
  partnerId: string;
}

export default function PartnerPrep({ partnerId }: PartnerPrepProps) {
  const [partner, setPartner] = useState<any>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [interactions, setInteractions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'overview' | 'notes' | 'history'>('overview');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      // Fetch projects and interactions in parallel
      const [projRes, intRes] = await Promise.all([
        fetch(`${API_BASE}/partners/${partnerId}/projects`).then(r => r.ok ? r.json() : []),
        fetch(`${API_BASE}/partners/${partnerId}/interactions`).then(r => r.ok ? r.json() : []),
      ]);
      setProjects(Array.isArray(projRes) ? projRes : []);
      setInteractions(Array.isArray(intRes) ? intRes : []);
    } catch (err) {
      console.error('Failed to load data:', err);
    } finally {
      setLoading(false);
    }
  }, [partnerId]);

  useEffect(() => { loadData(); }, [loadData]);

  if (loading) {
    return <div className="text-gray-400 text-center py-12">Loading partner data...</div>;
  }

  const activeProjects = projects.filter(p => p.status === 'Active' || p.status === 'In Progress');
  const openActions = interactions.flatMap(i => (i.actionItems || []).filter((a: any) => a.status !== 'done'));

  return (
    <div className="space-y-6">
      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="text-2xl font-bold text-blue-600">{projects.length}</div>
          <div className="text-sm text-gray-500">Total Projects</div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="text-2xl font-bold text-green-600">{activeProjects.length}</div>
          <div className="text-sm text-gray-500">Active Projects</div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="text-2xl font-bold text-purple-600">{interactions.length}</div>
          <div className="text-sm text-gray-500">Interactions</div>
        </div>
        <div className="bg-white rounded-lg border border-gray-200 p-4">
          <div className="text-2xl font-bold text-orange-600">{openActions.length}</div>
          <div className="text-sm text-gray-500">Open Action Items</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
        {(['overview', 'notes', 'history'] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${
              activeTab === tab ? 'bg-white shadow-sm text-blue-600' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {tab === 'overview' ? '📋 Overview' : tab === 'notes' ? '📝 New Note' : '📚 History'}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Projects */}
          <div className="bg-white rounded-lg border border-gray-200 p-5">
            <h3 className="text-lg font-semibold mb-3">Projects</h3>
            {projects.length === 0 ? (
              <p className="text-gray-400 text-sm">No projects found in PMX</p>
            ) : (
              <div className="space-y-3">
                {projects.map((p: any) => (
                  <div key={p.id} className="p-3 border border-gray-100 rounded-lg">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-sm">{p.description || p.id}</span>
                      <span className={`text-xs px-2 py-1 rounded-full ${
                        p.status === 'Active' ? 'bg-green-100 text-green-700' :
                        p.status === 'Completed' ? 'bg-gray-100 text-gray-600' :
                        'bg-yellow-100 text-yellow-700'
                      }`}>{p.status}</span>
                    </div>
                    <div className="text-xs text-gray-500 mt-1">
                      {p.assignedTo && <span>Assigned: {p.assignedTo}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Open Action Items */}
          <div className="bg-white rounded-lg border border-gray-200 p-5">
            <h3 className="text-lg font-semibold mb-3">Open Action Items</h3>
            {openActions.length === 0 ? (
              <p className="text-gray-400 text-sm">No open action items</p>
            ) : (
              <div className="space-y-2">
                {openActions.map((a: any) => (
                  <div key={a.id} className="flex items-center gap-2 p-2 border border-gray-100 rounded">
                    <span className={`w-2 h-2 rounded-full ${
                      a.status === 'in-progress' ? 'bg-yellow-500' : 'bg-red-500'
                    }`}></span>
                    <span className="text-sm flex-1">{a.text}</span>
                    {a.assignee && <span className="text-xs text-gray-500">{a.assignee}</span>}
                    {a.dueDate && (
                      <span className={`text-xs ${
                        new Date(a.dueDate) < new Date() ? 'text-red-600 font-medium' : 'text-gray-500'
                      }`}>
                        {new Date(a.dueDate).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'notes' && (
        <MeetingNoteEditor
          partnerId={partnerId}
          partnerName="Partner"
          onSaved={loadData}
        />
      )}

      {activeTab === 'history' && (
        <div className="bg-white rounded-lg border border-gray-200 p-5">
          <h3 className="text-lg font-semibold mb-3">Interaction History</h3>
          {interactions.length === 0 ? (
            <p className="text-gray-400 text-sm">No interactions recorded yet</p>
          ) : (
            <div className="space-y-4">
              {interactions.map((interaction: any) => (
                <div key={interaction.id} className="p-4 border border-gray-100 rounded-lg">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className={`text-xs px-2 py-1 rounded-full ${
                        interaction.type === 'meeting' ? 'bg-blue-100 text-blue-700' :
                        interaction.type === 'email' ? 'bg-purple-100 text-purple-700' :
                        interaction.type === 'chat' ? 'bg-green-100 text-green-700' :
                        'bg-gray-100 text-gray-700'
                      }`}>{interaction.type}</span>
                      <span className="text-sm text-gray-500">
                        {new Date(interaction.date).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                  <p className="text-sm text-gray-700 whitespace-pre-wrap">{interaction.notes}</p>
                  {interaction.images?.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {interaction.images.map((img: string, i: number) => (
                        <img key={i} src={img} alt="" className="w-24 h-18 object-cover rounded border" />
                      ))}
                    </div>
                  )}
                  {interaction.actionItems?.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {interaction.actionItems.map((a: any) => (
                        <div key={a.id} className="flex items-center gap-2 text-xs">
                          <span className={`w-1.5 h-1.5 rounded-full ${
                            a.status === 'done' ? 'bg-green-500' :
                            a.status === 'in-progress' ? 'bg-yellow-500' : 'bg-red-500'
                          }`}></span>
                          <span className={a.status === 'done' ? 'line-through text-gray-400' : ''}>{a.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
