#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

// Config from environment
const PMX_BASE = process.env.PMX_BASE_URL || "https://amp-tracker-ad-apim.azure-api.net/pmx";
const PMX_KEY = process.env.PMX_SUBSCRIPTION_KEY || "";
const SMP_COOKIE = process.env.SMP_AUTH_COOKIE || "";
const SMP_BASE = "https://storemanagement.microsoft.com";

// ── PMX API Helper ──
async function pmxFetch(path: string, params: Record<string, string> = {}) {
  const url = new URL(`${PMX_BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  const res = await fetch(url.toString(), {
    headers: { "Ocp-Apim-Subscription-Key": PMX_KEY },
  });
  if (!res.ok) throw new Error(`PMX ${res.status}: ${await res.text()}`);
  return res.json();
}

// ── SMP API Helper ──
async function smpFetch(path: string) {
  if (!SMP_COOKIE) throw new Error("SMP_AUTH_COOKIE not configured");
  const res = await fetch(`${SMP_BASE}${path}`, {
    headers: { Cookie: `.AspNet.Cookies=${SMP_COOKIE}` },
  });
  if (!res.ok) throw new Error(`SMP ${res.status}: ${res.statusText}`);
  return res.text();
}

// ── Create MCP Server ──
const server = new McpServer({
  name: "meeting-insights",
  version: "1.0.0",
});

// ── Tool: Search Partner ──
server.tool(
  "search_partner",
  "Search for a partner/customer account in PMX CRM by name. Returns matching accounts with MPN ID, OCP ID, score, and assigned PDMs/PTSs.",
  { partnerName: z.string().describe("Name of the partner to search for") },
  async ({ partnerName }) => {
    try {
      const results = await pmxFetch("/account/search", { partnerName });
      const sorted = (results as any[]).sort((a, b) => (b.score || 0) - (a.score || 0));
      const top10 = sorted.slice(0, 10);
      const formatted = top10.map((r: any) => 
        `• ${r.name} (MPN: ${r.mpnId || "N/A"}, Score: ${r.score?.toFixed(1)}, OCP: ${r.ocpId})`
      ).join("\n");
      return { content: [{ type: "text", text: `Found ${results.length} results for "${partnerName}":\n\n${formatted}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error searching partner: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: Get Partner Projects ──
server.tool(
  "get_partner_projects",
  "Get all projects/engagements for a partner from PMX CRM. Requires the partner's OCP ID (use search_partner first to find it).",
  { partnerId: z.string().describe("The OCP ID of the partner (from search_partner results)") },
  async ({ partnerId }) => {
    try {
      const results = await pmxFetch(`/account/${partnerId}/projects`);
      if (!Array.isArray(results) || results.length === 0) {
        return { content: [{ type: "text", text: `No projects found for partner ${partnerId}` }] };
      }
      const formatted = results.map((p: any) =>
        `• [${p.status}] ${p.description || p.id}\n  Assigned: ${p.assignedTo || "N/A"} | Created: ${p.createdAt || "N/A"} | Due: ${p.scheduledEnd || "N/A"}`
      ).join("\n\n");
      return { content: [{ type: "text", text: `${results.length} projects found:\n\n${formatted}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error getting projects: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: Search Publisher in Store Management Portal ──
server.tool(
  "search_publisher",
  "Search for a publisher account in Microsoft Store Management Portal by name or CPP ID. Requires SMP auth cookie.",
  { query: z.string().describe("Publisher name or CPP Publisher ID to search for") },
  async ({ query }) => {
    try {
      const html = await smpFetch(`/Account/Search?id=${encodeURIComponent(query)}`);
      // Parse search results from HTML table
      const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
      if (rows.length <= 1) {
        return { content: [{ type: "text", text: `No publishers found for "${query}"` }] };
      }
      const results: string[] = [];
      for (const row of rows.slice(1)) { // skip header
        const cells = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || [];
        const texts = cells.map(c => c.replace(/<[^>]+>/g, "").trim());
        if (texts.length >= 3) {
          results.push(`• ${texts[0]} (Seller: ${texts[1]}, CPP: ${texts[2] || "N/A"})`);
        }
      }
      return { content: [{ type: "text", text: `Publisher search results for "${query}":\n\n${results.join("\n")}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error searching publisher: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: Get Publisher Offers ──
server.tool(
  "get_publisher_offers",
  "Get all marketplace offers for a publisher from Store Management Portal. Requires the seller ID.",
  { sellerId: z.string().describe("The Seller ID of the publisher") },
  async ({ sellerId }) => {
    try {
      const html = await smpFetch(`/Account/Applications/${sellerId}`);
      const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
      if (rows.length <= 1) {
        return { content: [{ type: "text", text: `No offers found for seller ${sellerId}` }] };
      }
      const results: string[] = [];
      for (const row of rows.slice(1)) {
        const cells = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi) || [];
        const texts = cells.map(c => c.replace(/<[^>]+>/g, "").trim());
        if (texts.length >= 2) {
          results.push(`• ${texts[0]} (${texts[1] || "Unknown type"})`);
        }
      }
      return { content: [{ type: "text", text: `${results.length} offers found:\n\n${results.join("\n")}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error getting offers: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: Save Meeting Note ──
server.tool(
  "save_meeting_note",
  "Save a meeting note/interaction for a partner. Stores in the local API which syncs to Cosmos DB.",
  {
    partnerId: z.string().describe("Partner OCP ID"),
    partnerName: z.string().describe("Partner name"),
    type: z.enum(["meeting", "email", "chat", "in-person", "other"]).describe("Type of interaction"),
    notes: z.string().describe("Meeting notes content"),
    actionItems: z.array(z.object({
      text: z.string(),
      assignee: z.string().optional(),
      dueDate: z.string().optional(),
    })).optional().describe("Action items from the meeting"),
  },
  async ({ partnerId, partnerName, type, notes, actionItems }) => {
    try {
      const interaction = {
        partnerId,
        partnerName,
        type,
        date: new Date().toISOString(),
        notes,
        actionItems: (actionItems || []).map(a => ({
          id: crypto.randomUUID(),
          text: a.text,
          assignee: a.assignee || "",
          dueDate: a.dueDate || "",
          status: "open",
        })),
      };
      const res = await fetch("http://localhost:3001/api/interactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(interaction),
      });
      if (!res.ok) throw new Error(`API ${res.status}`);
      const saved = await res.json();
      return { content: [{ type: "text", text: `Meeting note saved (ID: ${saved.id})\nPartner: ${partnerName}\nType: ${type}\nAction items: ${(actionItems || []).length}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error saving note: ${err.message}` }], isError: true };
    }
  }
);

// ── Tool: Get Partner Summary ──
server.tool(
  "get_partner_summary",
  "Get a comprehensive summary for a partner combining data from PMX CRM and interaction history. Great for meeting prep.",
  { partnerName: z.string().describe("Partner name to look up") },
  async ({ partnerName }) => {
    try {
      // Search PMX
      const searchResults = await pmxFetch("/account/search", { partnerName });
      const sorted = (searchResults as any[]).sort((a, b) => (b.score || 0) - (a.score || 0));
      const topMatch = sorted[0];
      if (!topMatch) {
        return { content: [{ type: "text", text: `No partner found matching "${partnerName}"` }] };
      }

      const sections: string[] = [];
      sections.push(`# Partner Summary: ${topMatch.name}`);
      sections.push(`MPN: ${topMatch.mpnId || "N/A"} | OCP: ${topMatch.ocpId} | Score: ${topMatch.score?.toFixed(1)}`);
      if (topMatch.pdms) sections.push(`PDMs: ${topMatch.pdms}`);
      if (topMatch.ptss) sections.push(`PTSs: ${topMatch.ptss}`);

      // Get projects
      try {
        const projects = await pmxFetch(`/account/${topMatch.ocpId}/projects`);
        if (Array.isArray(projects) && projects.length > 0) {
          sections.push(`\n## Active Projects (${projects.length})`);
          projects.forEach((p: any) => {
            sections.push(`• [${p.status}] ${p.description || p.id} — ${p.assignedTo || "Unassigned"}`);
          });
        } else {
          sections.push("\n## Projects\nNo active projects");
        }
      } catch {
        sections.push("\n## Projects\nUnable to fetch projects");
      }

      // Get interactions from local API
      try {
        const intRes = await fetch(`http://localhost:3001/api/partners/${topMatch.ocpId}/interactions`);
        if (intRes.ok) {
          const interactions = await intRes.json();
          if (interactions.length > 0) {
            sections.push(`\n## Recent Interactions (${interactions.length})`);
            interactions.slice(0, 5).forEach((i: any) => {
              sections.push(`• [${i.type}] ${new Date(i.date).toLocaleDateString()} — ${(i.notes || "").substring(0, 100)}`);
            });
          }
        }
      } catch {}

      return { content: [{ type: "text", text: sections.join("\n") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

// ── Start Server ──
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Meeting Insights MCP Server running on stdio");
}

main().catch(console.error);
