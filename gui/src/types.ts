export type MessageRole = 'user' | 'assistant';
export type MessageStatus = 'streaming' | 'complete' | 'error' | 'cancelled';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export const DEFAULT_MODEL = 'gpt-6-luna';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface UsageSummary extends TokenUsage {
  month: string;
  requests: number;
  untrackedRequests: number;
}

export interface AiSettings {
  model: string;
  keyConfigured: boolean;
  keyHint: string;
  storage: 'encrypted' | 'session';
  /** 사이트 작업 백엔드: qa(저장소의 WebTestPilot qa) 또는 tour(OpenAI 사이트 투어) */
  backend?: 'qa' | 'tour';
  usage: UsageSummary;
}

export interface AgentStep {
  id: string;
  label: string;
  state: 'running' | 'complete';
}

export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  description: string;
  url?: string;
}

export interface BrowserAction {
  url: string;
  status: 'opening' | 'opened' | 'error';
  error?: string;
}

export interface Capture {
  id: string;
  url: string;
  index: number;
  createdAt: string;
}

export interface TourPlan {
  targetUrl: string;
  prompt: string;
  model: string;
  maxActions: number;
  loginEnabled?: boolean;
  state: 'pending' | 'running' | 'complete' | 'cancelled' | 'error';
}

export interface AgentActivity {
  phase: 'reading' | 'thinking' | 'acting' | 'finalizing' | 'complete';
  actionCount: number;
  visitedCount: number;
  url: string;
  detail?: string;
  /** qa 백엔드의 단계와 그 단계의 진행(예: 대화 3/8, 시나리오 5/40) */
  stage?: QaStage;
  progress?: string;
}

export type QaStage = 'sitemap' | 'explore' | 'run' | 'judge' | 'report';

/** 화면 속 대상 위치(CSS px, 페이지 화면 기준) */
export interface ScreenBox { x: number; y: number; w: number; h: number }

export interface LoginCredentials {
  username: string;
  password: string;
}

export type ReportResult =
  | { status: 'ready'; id: string; name: 'report.pdf'; size: number; updatedAt: string }
  | { status: 'missing' | 'error'; message: string };

export interface ChatMessage {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
  status?: MessageStatus;
  steps?: AgentStep[];
  findings?: Finding[];
  browserAction?: BrowserAction;
  model?: string;
  usage?: TokenUsage;
  source?: 'openai' | 'legacy' | 'local';
  captures?: Capture[];
  plan?: TourPlan;
  activity?: AgentActivity;
  report?: ReportResult;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatMessage[];
}

export type AgentEvent =
  | ({ type: 'status' } & AgentStep)
  | { type: 'delta'; text: string }
  | { type: 'finding'; finding: Finding }
  | { type: 'usage'; usage: TokenUsage }
  | { type: 'browser'; url: string; status: 'opened' | 'error'; error?: string }
  | { type: 'screenshot'; capture: Capture }
  | ({ type: 'activity' } & AgentActivity)
  | { type: 'report'; report: ReportResult }
  /** qa 탐색 화면(JPEG base64). 대화마다 id, 빈 data는 그 화면을 닫는다. 기록에 저장하지 않는다 */
  | { type: 'frame'; id: string; data: string; w?: number; h?: number }
  /** 다음 동작의 대상 위치. GUI가 커서를 그 자리로 옮겨 그린다(페이지에는 아무것도 그리지 않는다) */
  | { type: 'cursor'; id: string; action: string; label: string; box: ScreenBox }
  | { type: 'done' };
