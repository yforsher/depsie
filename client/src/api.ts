import type {
  ApiKey,
  ChatMessage,
  CreatedApiKey,
  FeaturesResponse,
  Me,
  OwnedReport,
  ReportRequest,
  ReportResponse,
  ReportSummary,
  SavedReport,
  SharedReport,
  UsageResponse,
  WatchState,
} from 'shared';

async function serverError(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

// 400, 429 and 503 bodies say what to change or why; 502 details are for the server log, not the
// user.
async function errorMessage(res: Response): Promise<string> {
  switch (res.status) {
    case 400:
      return `The request was not accepted: ${await serverError(res)}`;
    case 429:
    case 503:
      return `${await serverError(res)} Please try again later.`;
    case 502:
      return 'The AI could not produce a valid report this time. Please try again.';
    default:
      return `The report could not be generated (status ${res.status}).`;
  }
}

export async function fetchReport(request: ReportRequest): Promise<ReportResponse> {
  const res = await fetch('/api/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<ReportResponse>;
}

export async function fetchFeatures(): Promise<FeaturesResponse> {
  const res = await fetch('/api/features');
  if (!res.ok) throw new Error(`Feature flags failed with status ${res.status}`);
  return res.json() as Promise<FeaturesResponse>;
}

// The signed-in user, or null when nobody is, or when accounts is not on for this visitor (404).
export async function fetchMe(): Promise<Me | null> {
  const res = await fetch('/api/me');
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Reading the signed-in user failed with status ${res.status}`);
  return res.json() as Promise<Me | null>;
}

// Creates the share link of a saved report (POST), or revokes it (DELETE, owners only). Any failure
// means the report is gone, expired or not the caller's: one message covers them all.
export async function changeShareLink(id: string, method: 'POST' | 'DELETE'): Promise<SavedReport> {
  const res = await fetch(`/api/reports/${id}/share`, { method });
  if (!res.ok) throw new Error('The link could not be changed. The report may have expired.');
  return res.json() as Promise<SavedReport>;
}

// A report by its share link, or null when the link does not exist or has expired (404).
export async function fetchSharedReport(shareId: string): Promise<SharedReport | null> {
  const res = await fetch(`/api/s/${shareId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The report could not be loaded (status ${res.status}).`);
  return res.json() as Promise<SharedReport>;
}

// Deletes an anonymous report by its share link.
export async function deleteSharedReport(shareId: string): Promise<void> {
  const res = await fetch(`/api/s/${shareId}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('The report could not be deleted. It may already be gone.');
}

// The signed-in user's AI usage per day over the last 30 days, and today's spend against the cap.
export async function fetchUsage(): Promise<UsageResponse> {
  const res = await fetch('/api/usage');
  if (!res.ok) throw new Error(`Your usage could not be loaded (status ${res.status}).`);
  return res.json() as Promise<UsageResponse>;
}

// The signed-in user's saved reports, most recently updated first.
export async function fetchReports(): Promise<ReportSummary[]> {
  const res = await fetch('/api/reports');
  if (!res.ok) throw new Error(`Your reports could not be loaded (status ${res.status}).`);
  return res.json() as Promise<ReportSummary[]>;
}

// Deletes the owner's report with all its versions.
export async function deleteReport(id: string): Promise<void> {
  const res = await fetch(`/api/reports/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('The report could not be deleted. It may already be gone.');
}

// Runs the report again with its saved inputs; returns the new version. Limits and AI failures
// read as they do for a new report.
export async function refreshReport(id: string): Promise<OwnedReport> {
  const res = await fetch(`/api/reports/${id}/refresh`, { method: 'POST' });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<OwnedReport>;
}

// The signed-in owner's report, the given version or else the latest, or null when it is not
// found (404: missing, expired, not theirs, or no such version).
export async function fetchOwnedReport(id: string, version?: number): Promise<OwnedReport | null> {
  const res = await fetch(`/api/reports/${id}${version ? `?version=${version}` : ''}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The report could not be loaded (status ${res.status}).`);
  return res.json() as Promise<OwnedReport>;
}

// The owner's watch of a report: the switch, the findings and the pending proposal.
export async function fetchWatch(id: string): Promise<WatchState> {
  const res = await fetch(`/api/reports/${id}/watch`);
  if (!res.ok) throw new Error(`The watch could not be loaded (status ${res.status}).`);
  return res.json() as Promise<WatchState>;
}

export async function setWatch(id: string, enabled: boolean): Promise<void> {
  const res = await fetch(`/api/reports/${id}/watch`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) throw new Error(`The watch could not be changed (status ${res.status}).`);
}

// Approving appends the proposal as the report's next version, which is returned.
export async function approveProposal(id: string): Promise<OwnedReport> {
  const res = await fetch(`/api/reports/${id}/watch/approve`, { method: 'POST' });
  if (!res.ok) throw new Error(`The proposal could not be approved (status ${res.status}).`);
  return res.json() as Promise<OwnedReport>;
}

// "Update the current packages": a new version comparing the ranked packages at their latest
// versions; its errors read as a refresh's (429 for the hourly or daily limit).
export async function updatePackages(id: string): Promise<OwnedReport> {
  const res = await fetch(`/api/reports/${id}/watch/update`, { method: 'POST' });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<OwnedReport>;
}

export async function dismissProposal(id: string): Promise<void> {
  const res = await fetch(`/api/reports/${id}/watch/dismiss`, { method: 'POST' });
  if (!res.ok) throw new Error(`The proposal could not be dismissed (status ${res.status}).`);
}

// The chat about the owner's report, oldest message first.
export async function fetchChat(id: string): Promise<ChatMessage[]> {
  const res = await fetch(`/api/reports/${id}/chat`);
  if (!res.ok) throw new Error(`The chat could not be loaded (status ${res.status}).`);
  return res.json() as Promise<ChatMessage[]>;
}

// One chat turn. Refusals (400, 429, 503) come before the stream as JSON; then the server sends
// server-sent events: a step per tool call, then the reply or an error.
export async function sendChat(
  id: string,
  message: string,
  onStep: (tool: string) => void,
): Promise<ChatMessage> {
  const res = await fetch(`/api/reports/${id}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (!res.ok) {
    if ([400, 429, 503].includes(res.status)) throw new Error(await serverError(res));
    throw new Error(`The message could not be sent (status ${res.status}).`);
  }
  for await (const { event, data } of serverEvents(res.body!)) {
    if (event === 'step') onStep((data as { tool: string }).tool);
    if (event === 'reply') return data as ChatMessage;
    if (event === 'error') throw new Error((data as { error: string }).error);
  }
  throw new Error('The chat turn ended without a reply. Please try again.');
}

// Each `event:` and `data:` block of a server-sent event stream, as it arrives.
async function* serverEvents(body: ReadableStream<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) yield { event, data: JSON.parse(data) as unknown };
    }
  }
}

// The signed-in user's API keys for the MCP endpoint, never the keys themselves.
export async function fetchApiKeys(): Promise<ApiKey[]> {
  const res = await fetch('/api/keys');
  if (!res.ok) throw new Error(`Your API keys could not be loaded (status ${res.status}).`);
  return res.json() as Promise<ApiKey[]>;
}

// The new key is in this answer only.
export async function createApiKey(name: string): Promise<CreatedApiKey> {
  const res = await fetch('/api/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  if (!res.ok)
    throw new Error('The key could not be created. Give it a name of 1 to 50 characters.');
  return res.json() as Promise<CreatedApiKey>;
}

export async function revokeApiKey(id: string): Promise<void> {
  const res = await fetch(`/api/keys/${id}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('The key could not be revoked. It may already be gone.');
}
