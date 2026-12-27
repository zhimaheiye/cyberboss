const path = require('node:path');
const fs = require('node:fs');

const guide = path.join(__dirname,'../../docs/features/local-data.md');
const fileName = 'CYBERBOSS-DATA.md';
function installGuide(dir) {
  const file = path.join(dir,fileName);
  const text = fs.readFileSync(guide,'utf8');
  // Never replace a user-authored file. Refresh previously generated copies only.
  const prefix = '<!-- cyberboss-data-guide ';
  const hash = s => require('node:crypto').createHash('sha256').update(s).digest('hex');
  const content = prefix + hash(text) + ' -->\n' + text;
  if (fs.existsSync(file)) {
    if (fs.lstatSync(file).isSymbolicLink()) return;
    const current = fs.readFileSync(file,'utf8');
    if (current === content) return;
    const body = current.slice(current.indexOf('\n') + 1);
    if (current.replace(/\r\n/g,'\n') !== text.replace(/\r\n/g,'\n') &&
        current !== prefix + hash(body) + ' -->\n' + body) return;
    const temp = file + '.' + require('node:crypto').randomUUID() + '.tmp';
    fs.writeFileSync(temp,content,{flag:'wx',mode:0o600});
    if (fs.readFileSync(file,'utf8') === current) fs.renameSync(temp,file);
    else fs.unlinkSync(temp);
  } else fs.writeFileSync(file,content,{flag:'wx',mode:0o600});
}
const actions = {
  'note.write':'name,text,expectedText? (required if present)',
  'note.rename':'from,to', 'note.merge':'from,to', 'note.dedupe':'from,to',
  'tool.merge':'from,to,fromVersion,toVersion',
  'tool.save':'input: tool fields', 'resource.save':'input: {id?,version?,item,requestId?}',
  'resource.observe':'input: {id,version,event}', 'goal.save':'input: goal fields; preserve existing taskIds',
  'habit.save':'input: habit fields', 'habit.checkin':'input: {id,start,version,status?,note?}',
  'habit.range':'input: {id,from,to,status,revision,onlyMissing?}', 'checklist.save':'input: {id?,version?,title,steps}',
  'music.save':'input: {id?,version?,title,artist?,group?,link?,note?}',
  'answer.import':'input: {pool,rows:[{text,enabled?}]}', 'scenario.save':'input: {revision,scenarios}',
  'matrix.save':'input: {revision,matrix}',
};
function catalog(dir) {
  return {version:1,dir,moraine:require('./moraine').installation().dir,guide,
    commands:['schema','duplicates','preview PLAN','apply PLAN PREVIEW_ID','rollback BATCH_ID','recover',
      'backup NEW_FOLDER','verify BACKUP','restore BACKUP NEW_FOLDER'],
    plan:{version:1,operations:[{op:'note.write',name:'example.md',text:'example'}]},actions};
}
function duplicates(dir) {
  const { fileHash } = require('./data-backup');
  const group = (rows,key) => {
    const map = new Map();
    for (const row of rows) {
      const k = key(row);
      if (!k) continue;
      if (!map.has(k)) map.set(k,[]);
      map.get(k).push(row);
    }
    return [...map.values()].filter(rows => rows.length > 1);
  };
  const folder = path.join(dir,'memory');
  const notes = fs.readdirSync(folder,{withFileTypes:true}).filter(f => f.isFile() && f.name.endsWith('.md')).map(f => f.name);
  const tools = new (require('./toolbox').Toolbox)({dir}).load().tools.filter(t => !t.archived);
  const candidates = key => group(tools,key).map(g => g.map(({id,version}) => ({id,version})));
  return {identicalNotes:group(notes,n => fileHash(path.join(folder,n))),
    sameLocator:candidates(t => t.locator?.trim()),sameTitle:candidates(t => t.title.normalize('NFKC').trim().toLowerCase())};
}
module.exports = {catalog,installGuide,duplicates,fileName};
