import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { ChatMessage, Report } from 'shared';
import { fetchChat, sendChat } from '../api';
import { formatDate } from '../reportFormat';
import { ClaimText } from './ReportView';

// What each tool call is shown as while a turn runs; the server sends only the tool's name.
const stepLabels: Record<string, string> = {
  getReport: 'Reading the report',
  getPackageData: 'Fetching package data',
  checkVulnerabilities: 'Checking known vulnerabilities',
  searchPackages: 'Searching npm',
};

// Questions about the latest version of the owner's saved report, answered from fetched data.
export function ChatPanel({ id, report }: { id: string; report: Report }) {
  const queryClient = useQueryClient();
  const messages = useQuery({ queryKey: ['chat', id], queryFn: () => fetchChat(id) });
  const [question, setQuestion] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const send = useMutation({
    mutationFn: (message: string) =>
      sendChat(id, message, (tool) => setSteps((shown) => [...shown, tool])),
    onMutate: () => setSteps([]),
    // The server stored the question and the reply: show the same without reading them again.
    onSuccess: (reply, text) => {
      append(text, reply);
      setQuestion('');
    },
    // A refused turn stored nothing and a failed one only the question: read what the server has.
    onError: () => queryClient.invalidateQueries({ queryKey: ['chat', id] }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['usage'] }),
  });

  function append(text: string, reply: ChatMessage) {
    const asked: ChatMessage = {
      role: 'user',
      text,
      evidence: null,
      answered: null,
      createdAt: new Date().toISOString(),
    };
    queryClient.setQueryData<ChatMessage[]>(['chat', id], (shown = []) => [...shown, asked, reply]);
  }

  return (
    <section className="panel stack chat" aria-label="Chat about this report">
      <h3>Ask about this report</h3>
      <ol className="chat-messages">
        {messages.data?.map((message, i) => (
          <MessageItem key={i} message={message} report={report} />
        ))}
        {send.isPending && (
          <li className="chat-user">
            <p>{send.variables}</p>
          </li>
        )}
      </ol>
      {send.isPending && (
        <ul className="chat-steps hint" aria-label="Steps">
          <li>Working...</li>
          {steps.map((tool, i) => (
            <li key={i}>{stepLabels[tool] ?? tool}</li>
          ))}
        </ul>
      )}
      {send.error && (
        <p className="errors" role="alert">
          {send.error.message}
        </p>
      )}
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (question.trim()) send.mutate(question);
        }}
      >
        <label htmlFor="chat-question">Your question</label>
        <textarea
          id="chat-question"
          rows={2}
          maxLength={2000}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
        />
        <p className="hint">
          Messages are stored with this report and deleted with it. Do not paste a package.json or
          anything private.
        </p>
        <button type="submit" disabled={send.isPending || !question.trim()}>
          Ask
        </button>
      </form>
    </section>
  );
}

function MessageItem({ message, report }: { message: ChatMessage; report: Report }) {
  if (message.role === 'user') {
    return (
      <li className="chat-user">
        <p>{message.text}</p>
      </li>
    );
  }
  const newer = newerData(message, report);
  return (
    <li className="chat-reply">
      {message.answered === false && <p className="hint">Not answered by the data</p>}
      <p>
        <ClaimText claim={{ text: message.text, evidence: message.evidence ?? [] }} />
      </p>
      {newer && (
        <p className="hint">
          Based on data fetched on {formatDate(newer.reply)}; the report shows data from{' '}
          {formatDate(newer.report)}. Refresh the report to update it.
        </p>
      )}
    </li>
  );
}

// The reply's newest fetch date when it is a later UTC day than the report's newest data.
function newerData(message: ChatMessage, report: Report) {
  const day = (iso: string) => iso.slice(0, 10);
  const latest = (dates: string[]) => dates.reduce((a, b) => (a > b ? a : b), '');
  const reply = latest((message.evidence ?? []).map((e) => e.fetchedAt));
  const shown = latest(report.sources.map((s) => s.fetchedAt));
  return reply && day(reply) > day(shown) ? { reply, report: shown } : null;
}
