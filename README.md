# Meeting Insights Dashboard

A unified dashboard for tracking partner meetings, notes, and action items across multiple data sources. Built for the MCP Contest — demonstrates connecting multiple data sources via MCP to solve a real workflow problem.

## Problem

Microsoft partner-facing roles manage dozens of partner meetings weekly across PMX CRM, Store Management Portal, Cosmos DB, and M365. Context-switching between partners is painful without quick summaries, and meeting notes must be manually duplicated across systems.

## Solution

A single dashboard that combines all data sources with an MCP server for AI-powered queries.

```
Frontend (Astro + React + Tailwind)  →  API Server (Express)  →  Data Sources
                                                                    ├── PMX/APIM (CRM)
                                                                    ├── Store Management Portal
                                                                    ├── Cosmos DB
                                                                    └── WorkIQ (M365)
```

## Quick Start

### 1. Start the API Server
```bash
cd server
npm install
# Edit .env with your PMX subscription key
npm run dev
```

### 2. Start the Frontend
```bash
npm install
npm run dev
# Open http://localhost:4321
```

### 3. MCP Server (for Copilot CLI integration)
```bash
cd mcp-server
npm install
npm run build
```

Add to your MCP config:
```json
{
  "servers": {
    "meeting-insights": {
      "type": "stdio",
      "command": "node",
      "args": ["path/to/mcp-server/dist/index.js"],
      "env": {
        "PMX_SUBSCRIPTION_KEY": "your-key",
        "SMP_AUTH_COOKIE": "optional-smp-cookie"
      }
    }
  }
}
```

## Features

- **Partner Search** — Search PMX CRM for partner accounts by name
- **Meeting Prep** — Combined view of projects, history, and action items
- **Meeting Notes** — Rich text editor with image paste/drag support
- **Action Items** — Track with assignee, due date, and status
- **MCP Server** — 6 tools for natural language partner queries

## MCP Tools

| Tool | Description |
|------|-------------|
| `search_partner` | Search for partners in PMX CRM |
| `get_partner_projects` | Get projects for a partner |
| `search_publisher` | Search Store Management Portal |
| `get_publisher_offers` | Get marketplace offers |
| `save_meeting_note` | Save notes with action items |
| `get_partner_summary` | Comprehensive meeting prep summary |
