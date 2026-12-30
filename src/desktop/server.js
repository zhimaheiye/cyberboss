const http = require("http");
const fs = require("fs");
const path = require("path");
const { DesktopApp } = require("./app");
const { writeJson } = require("./store");
const { CHAT_BODY_LIMIT, readChatImage } = require("./chat-images");
const { compileFrontend } = require("./frontend");
const { readRunHistory } = require("./run-history");
const { readRelationshipGraph } = require("./relationship-graph");
const { inboxPage } = require("./inbox");
const { HabitConflict } = require('./habits');
const { DecisionMatrixConflict } = require('./decision-matrices');
const { WishConflict } = require('./wishes');

async function startDesktop(config) {
  // rrule's floating wall-clock dates are evaluated from a stable UTC host zone.
  process.env.TZ = "UTC";
  const port = Number(process.env.CYBERBOSS_DESKTOP_PORT || 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("工作台端口无效");
  const origin = `http://127.0.0.1:${port}`;
  const dir = path.resolve(process.env.CYBERBOSS_DESKTOP_DIR || path.join(__dirname, "../../data/desktop"));
  const publicDir = path.resolve(__dirname, "../../web");
  const frontend = await compileFrontend();
  const clients = new Set();
  let app, notifyTimer, releaseData;
  const changed = () => {
    if (notifyTimer) return;
    notifyTimer = setTimeout(() => {
      notifyTimer = null;
      for (const client of clients) client.write(`data: ${Date.now()}\n\n`);
    }, 250);
  };
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.host !== `127.0.0.1:${port}`) return json(res, 403, { error: "仅接受本机工作台地址" });
      if (req.headers.origin && req.headers.origin !== origin) return json(res, 403, { error: "拒绝跨站请求" });
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Security-Policy", "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'self' https://player.bilibili.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      if (!app) return json(res, 503, { error: "工作台正在启动" });
      const url = new URL(req.url, origin);
      if (url.pathname.startsWith("/api/")) {
        const token = app.store.data.apiToken;
        const auth = req.headers.authorization === `Bearer ${token}`;
        const cookie = String(req.headers.cookie || "").split(/;\s*/).includes(`cyberboss_desktop=${token}`);
        const imageRequest = req.method === "GET" && url.pathname === "/api/chat-image";
        if (!auth && (!cookie || (!imageRequest && url.pathname !== "/api/events" && req.headers["x-cyberboss"] !== "desktop"))) return json(res, 403, { error: "请从本机工作台页面访问" });
        if (imageRequest) {
          res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          try {
            const image = await readChatImage(app.store.dir, url.searchParams.get("id"));
            res.writeHead(200, { "Content-Type": image.type, "Content-Length": image.bytes.length });
            return res.end(image.bytes);
          } catch (error) {
            if (error.code === "ENOENT") return json(res, 404, { error: "图片已不在本机" });
            throw error;
          }
        }
        if (url.pathname === "/api/events" && req.method === "GET") {
          if (!auth && req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") return json(res, 403, { error: "拒绝跨站订阅" });
          res.writeHead(200, { "Content-Type": "text/event-stream", Connection: "keep-alive" });
          res.write("retry: 3000\ndata: ready\n\n"); clients.add(res);
          const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 20000);
          req.on("close", () => { clearInterval(heartbeat); clients.delete(res); }); return;
        }
        if (req.method === "GET" && url.pathname === "/api/state") return json(res, 200, app.view());
        if (req.method === 'GET' && url.pathname === '/api/data-guide' && !auth)
          return json(res,200,{text:fs.readFileSync(require('./data-catalog').catalog(dir).guide,'utf8')});
        if (req.method === 'GET' && url.pathname === '/api/goal-dialogue' && !auth)
          return json(res,200,require('./goal-dialogue').latestDialogue(app.store,url.searchParams.get('targetId') || undefined));
        if (req.method === 'GET' && url.pathname === '/api/resources' && !auth) return json(res, 200, app.resources.view({includeArchived:true}));
        if (req.method === 'GET' && url.pathname === '/api/quotas' && !auth) return json(res, 200, app.quotas.view());
        if (req.method === 'GET' && url.pathname === '/api/study-launcher' && !auth)
          return json(res, 200, await require('./study-launcher').studyLauncher(dir, 'read'));
        if (req.method === "GET" && url.pathname === "/api/graph") return json(res, 200, await readRelationshipGraph(app));
        if (req.method === 'GET' && url.pathname === '/api/retrieval') return json(res, 200, app.retrieval.view());
        if (req.method === 'GET' && url.pathname === '/api/main-api') { if (auth) throw new Error('主 API 连接配置请在设置页读取'); return json(res, 200, app.mainApi.view()); }
        if (req.method === 'GET' && url.pathname === '/api/work') return json(res, 200, app.work.view(url.searchParams.get('jobId')));
        if (req.method === 'GET' && url.pathname === '/api/preferences') return json(res, 200, app.preferences.view());
        if (req.method === "GET" && url.pathname === "/api/answer-book") return json(res, 200, app.answerBook.view());
        if (req.method === 'GET' && url.pathname === '/api/wishes') {
          if (auth) throw new Error('请从本机工作台打开愿望寄存处');
          return json(res, 200, app.wishes.view());
        }
        if (req.method === 'GET' && url.pathname === '/api/life') {
          const day = url.searchParams.get('day');
          const view = auth ? require('./life-log').lifeTool(app, { action: 'list', day }) : app.lifeLog.view(day, true);
          return json(res, 200, view);
        }
        if (req.method === 'GET' && url.pathname === '/api/habits') return json(res, 200, app.habits.view());
        if (req.method === 'GET' && url.pathname === '/api/habits/history') return json(res, 200,
          app.habits.history(url.searchParams.get('id'), url.searchParams.get('before')));
        if (req.method === 'GET' && url.pathname === '/api/habits/period') return json(res, 200,
          app.habits.period(url.searchParams.get('id'), url.searchParams.get('date')));
        if (req.method === 'GET' && url.pathname === '/api/decision-guide') return json(res, 200, app.decisionGuide.view());
        if (req.method === 'GET' && url.pathname === '/api/decision-matrices') return json(res, 200, app.decisionMatrices.view());
        if (req.method === 'GET' && url.pathname === '/api/procrastination') return json(res, 200, app.procrastination.view());
        if (req.method === 'GET' && url.pathname === '/api/decision-guide/reference') return json(res, 200, app.decisionGuide.reference(url.searchParams.get('name')));
        if (req.method === "GET" && url.pathname === "/api/breathing/reminders") return json(res, 200, app.breathing.reminders());
        if (req.method === "GET" && url.pathname === "/api/notifications/display") {
          const message = app.store.data.messages.find(m => m.id === url.searchParams.get("id"));
          return json(res, 200, { allowed: Boolean(message?.unread && !message.breathingSessionId
            && ["reminder", "proactive"].includes(message.kind) && message.pushStatus !== "cancelled"
            && !app.breathing.current()) });
        }
        if (req.method === "GET" && url.pathname === "/api/run") {
          const run = app.store.data.runs.find(run => run.id === url.searchParams.get("id"));
          return json(res, 200, await readRunHistory(app.store, run) || null);
        }
        if (req.method === "GET" && url.pathname === "/api/inbox") return json(res, 200,
          inboxPage(app.store.data.messages, url.searchParams.get("before"), url.searchParams.get("unread") === "1"));
        if (req.method === "GET" && url.pathname === "/api/message") return json(res, 200, app.store.data.messages.find(m => m.id === url.searchParams.get("id")) || null);
        if (req.method === "GET" && url.pathname === "/api/decision-analysis") return json(res, 200, app.decisionAnalysis(url.searchParams.get("matrixId")));
        if (req.method === "GET" && url.pathname === "/api/tools") return json(res, 200, app.tools.listTools());
        if (req.method === "GET" && url.pathname === "/api/task-history") return json(res, 200, app.taskHistory.list({
          taskId: url.searchParams.get('taskId'), before: url.searchParams.get('before'), limit: url.searchParams.get('limit') || 100 }));
        if (req.method !== "POST") return json(res, 405, { error: "此操作需要 POST" });
        const body = await readBody(req, url.pathname === "/api/chat" ? CHAT_BODY_LIMIT : undefined);
        app.dataFiles?.scan(false);
        let result;
        switch (url.pathname) {
          case '/api/data-refresh':
            if (auth) throw new Error('请从本机数据页操作');
            app.dataFiles.scan();
            return json(res,200,{error:app.fileError || ''});
          case '/api/resources':
            if (auth) throw new Error('请使用 cb_resources 操作个人资源');
            result = await app.resources.invoke(body, 'user', app);
            break;
          case '/api/quotas':
            if (auth) throw new Error('请在本机工具箱管理额度');
            return json(res, 200, await app.quotas.update(body,app.toolbox));
          case '/api/panel':
            if (auth) throw new Error('请在工作台控制面板管理卡片');
            result = require('./panel').updatePanel(app.store, body);
            break;
          case '/api/study-launcher': {
            if (auth || req.headers.origin !== origin) throw new Error('请在本机工作台点击学习启动器');
            if (!['pick','save','open'].includes(body.action)) throw new Error('学习启动操作无效');
            return json(res, 200, await require('./study-launcher').studyLauncher(dir,body.action,body));
          }
          case '/api/habits/save':
          case '/api/habits/checkin':
          case '/api/habits/range':
            if (auth) throw new Error('请使用 cb_habits 操作习惯');
            result = url.pathname === '/api/habits/save' ? app.habits.save(body)
              : url.pathname === '/api/habits/range' ? app.habits.range(body) : app.habits.checkin(body);
            break;
          case '/api/library-pages/open': {
            if (auth || req.headers.origin !== origin) throw new Error('请在工作台页面点击打开网页');
            if (typeof body.id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.id))
              throw new Error('本机网页编号无效');
            const library = path.join(fs.realpathSync(dir), 'library-pages');
            const registered = path.join(library, body.id + '.html');
            if (!fs.existsSync(registered) || fs.realpathSync(registered) !== registered || !fs.statSync(registered).isFile())
              throw new Error('工作台数据目录中未找到已登记的网页');
            const opener = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'explorer.exe')
              : process.platform === 'darwin' ? 'open' : 'xdg-open';
            const child = require('child_process').spawn(opener, [registered], { detached:true, stdio:'ignore', windowsHide:true });
            await new Promise((resolve,reject) => { child.once('error',reject); child.once('spawn',resolve); });
            child.unref();
            return json(res,200,{ dispatched:true });
          }
          case '/api/procrastination':
            if (auth) throw new Error('请从速查表选择操作');
            if (body.action === 'save') result = app.procrastination.save(body);
            else if (body.action === 'feedback') result = app.procrastination.feedback(body);
            else if (body.action === 'resources') result = await app.procrastination.resources(body);
            else throw new Error('未知速查操作');
            return json(res, 200, result);
          case '/api/notes/manage':
            if (auth) throw new Error('请通过工作台管理笔记');
            if (!['rename','trash'].includes(body.action)) throw new Error('未知笔记操作');
            result = app.toolbox.manageNote(body);
            app.foreground.move('note',body.name,body.action === 'rename' ? result.name : null);
            for (const message of app.store.data.messages) for (const image of message.images || []) {
              if (image.noteName !== body.name) continue;
              if (body.action === 'rename') image.noteName = result.name;
              else { delete image.noteName; delete image.retention; }
            }
            app.store.save();
            break;
          case '/api/moraine':
            if (auth) throw new Error('请在工作台设置页管理 Moraine');
            if (body.action === 'start') { app.moraine.start(); result = app.moraine.view(); }
            else if (body.action === 'access' && app.moraine.status === 'ready') result = { token: app.moraine.accessToken() };
            else throw new Error('Moraine 服务尚未就绪或操作无效');
            break;
          case '/api/main-api':
            if (auth) throw new Error('主 API 配置请在工作台设置页操作');
            if (body.action === 'models') result = await app.mainApi.models(body);
            else if (body.action === 'save') result = app.mainApi.save(body);
            else throw new Error('未知主 API 设置操作');
            break;
          case '/api/work':
            if (auth) throw new Error('Agent 请使用 cb_work 工具，保留当前执行归属');
            result = await app.work.invoke(body, 'user'); break;
          case '/api/preferences':
            if (auth) throw new Error('个人偏好请由用户在设置页保存');
            result = app.preferences.save(body); break;
          case '/api/retention':
            if (auth) throw new Error('保留策略请在工作台设置页修改');
            result = app.retention.configure(body); break;
          case '/api/retrieval':
            if (auth) throw new Error('向量接口设置和索引维护请从工作台设置页操作');
            if (body.action === 'save') result = app.retrieval.save(body);
            else if (body.action === 'test') result = await app.retrieval.test();
            else if (body.action === 'index') result = app.retrieval.start(body.force === true);
            else if (body.action === 'cancel') { app.retrieval.cancel(); result = { stopping: true }; }
            else throw new Error('未知索引操作');
            break;
          case "/api/answer-book": return json(res, 200, await app.answerBook.update(body));
          case '/api/wishes':
            if (auth) throw new Error('请在本机工作台操作愿望寄存处');
            result = app.wishes.update(body);
            app.pageRevisions.wish = (app.pageRevisions.wish || 0) + 1;
            break;
          case '/api/life': {
            const act = body.action;
            if (act === 'editText') result = app.lifeLog.editText(body.id, body.text);
            else if (act === 'setFeeling') result = app.lifeLog.setFeeling(body.id, body.feeling);
            else if (act === 'split') result = app.lifeLog.split(body.id, body.at);
            else if (act === 'merge') result = app.lifeLog.merge(body.id, body.otherId);
            else if (act === 'adjust') result = app.lifeLog.adjust(body.id, body.start, body.end);
            else if (act === 'deleteRange') result = app.lifeLog.deleteRange(body.start, body.end);
            else if (act === 'removeExample') result = app.lifeLog.removeExample(body.id);
            else if (act === 'undo') result = app.lifeLog.undo(body.receiptId);
            else if (act === 'record') result = app.lifeLog.record(body.entries, body.messageId || '');
            else if (act === 'pause') {
              app.store.data.settings.activityCaptureEnabled = false;
              app.store.save();
              app.activityCapture.sync();
              app.pageRevisions.life = (app.pageRevisions.life || 0) + 1;
              result = app.lifeLog.view(body.day);
            } else if (act === 'resume') {
              app.store.data.settings.activityCaptureEnabled = true;
              app.store.save();
              app.activityCapture.sync();
              app.pageRevisions.life = (app.pageRevisions.life || 0) + 1;
              result = app.lifeLog.view(body.day);
            } else if (act === 'excludeApp' || act === 'restoreApp') {
              if (auth && act === 'restoreApp') throw new Error('请在生活时间线恢复应用记录');
              if (!body.app || body.app === '隐私应用') throw new Error('请选择具体应用');
              app.activityInference.cancel();
              result = { excludedApps: act === 'excludeApp' ? app.lifeLog.excludeApp(body.app) : app.lifeLog.removeExcludedApp(body.app) };
              app.lifeLog.bumpRevision();
            } else if (act === 'activityInference') {
              if (auth || typeof body.enabled !== 'boolean') throw new Error('请在生活时间线设置整段判断');
              const log = app.lifeLog;
              const config = { ...log.sourcesConfig, activityInference: body.enabled };
              require('./store').writeJson(log.sourcesFile, config);
              log.sourcesConfig = config;
              app.activityInference.cancel();
              log.bumpRevision();
              result = app.activityInference.view();
            } else if (act === 'retrySource') {
              await app.lifeSources.retry(body.target);
              result = app.lifeLog.view(body.day);
            } else throw new Error('未知生活时间线操作');
            if (auth) result = require('./life-log').withoutLocalNames(result);
            break;
          }
          case '/api/decision-guide': return json(res, 200, app.decisionGuide.save(body));
          case '/api/decision-matrices': return json(res, 200, app.decisionMatrices.save(body));
          case "/api/chat": result = app.chat(body.text, body.images, body.requestId, body.decisionMatrixId, body.panelDate, body.pageContext); break;
          case "/api/chat/steer":
            if (auth) throw new Error('请通过工作台立即发送排队消息');
            result = await app.steerChat(body.id); break;
          case "/api/maintenance":
            if (["check", "prepare_browser"].includes(body.action) && (app.agent.active || app.browser.owner)) throw new Error("Agent 正在执行任务；请让它在任务中自行维护，或等本轮结束后手动操作");
            if (body.action === "set_policy") result = app.maintenance.setPolicy(body.enabled);
            else result = await app.maintenance.invoke(body.action);
            break;
          case "/api/chat/cancel": result = await app.cancelChat(); break;
          case "/api/run/cancel":
            if (auth) throw new Error('请在工作台中终止本次执行');
            result = await app.agent.stopBackgroundRun(body.id); break;
          case "/api/cancel": await app.agent.cancel(); result = { stopped: true }; break;
          case "/api/approval": await app.agent.approve(body.id, body.accept === true, body.answers); result = { answered: true }; break;
          case "/api/login": result = await app.agent.login(); break;
          case "/api/models": result = await app.agent.refreshModels(); break;
          case "/api/settings": result = app.settings(body); break;
          case "/api/breathing":
            result = app.breathing.update(body);
            if (body.action === "progress") return json(res, 200, result);
            break;
          case "/api/tool":
            try {
              const run = auth ? app.agent.resolveRun(req.headers['x-cyberboss-lane']) : null;
              result = await require('./run-context').withRun(run, () => app.tools.invokeTool(body.name, body.args, auth ? 'agent' : 'user'));
            }
            finally {
              if (body.name?.startsWith("opentodo_") && !/^opentodo_(list|get|search|today)_/.test(body.name)) { app.taskRevision++; app.retrieval.sources.invalidateTasks(); changed(); }
            }
            break;
          case "/api/tasks/confirm":
            if (auth) throw new Error('人工确认请使用工作台按钮；Agent 完成任务会保留 Agent 来源');
            result = await app.taskHistory.confirm(body); app.taskRevision++; break;
          case "/api/jobs/save": result = app.jobs.save(body, auth ? 'agent' : 'user'); break;
          case "/api/jobs/acknowledge": result = app.jobs.acknowledge(body, auth ? 'agent' : 'user'); break;
          case '/api/tasks/edit':
          case '/api/tasks/trash':
            if (auth) throw new Error('请通过工作台编辑待办');
            result = await app.taskHistory.edit(body, url.pathname.endsWith('/trash'));
            if (url.pathname.endsWith('/trash')) app.foreground.move('task',body.id,null);
            app.taskRevision++; app.retrieval.sources.invalidateTasks(); break;
          case "/api/jobs/undo-today":
            if (auth) throw new Error('请通过工作台撤销当天确认');
            result = app.jobs.undoToday(body); break;
          case "/api/chat/new-topic":
            if (auth) throw new Error('请通过工作台开启新话题');
            result = app.newTopic(); break;
          case "/api/read-all":
            if (auth) throw new Error('请通过工作台管理已读状态');
            for (const message of app.store.data.messages) {
              if (['proactive', 'reminder'].includes(message.kind) && message.unread && Date.parse(message.createdAt) <= Date.parse(body.before)) {
                message.unread = false; message.readAt = new Date().toISOString(); message.pushStatus = 'cancelled';
              }
            }
            app.store.save(); result = { read: true }; break;
          case "/api/jobs/run": result = app.runJob(body.id); break;
          case "/api/events": {
            const events = app.work.emit({ ...body, source: body.source || 'external', key: body.key || require('crypto').randomUUID() }, auth ? 'external' : 'user');
            result = { queued: events.length > 0, events }; break;
          }
          case "/api/import": if(auth) throw new Error("外部资料仅允许本人从工作台手动导入"); result = app.jobs.importHub(String(body.path || "D:\\personal-hub")); break;
          case "/api/push": result = app.notifications.subscribe(body); break;
          case "/api/read": {
            const message = app.store.data.messages.find(m => m.id === body.id);
            if (!message) throw new Error("消息不存在");
            message.unread = false; message.readAt = new Date().toISOString(); message.pushStatus = 'cancelled'; app.store.save(); result = { read: true }; break;
          }
          case "/api/opentodo/open": {
            const cookie = await app.todo.browserSession();
            res.setHeader("Set-Cookie", `${cookie}; Path=/; HttpOnly; SameSite=Strict`);
            result = { url: app.todo.url }; break;
          }
          default: return json(res, 404, { error: "没有此接口" });
        }
        const readOnlyTool = url.pathname === "/api/tool" && (
          body.name === 'cb_goals' && ['tasks','dialogue'].includes(body.args?.action) ||
          /^opentodo_(list|get|search|today)_/.test(body.name || "") || ["list", "get", "read", "search", "related", "status", "quotas", "schema", "overview", "history"].includes(body.args?.action));
        if (!readOnlyTool) changed();
        return json(res, 200, result ?? { ok: true });
      }
      if (url.pathname === "/app.js" && req.method === "GET") {
        res.setHeader("Content-Type", "text/javascript; charset=utf-8"); return res.end(frontend);
      }
      const assets = { "/": ["index.html", "text/html; charset=utf-8"],
        "/style.css": ["style.css", "text/css; charset=utf-8"], "/sw.js": ["sw.js", "text/javascript; charset=utf-8"],
        "/views.css": ["views.css", "text/css; charset=utf-8"], "/graph.css": ["graph.css", "text/css; charset=utf-8"],
        "/goals.css": ["goals.css", "text/css; charset=utf-8"],
        "/habits.css": ["habits.css", "text/css; charset=utf-8"],
        "/decision-matrix.css": ["decision-matrix.css", "text/css; charset=utf-8"],
        "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"], "/icon.svg": ["icon.svg", "image/svg+xml"] };
      const asset = assets[url.pathname];
      if (!asset || req.method !== "GET") return json(res, 404, { error: "页面不存在" });
      if (url.pathname === "/") res.setHeader("Set-Cookie", `cyberboss_desktop=${app.store.data.apiToken}; Path=/; HttpOnly; SameSite=Strict`);
      res.setHeader("Content-Type", asset[1]); res.end(fs.readFileSync(path.join(publicDir, asset[0])));
    } catch (error) {
      const conflict = error instanceof HabitConflict || error instanceof DecisionMatrixConflict || error instanceof WishConflict;
      if (!res.headersSent) json(res, conflict ? 409 : 400, { error: error.message }); else res.end();
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  try {
    // Only migrate on first use of the new default, after acquiring our port.
    // Restart with Ctrl+C first so the old task database has stopped writing.
    const legacyDir = path.resolve(config.stateDir, "desktop");
    if (!process.env.CYBERBOSS_DESKTOP_DIR && !fs.existsSync(dir) && fs.existsSync(legacyDir) && legacyDir !== dir) {
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      const staging = `${dir}.migrating-${Date.now()}`;
      fs.cpSync(legacyDir, staging, { recursive: true, force: false, errorOnExist: true });
      fs.renameSync(staging, dir);
      console.log(`[cyberboss] 已复制旧工作台数据到 ${dir}；旧目录保留为备份，不再用于运行`);
    }
    releaseData = require('./data-lock').acquire(dir,'desktop');
    require('./data-catalog').installGuide(dir);
    app = new DesktopApp(config, dir, changed);
    app.dataFiles = require('./data-files').watchData(app);
    writeJson(path.join(dir, "endpoint.json"), { url: origin, token: app.store.data.apiToken });
  } catch (error) { app?.dataFiles?.close(); releaseData?.(); server.close(); throw error; }
  console.log(`[cyberboss] 本地工作台 ${origin}`);
  console.log(`[cyberboss] 本机数据目录 ${dir}`);
  let closing = false;
  const close = async () => {
    if (closing) return; closing = true;
    for (const client of clients) client.end();
    await app.close(); server.close(() => { app.dataFiles.close(); releaseData(); }); clearTimeout(notifyTimer);
  };
  process.once("SIGINT", close); process.once("SIGTERM", close);
  try { await app.start(); } catch (error) { await close(); throw error; }
  if (config.argv.includes("--open") && process.platform === "win32") {
    require("child_process").spawn("cmd.exe", ["/c", "start", "", origin], { windowsHide: true, stdio: "ignore" });
  }
  return { app, server, close };
}
function json(res, status, data) { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(data)); }
async function readBody(req, limit = 1024 * 1024) {
  if (Number(req.headers["content-length"]) > limit) throw new Error("请求过大");
  const chunks = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("请求过大");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
module.exports = { startDesktop };
