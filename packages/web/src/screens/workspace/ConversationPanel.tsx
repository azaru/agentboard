import { useState } from 'react';
import type {
  CollaborativeEditSessionDetail,
  ConversationTurn,
  ConversationQuestionTurn,
  AnswerCollaborativeEditInput,
} from '@agentboard/contracts';
import { InlineNotice } from '../../components/Feedback.js';
import { Field, TextArea } from '../../components/Field.js';
import { Panel } from '../../components/Panel.js';
import { toUserFacingError } from '../../api/client.js';
import { createIdempotencyKey } from '../../view-models/idempotency.js';
import { openQuestion } from '../../view-models/workspace.js';
import { EvidenceList } from './Evidence.js';
import { formatDate } from './formatters.js';

interface ConversationPanelProps {
  workspace: CollaborativeEditSessionDetail;
  question: ReturnType<typeof openQuestion>;
  busy: boolean;
  onAnswer(input: AnswerCollaborativeEditInput): Promise<void>;
}

export function ConversationPanel({ workspace, question, busy, onAnswer }: ConversationPanelProps) {
  return (
    <Panel title="Conversation" eyebrow={`${workspace.conversation.length} turn${workspace.conversation.length === 1 ? '' : 's'}`}>
      <div className="timeline">
        {workspace.conversation.length === 0
          ? <div className="muted-block">The runner has not asked a question yet.</div>
          : workspace.conversation.map((turn) => <ConversationTurnView key={turn.id} turn={turn} />)}
      </div>
      {question ? <AnswerForm key={question.id} question={question} busy={busy} onAnswer={onAnswer} /> : null}
    </Panel>
  );
}

function ConversationTurnView({ turn }: { turn: ConversationTurn }) {
  const isAgent = turn.kind === 'question';
  const content = isAgent ? <AgentQuestion turn={turn} /> : <p>{turn.answer}</p>;

  return (
    <article className={`timeline-item timeline-item--${isAgent ? 'agent' : 'human'}`}>
      <div className="timeline-item__marker" aria-hidden="true">{isAgent ? '✦' : '↗'}</div>
      <div className="timeline-item__body">
        <TurnMeta turn={turn} />
        <div className="timeline-item__content">{content}</div>
      </div>
    </article>
  );
}

function TurnMeta({ turn }: { turn: ConversationTurn }) {
  const isAgent = turn.kind === 'question';
  return (
    <div className="timeline-item__meta">
      <strong>{isAgent ? 'Agent' : 'You'}</strong>
      <span>{formatDate(turn.createdAt)}</span>
      {isAgent ? <QuestionState status={turn.status} /> : null}
    </div>
  );
}

function QuestionState({ status }: { status: ConversationQuestionTurn['status'] }) {
  return <span className={`question-state question-state--${status}`}>{status === 'open' ? 'Needs answer' : 'Answered'}</span>;
}

function AgentQuestion({ turn }: { turn: ConversationQuestionTurn }) {
  return <>
    <p>{turn.prompt}</p>
    <span className="rationale">{turn.rationale}</span>
    {turn.evidence.length ? <EvidenceList evidence={turn.evidence} /> : null}
  </>;
}

interface AnswerFormProps {
  question: ConversationQuestionTurn;
  busy: boolean;
  onAnswer(input: AnswerCollaborativeEditInput): Promise<void>;
}

function AnswerForm({ question, busy, onAnswer }: AnswerFormProps) {
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey] = useState(() => createIdempotencyKey(`answer-${question.id}`));

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalizedAnswer = answer.trim();
    if (!normalizedAnswer) {
      setError('Write an answer before sending it to the agent.');
      return;
    }
    setError(null);
    try {
      await onAnswer({
        questionId: question.id,
        answer: normalizedAnswer,
        idempotencyKey,
      });
      setAnswer('');
    } catch (reason: unknown) {
      setError(toUserFacingError(reason).message);
    }
  }

  return (
    <form className="answer-form" onSubmit={submit}>
      <div className="answer-form__heading">
        <span className="eyebrow">Your turn</span>
        <strong>Answer this question</strong>
      </div>
      <Field label="Answer">
        <TextArea
          value={answer}
          onChange={(event) => setAnswer(event.target.value)}
          placeholder="Give the agent the business context it needs…"
          rows={4}
          disabled={busy}
        />
      </Field>
      {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
      <div className="form-actions">
        <span className="field__hint">One answer creates one new agent job.</span>
        <button className="button button--primary" type="submit" disabled={busy}>
          {busy ? 'Sending…' : 'Send answer'}
        </button>
      </div>
    </form>
  );
}
