import type { Priority } from '@/types/kanban';

export interface ParsedJiraTicket {
  ticketKey: string | null;
  title: string;
  description: string;
  priority: Priority;
  labels: string[];
  repoUrl?: string | null;
  baseBranch?: string | null;
}

function normalizePriority(raw?: string): Priority {
  const s = (raw || '').toLowerCase();
  if (s.includes('urgent') || s.includes('highest') || s.includes('blocker') || s.includes('critical') || s.includes('khẩn')) {
    return 'urgent';
  }
  if (s.includes('high') || s.includes('cao')) return 'high';
  if (s.includes('low') || s.includes('lowest') || s.includes('trivial') || s.includes('thấp')) {
    return 'low';
  }
  return 'medium';
}

function extractAdfText(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'object') {
    const obj = node as { text?: string; content?: unknown[] };
    const out: string[] = [];
    if (typeof obj.text === 'string') out.push(obj.text);
    if (Array.isArray(obj.content)) {
      for (const child of obj.content) {
        const t = extractAdfText(child);
        if (t) out.push(t);
      }
    }
    return out.join(' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function parseJiraInput(raw: string): ParsedJiraTicket[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  // 1) Try JSON format (Jira REST API { issues: [...] } or plain array)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json = JSON.parse(trimmed);
      const list = Array.isArray(json)
        ? json
        : Array.isArray(json?.issues)
        ? json.issues
        : [];

      const parsed: ParsedJiraTicket[] = [];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        const fields = item.fields || item;
        const title = String(fields.summary || fields.title || item.key || '').trim();
        if (!title) continue;
        const key = item.key || item.ticketKey || fields.issueKey || null;
        const desc = extractAdfText(fields.description || '');
        const prioRaw =
          typeof fields.priority === 'string'
            ? fields.priority
            : fields.priority?.name || '';
        const labels = Array.isArray(fields.labels)
          ? fields.labels.map(String).filter(Boolean).slice(0, 5)
          : [];
        const repoUrl = fields.repoUrl ?? item.repoUrl;
        const baseBranch = fields.baseBranch ?? item.baseBranch;
        parsed.push({
          ticketKey: key ? String(key).trim() : null,
          title,
          description: desc,
          priority: normalizePriority(prioRaw),
          labels,
          ...(typeof repoUrl === 'string' ? { repoUrl: repoUrl.trim() || null } : {}),
          ...(typeof baseBranch === 'string' ? { baseBranch: baseBranch.trim() || null } : {}),
        });
      }
      if (parsed.length > 0) return parsed;
    } catch {
      // Fall through to CSV / plain lines
    }
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  // 2) Try CSV format if header row mentions summary / issue key
  const firstLower = lines[0].toLowerCase();
  if (
    lines.length >= 2 &&
    lines[0].includes(',') &&
    (firstLower.includes('summary') || firstLower.includes('issue key') || firstLower.includes('tiêu đề'))
  ) {
    const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
    const idxKey = headers.findIndex((h) => h.includes('key') || h.includes('mã'));
    const idxTitle = headers.findIndex((h) => h.includes('summary') || h.includes('title') || h.includes('tiêu đề'));
    const idxDesc = headers.findIndex((h) => h.includes('desc') || h.includes('mô tả'));
    const idxPrio = headers.findIndex((h) => h.includes('prio') || h.includes('ưu tiên'));
    const idxLabels = headers.findIndex((h) => h.includes('label') || h.includes('nhãn'));

    const parsed: ParsedJiraTicket[] = [];
    for (let i = 1; i < lines.length; i++) {
      const cols = splitCsvLine(lines[i]);
      const title = (idxTitle >= 0 ? cols[idxTitle] : cols[0] || '').trim();
      if (!title) continue;
      const key = idxKey >= 0 ? cols[idxKey]?.trim() || null : null;
      const description = idxDesc >= 0 ? cols[idxDesc]?.trim() || '' : '';
      const priority = normalizePriority(idxPrio >= 0 ? cols[idxPrio] : '');
      const labels =
        idxLabels >= 0 && cols[idxLabels]
          ? cols[idxLabels]
              .split(/[;|]/)
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 5)
          : [];
      parsed.push({ ticketKey: key, title, description, priority, labels });
    }
    if (parsed.length > 0) return parsed;
  }

  // 3) Plain text lines: "PROJ-101: Title | optional description" or "- Title"
  return lines.map((rawLine) => {
    const cleaned = rawLine.replace(/^[-*•]\s*/, '').trim();
    const pipeSplit = cleaned.split('|');
    const head = pipeSplit[0].trim();
    const desc = pipeSplit.slice(1).join('|').trim();
    const keyMatch = head.match(/^([A-Z][A-Z0-9]+-\d+)\s*[:\-–]\s*(.+)$/);
    if (keyMatch) {
      return {
        ticketKey: keyMatch[1],
        title: keyMatch[2].trim(),
        description: desc,
        priority: 'medium',
        labels: [],
      };
    }
    return {
      ticketKey: null,
      title: head,
      description: desc,
      priority: 'medium',
      labels: [],
    };
  });
}

export function buildAgentCommand(template: string, ticketKey: string | null | undefined, title: string, description: string): string {
  const prompt = `${ticketKey ? `[${ticketKey}] ` : ''}${title}${description ? ` — ${description.slice(0, 220)}` : ''}`
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
  return template.replace('{{prompt}}', prompt);
}
