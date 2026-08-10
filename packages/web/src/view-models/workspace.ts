import type {
  CollaborativeEditSessionDetail,
  ConversationQuestionTurn,
} from '@agentboard/contracts';

export function openQuestion(workspace: CollaborativeEditSessionDetail): ConversationQuestionTurn | null {
  const questionId = workspace.openQuestionId;
  if (!questionId) return null;
  const question = workspace.conversation.find(
    (turn): turn is ConversationQuestionTurn => turn.kind === 'question' && turn.id === questionId && turn.status === 'open',
  );
  return question ?? null;
}

export function canApprove(workspace: CollaborativeEditSessionDetail): boolean {
  return workspace.status === 'draft_ready' && workspace.proposal !== null;
}

export function pollingRequired(status: CollaborativeEditSessionDetail['status']): boolean {
  return status === 'queued' || status === 'agent_working' || status === 'publishing';
}
