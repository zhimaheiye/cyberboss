const isReminder = message => message.kind === 'reminder' || message.kind === 'proactive';

function inboxSummary(messages) {
  let total = 0, unread = 0;
  const recentUnread = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!isReminder(message)) continue;
    total++;
    if (message.unread) {
      unread++;
      if (recentUnread.length < 3) recentUnread.push(message);
    }
  }
  return { total, unread, recentUnread };
}

function inboxPage(messages, beforeId, unreadOnly) {
  const limit = 25;
  const end = beforeId ? messages.findIndex(message => message.id === beforeId) : messages.length;
  const items = [];
  for (let i = end - 1; i >= 0; i--) {
    const message = messages[i];
    if (!isReminder(message) || (unreadOnly && !message.unread)) continue;
    if (items.length === limit) return { items, next: items.at(-1).id };
    items.push(message);
  }
  return { items, next: null, cursorExpired: end < 0 };
}

module.exports = { inboxSummary, inboxPage };
