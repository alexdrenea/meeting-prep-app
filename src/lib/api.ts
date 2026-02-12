const API_BASE = import.meta.env.PUBLIC_API_URL || 'http://localhost:3001/api';

async function apiFetch<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API error ${res.status}: ${text}`);
  }
  return res.json();
}

// PMX Types
export interface PartnerAccount {
  cosellwhitelist: string;
  mpnId: string;
  name: string;
  ocpAccountId: string;
  ocpId: string;
  country: string;
  pdms: string;
  ptss: string;
  score: number;
}

export interface Project {
  actualEnd: string;
  actualStart: string;
  assignedTo: string;
  createdAt: string;
  description: string;
  id: string;
  scheduledEnd: string;
  scheduledStart: string;
  status: string;
}

export interface Interaction {
  id: string;
  partnerId: string;
  partnerName: string;
  type: string;
  date: string;
  notes: string;
  actionItems: ActionItem[];
  images: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ActionItem {
  id: string;
  text: string;
  assignee: string;
  dueDate: string;
  status: 'open' | 'in-progress' | 'done';
}

// API functions
export async function searchPartners(name: string): Promise<PartnerAccount[]> {
  return apiFetch(`/partners/search?name=${encodeURIComponent(name)}`);
}

export async function getPartnerProjects(partnerId: string): Promise<Project[]> {
  return apiFetch(`/partners/${partnerId}/projects`);
}

export async function getInteractions(partnerId: string): Promise<Interaction[]> {
  return apiFetch(`/partners/${partnerId}/interactions`);
}

export async function saveInteraction(interaction: Partial<Interaction>): Promise<Interaction> {
  return apiFetch('/interactions', {
    method: 'POST',
    body: JSON.stringify(interaction),
  });
}

export async function updateActionItem(interactionId: string, actionItem: ActionItem): Promise<void> {
  return apiFetch(`/interactions/${interactionId}/actions/${actionItem.id}`, {
    method: 'PUT',
    body: JSON.stringify(actionItem),
  });
}
