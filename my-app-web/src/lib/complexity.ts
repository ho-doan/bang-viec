import type { AgentCliKey, Board, Card, CliAgent, Complexity, Priority } from '@/types/kanban';

export const COMPLEXITY_ORDER: Complexity[] = ['trivial', 'simple', 'medium', 'complex'];

export function inferComplexityFromCard(
  priority: Priority,
  labelNames: string[],
  title: string
): Complexity {
  const hay = `${labelNames.join(' ')} ${title}`.toLowerCase();
  if (
    hay.includes('kiến trúc') ||
    hay.includes('architecture') ||
    hay.includes('migration') ||
    hay.includes('race') ||
    hay.includes('bảo mật') ||
    hay.includes('security') ||
    hay.includes('hiệu năng')
  ) {
    return 'complex';
  }
  if (
    hay.includes('tài liệu') ||
    hay.includes('docs') ||
    hay.includes('typo') ||
    hay.includes('phản hồi') ||
    hay.includes('copy')
  ) {
    return 'trivial';
  }
  if (
    hay.includes('test') ||
    hay.includes('kiểm thử') ||
    hay.includes('phím tắt') ||
    hay.includes('css')
  ) {
    return 'simple';
  }
  if (priority === 'urgent') return 'complex';
  if (priority === 'high') return 'medium';
  if (priority === 'low') return 'simple';
  return 'medium';
}

export function agentMatchesComplexity(agent: CliAgent, complexity?: Complexity): boolean {
  if (!complexity) return true;
  const levels = agent.complexityLevels ?? [];
  if (levels.length === 0) return true;
  return levels.includes(complexity);
}

export function agentMatchesLabels(agent: CliAgent, cardLabelNames: string[]): boolean {
  if (cardLabelNames.length === 0) return false;
  return agent.preferredLabels.some((pref) =>
    cardLabelNames.includes(pref.toLowerCase())
  );
}

export function getCardLabelNames(card: Card, board: Board): string[] {
  return card.labelIds
    .map((lid) => board.labels.find((l) => l.id === lid)?.name.toLowerCase())
    .filter((name): name is string => Boolean(name));
}

export function getAgentMatchScore(
  agent: CliAgent,
  card: Card,
  board: Board
): { score: number; complexityMatch: boolean; labelMatch: boolean } {
  const complexity = card.complexity ?? 'medium';
  const labelNames = getCardLabelNames(card, board);
  const complexityMatch = agentMatchesComplexity(agent, complexity);
  const labelMatch = agentMatchesLabels(agent, labelNames);
  const score = (complexityMatch ? 2 : 0) + (labelMatch ? 1 : 0);
  return { score, complexityMatch, labelMatch };
}

export function getRecommendedAgents(
  card: Card,
  board: Board,
  agents: CliAgent[]
): CliAgent[] {
  return agents
    .map((agent) => ({ agent, ...getAgentMatchScore(agent, card, board) }))
    .filter((item) => item.complexityMatch)
    .sort((a, b) => b.score - a.score)
    .map((item) => item.agent);
}

export function pickBestAgentByComplexity(
  card: Card,
  board: Board,
  agents: CliAgent[],
  queueOrder: AgentCliKey[]
): CliAgent | null {
  const queued = queueOrder
    .map((id) => agents.find((a) => a.id === id))
    .filter((a): a is CliAgent => Boolean(a && a.status === 'queued'));

  if (queued.length === 0) return null;

  // Score keeps FIFO tie-breaking since queued is ordered by queueOrder
  let best: CliAgent | null = null;
  let bestScore = -1;
  for (const agent of queued) {
    const { score } = getAgentMatchScore(agent, card, board);
    if (score > bestScore) {
      bestScore = score;
      best = agent;
    }
  }
  return best || queued[0];
}
