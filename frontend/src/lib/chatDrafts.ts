// What was typed in a chat and not sent yet, kept while switching to another chat and back, like Discord and
// Slack. Only in this tab's memory: never saved to the device, so nothing typed outlives a reload or shows to
// whoever logs in next on a shared computer (lib/logout.ts clears it too).

const drafts = new Map<number, string>();

export function draftFor(conversationId: number): string {
  return drafts.get(conversationId) ?? "";
}

export function keepDraft(conversationId: number, text: string): void {
  if (text.trim()) drafts.set(conversationId, text);
  else drafts.delete(conversationId);
}

// Whether a chat has something typed and not sent, for the chat list
export function hasDraft(conversationId: number): boolean {
  return drafts.has(conversationId);
}

export function clearDrafts(): void {
  drafts.clear();
}
