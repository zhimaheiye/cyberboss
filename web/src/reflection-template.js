export const reflectionSections = [
  { title: '本次我想记录的核心触动', fields: [{ key: 'core' }] },
  {
    title: '破｜看见',
    guide: '从真正触动你的地方开始。',
    fields: [
      { key: 'before', label: '1. 我以前以为：' },
      { key: 'now', label: '2. 现在我看见：' },
      { key: 'idea', label: '3. 最触动我的一句话 / 一个观点是：' },
    ],
  },
  {
    title: '立｜内化',
    guide: '让新的认知长进自己的生活。',
    fields: [
      { key: 'experience', label: '1. 它让我联想到的经验 / 旧知识是：' },
      { key: 'explanation', label: '2. 如果用自己的话解释，我会这样说：' },
      { key: 'application', label: '3. 我想把它放进自己的生活系统里，可以怎么做？' },
    ],
  },
  {
    title: '行｜行动',
    guide: '用行为检验是否真的发生改变。',
    fields: [
      { key: 'attempt', label: '1. 我接下来最想尝试的一件事：' },
      { key: 'actions', label: '2. 我要把它落实成哪些具体动作？' },
      { key: 'change', label: '3. 我怎么判断自己真的有改变？' },
    ],
  },
  {
    title: '回看｜反馈',
    fields: [{ key: 'feedback', label: '这一轮实践后，我的新发现是：' }],
  },
];

// Each answer is a Markdown blockquote, so pasted headings and blank lines
// stay inside that answer when the note is opened in the form again.
const slots = reflectionSections.flatMap(section => section.fields.map((field, index) => ({
  key: field.key,
  headings: [
    index === 0 && '## ' + section.title,
    index === 0 && section.guide,
    field.label && (section.fields.length > 1 ? '### ' : '') + field.label,
  ].filter(Boolean),
})));

export function reflectionMarkdown(values) {
  const blocks = ['日期：' + values.date, '书 / 播客 / 主题：' + values.topic];
  for (const { key, headings } of slots) {
    blocks.push(...headings);
    if (values[key]) blocks.push(values[key].replace(/\r\n/g, '\n').split('\n').map(line => line ? '> ' + line : '>').join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

export function readReflection(text) {
  if (!text?.startsWith('日期：')) return null;
  const blocks = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n\n');
  const dateLine = /^日期：(\d{4,}-\d{2}-\d{2}|)$/.exec(blocks[0]);
  const topicLine = /^书 \/ 播客 \/ 主题：(.*)$/.exec(blocks[1] || '');
  if (!dateLine || !topicLine) return null;
  const values = { date: dateLine[1], topic: topicLine[1] };
  let index = 2;
  for (const { key, headings } of slots) {
    for (const block of headings) {
      if (block !== blocks[index++]) return null;
    }
    const answer = blocks[index];
    if (answer?.startsWith('>')) {
      const lines = answer.split('\n');
      if (!lines.every(line => line === '>' || line.startsWith('> '))) return null;
      values[key] = lines.map(line => line.slice(2)).join('\n');
      index++;
    }
  }
  return index === blocks.length ? values : null;
}

export function reflectionName(values) {
  const subject = (values.topic.trim() || values.core?.trim().split('\n')[0] || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/gu, ' ').replace(/\.{2,}/g, ' ').trim();
  const shortSubject = Array.from(subject).slice(0, 60).join('').replace(/[.\s]+$/u, '');
  return ['破立行', values.date, shortSubject].filter(Boolean).join(' · ') + '.md';
}
