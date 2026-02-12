import { useState, useCallback } from 'react';
import type { PartnerAccount } from '../../lib/api';

const API_BASE = 'http://localhost:3001/api';

export default function PartnerSearch() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PartnerAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedPartner, setSelectedPartner] = useState<PartnerAccount | null>(null);
  const [projects, setProjects] = useState<any[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);

  const search = useCallback(async () => {
    if (!query.trim()) return;
    setLoading(true);
    setError('');
    setSelectedPartner(null);
    try {
      const res = await fetch(`${API_BASE}/partners/search?name=${encodeURIComponent(query)}`);
      if (!res.ok) throw new Error(`Search failed: ${res.status}`);
      const data = await res.json();
      setResults(data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [query]);

  const selectPartner = useCallback(async (partner: PartnerAccount) => {
    setSelectedPartner(partner);
    setProjectsLoading(true);
    try {
      const res = await fetch(`${API_BASE}/partners/${partner.ocpId}/projects`);
      if (!res.ok) throw new Error(`Projects failed: ${res.status}`);
      const data = await res.json();
      setProjects(Array.isArray(data) ? data : []);
    } catch {
      setProjects([]);
    } finally {
      setProjectsLoading(false);
    }
  }, []);

  return (
    <div className="space-y-6">
      {/* Search Bar */}
      <div className="flex gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && search()}
          placeholder="Search for a partner (e.g., Axon, OpenText, Verisk)..."
          className="flex-1 px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
        />
        <button
          onClick={search}
          disabled={loading}
          className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 font-medium"
        >
          {loading ? 'Searching...' : 'Search'}
        </button>
      </div>

      {error && <div className="text-red-600 text-sm">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Results List */}
        <div className="lg:col-span-1 space-y-2">
          {results.length > 0 && (
            <h3 className="text-sm font-medium text-gray-500">{results.length} results</h3>
          )}
          {results.map((partner, i) => (
            <button
              key={`${partner.ocpId}-${i}`}
              onClick={() => selectPartner(partner)}
              className={`w-full text-left p-3 rounded-lg border transition-colors ${
                selectedPartner?.ocpId === partner.ocpId
                  ? 'border-blue-500 bg-blue-50'
                  : 'border-gray-200 bg-white hover:border-blue-300'
              }`}
            >
              <div className="font-medium text-sm">{partner.name}</div>
              <div className="text-xs text-gray-500 mt-1 flex gap-3">
                {partner.mpnId && <span>MPN: {partner.mpnId}</span>}
                {partner.country && <span>{partner.country}</span>}
                <span className="text-gray-400">score: {partner.score?.toFixed(1)}</span>
              </div>
            </button>
          ))}
        </div>

        {/* Partner Detail */}
        {selectedPartner && (
          <div className="lg:col-span-2 space-y-4">
            <div className="bg-white rounded-lg border border-gray-200 p-5">
              <h2 className="text-xl font-bold">{selectedPartner.name}</h2>
              <div className="grid grid-cols-2 gap-3 mt-3 text-sm">
                <div><span className="text-gray-500">MPN ID:</span> {selectedPartner.mpnId || 'N/A'}</div>
                <div><span className="text-gray-500">OCP ID:</span> <span className="font-mono text-xs">{selectedPartner.ocpId}</span></div>
                <div><span className="text-gray-500">Country:</span> {selectedPartner.country || 'N/A'}</div>
                <div><span className="text-gray-500">Score:</span> {selectedPartner.score?.toFixed(2)}</div>
                {selectedPartner.pdms && <div><span className="text-gray-500">PDMs:</span> {selectedPartner.pdms}</div>}
                {selectedPartner.ptss && <div><span className="text-gray-500">PTSs:</span> {selectedPartner.ptss}</div>}
              </div>
            </div>

            {/* Projects */}
            <div className="bg-white rounded-lg border border-gray-200 p-5">
              <h3 className="text-lg font-semibold mb-3">Projects</h3>
              {projectsLoading ? (
                <div className="text-gray-400 text-sm">Loading projects...</div>
              ) : projects.length === 0 ? (
                <div className="text-gray-400 text-sm">No projects found</div>
              ) : (
                <div className="space-y-3">
                  {projects.map((project: any) => (
                    <div key={project.id} className="p-3 border border-gray-100 rounded-lg">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm">{project.description || project.id}</span>
                        <span className={`text-xs px-2 py-1 rounded-full ${
                          project.status === 'Active' ? 'bg-green-100 text-green-700' :
                          project.status === 'Completed' ? 'bg-gray-100 text-gray-600' :
                          'bg-yellow-100 text-yellow-700'
                        }`}>{project.status}</span>
                      </div>
                      <div className="text-xs text-gray-500 mt-1 flex gap-3">
                        {project.assignedTo && <span>Assigned: {project.assignedTo}</span>}
                        {project.scheduledEnd && <span>Due: {new Date(project.scheduledEnd).toLocaleDateString()}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Actions */}
            <div className="flex gap-3">
              <a
                href={`/partners/prep?id=${selectedPartner.ocpId}&name=${encodeURIComponent(selectedPartner.name)}`}
                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm font-medium"
              >
                📋 Meeting Prep
              </a>
              <button className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 text-sm font-medium">
                📝 New Meeting Note
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
