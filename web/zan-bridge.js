/**
 * zan-bridge.js
 * Zan WebApp 官方前后端双向通信桥与原生能力驱动库
 */
(function (global) {
    let rpcSeq = 1;
    const pendingRequests = new Map();
    const eventListeners = new Map();

    // 核心发送机制：经由 WebView2 / macOS WKWebView 原生消息通道向后端投递 JSON，通道不可用时触发 HTTP RPC fallback
    function sendNative(data, onFail) {
        const jsonStr = typeof data === 'string' ? data : JSON.stringify(data);
        if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
            window.chrome.webview.postMessage(jsonStr);
        } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.zan && window.webkit.messageHandlers.zan.postMessage) {
            window.webkit.messageHandlers.zan.postMessage(jsonStr);
        } else if (window.zanNative && window.zanNative.postMessage) {
            window.zanNative.postMessage(jsonStr);
        } else {
            if (onFail) onFail();
        }
    }

    // 后端 RPC 异步响应回调
    global.__zan_rpc_resolve = function (id, result) {
        if (pendingRequests.has(id)) {
            const [resolve, reject] = pendingRequests.get(id);
            pendingRequests.delete(id);
            // 结构化业务错误（含 ok: false）与 HTTP RPC 降级通道保持一致，正常 resolve 由调用方判定；
            // 仅当发生未捕获宿主异常（{"error":"..."} 且无 ok 字段）时按异常 reject。
            if (result && result.error && result.ok === undefined) {
                reject(new Error(result.error));
            } else {
                resolve(result);
            }
        }
    };

    // 后端主动推送事件触发
    global.__zan_event_dispatch = function (eventName, eventData) {
        if (eventListeners.has(eventName)) {
            const handlers = eventListeners.get(eventName);
            handlers.forEach(fn => {
                try { fn(eventData); } catch (e) { console.error('[ZanBridge] Event handler failed:', e); }
            });
        }
    };

    // Only window operations need the GUI thread. The loopback server owns disk,
    // compiler and Agent work. Reserve a connection for cancellation and approval.
    const uiMethods = new Set(['__get_window_state', 'browse_folder', 'wb_pick_project_file']);
    const fileWrites = new Set([
        'wb_write_file', 'wb_create_item', 'wb_delete_file', 'wb_rename_file', 'wb_copy_file', 'wb_directory_action'
    ]);
    // Batch inspect also checks ownership and must not mistake an in-flight
    // save in this window for a writer in another process.
    const sourceWrites = new Set([...fileWrites, 'wb_lsp_save', 'wb_lsp_save_batch', 'wb_publish_config_save']);
    // WorkbenchRouter.QueryDocument checks the version before and after these
    // reads. Keep edit-producing requests and legacy implicit didChange ordered.
    const documentReads = new Set([
        'wb_lsp_symbols', 'wb_lsp_complete', 'wb_lsp_hover', 'wb_lsp_signature', 'wb_lsp_definition',
        'wb_lsp_references', 'wb_lsp_semantic_tokens', 'wb_lsp_inlay_hints', 'wb_lsp_highlight', 'wb_lsp_folding'
    ]);
    const readQueueLimit = 16; // Match LspHttpQuery's waiting limit, with one active read per window.
    const waiting = [], busy = new Set();
    let active = 0;
    function scopedPreviewStop(method, params) {
        return method === 'wb_designer_preview_stop' &&
            typeof params?.ticket === 'string' && params.ticket.trim().length > 0 &&
            typeof params.expectedRoot === 'string' && params.expectedRoot.trim().length > 0;
    }
    function lane(method, params) {
        if (method === 'dispatchAction') {
            const action = typeof params === 'string' ? params.split(':', 1)[0] : '';
            if (['abort_task', 'resolve_user_confirm', 'stop_autopilot'].includes(action)) return 'control';
            // Only a ticketed stop may bypass a pending Agent poll. A start
            // stays ordered behind writes, reviews and project switches.
            if (action === 'recheck_task') {
                try {
                    const request = JSON.parse(params.slice(action.length + 1));
                    if (request.mode === 'stop' && request.ticket && request.project && request.root) return 'control';
                } catch {}
            }
            if (['add_project', 'switch_project', 'remove_project'].includes(action)) return 'project';
            return 'agent';
        }
        if (method === 'wb_set_project' || method === 'wb_project_create') return 'project';
        if (method === 'getDashboardState') return 'agent';
        if (method.startsWith('wb_lsp_')) return 'lsp';
        if (method.startsWith('wb_dap_')) return 'dap';
        if (method === 'wb_solution_sources') return 'solution-index';
        if (method === 'wb_editor_recovery') return 'recovery';
        if (method === 'wb_designer_preview_status' || scopedPreviewStop(method, params)) return 'preview';
        if (/^wb_(run_|solution_|designer_preview|publish_|build_|project_test)/.test(method)) return 'run';
        if (method.startsWith('wb_ai_assist')) return 'assist';
        if (method === 'wb_search_text' || method === 'wb_change_impact') return 'search';
        if (fileWrites.has(method) || /^wb_(read_file|index_sources|stat_file|list_files)$/.test(method)) return 'files';
        return 'other';
    }

    async function post(method, params, signal) {
        const base = global.location.pathname.replace(/\/index\.html.*$/, '').replace(/\/$/, '');
        const response = await fetch(base + '/api/rpc', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            signal: method==='wb_editor_recovery' && global.AbortSignal?.timeout ? global.AbortSignal.timeout(10000) : signal,
            body: JSON.stringify({method, params})
        });
        if (!response.ok) throw new Error(response.status === 413 ? '请求超过大小限制，请减小附件或文件' : `本地服务请求失败 (${response.status})`);
        return response.json();
    }

    function pump() {
        if (busy.has('project')) return;
        // Reserve in arrival order even when an earlier job is waiting for
        // another lane. Only running jobs hold lanes or consume a connection.
        const reserved = new Set(busy);
        for (let i = 0; i < waiting.length && active < 4;) {
            const job = waiting[i];
            // A project switch must wait for in-flight file/source writes, never
            // starve behind slow read-only scans (wb_list_files, lsp, dashboard polls).
            if (job.key === 'project') {
                if (busy.has('source-write') || busy.has('project')) break;
            }
            // A read must observe earlier document operations, but its response
            // body must never hold up a subsequent change, save or close.
            const blocked = (job.key === 'lsp-read' && reserved.has('lsp')) ||
                job.lanes.some(key => reserved.has(key));
            for (const key of job.lanes) reserved.add(key);
            if (blocked) { i++; continue; }
            waiting.splice(i, 1);
            for (const key of job.lanes) busy.add(key);
            active++;
            // An aborted read can still deliver a late body. It must never
            // release a lane that has already passed to the next request.
            const release = job.release = () => {
                if (!job.release) return;
                job.release = null;
                job.signal?.removeEventListener('abort', job.cancel);
                active--;
                for (const key of job.lanes) busy.delete(key);
                pump();
            };
            post(job.method, job.params, job.signal).then(job.resolve, job.reject).finally(release);
            if (job.key === 'project') break;
        }
    }

    let controls = Promise.resolve(), symbolEpoch = 0;
    function background(method, params, signal) {
        let key = lane(method, params);
        if (documentReads.has(method) && params && typeof params === 'object' && !Array.isArray(params) &&
            !('content' in params) && !('toJSON' in params)) {
            // Pin the fields we classify, even if a direct caller reuses its argument object.
            params = {...params};
            const version = params.documentVersion;
            if (Object.hasOwn(params, 'documentVersion') && Number.isInteger(version) && version > 0 &&
                version <= 0x7fffffff) key = 'lsp-read';
        }
        // A later write can finish while a symbol read is still waiting. Keep
        // that boundary even after the writer has left the queue.
        if (key === 'project' || sourceWrites.has(method) ||
            (key === 'lsp' && method !== 'wb_lsp_diagnostics' && method !== 'wb_lsp_status')) symbolEpoch++;
        if (key === 'lsp-read') {
            const fields = method === 'wb_lsp_symbols' && Object.keys(params);
            let queued = 0;
            for (const prior of waiting) {
                if (prior.key !== key) continue;
                queued++;
                if (fields && prior.method === method && prior.symbolEpoch === symbolEpoch &&
                    fields.length === Object.keys(prior.params).length &&
                    fields.every(k => Object.hasOwn(prior.params, k) && prior.params[k] === params[k])) {
                    return prior.promise;
                }
            }
            if (queued >= readQueueLimit) return Promise.resolve({ok:false, retry:true, error:'语言服务查询繁忙，请稍后重试'});
        }
        if (key === 'control') {
            const result = controls.then(() => post(method, params));
            controls = result.catch(() => {});
            return result;
        }
        const job = {method, params, key, signal, symbolEpoch};
        job.promise = new Promise((resolve, reject) => {
            // Only an unsent start in this project interval can be cancelled locally.
            // Once pump removes it, even a lost reply must be followed by a real stop.
            if (key === 'preview' && method === 'wb_designer_preview_stop') {
                const {ticket, expectedRoot} = params;
                for (let i = waiting.length - 1; i >= 0; i--) {
                    const prior = waiting[i];
                    if (prior.key === 'project') break;
                    if (prior.method !== 'wb_designer_preview' || prior.params?.ticket !== ticket ||
                        prior.params.expectedRoot !== expectedRoot) continue;
                    waiting.splice(i, 1);
                    prior.resolve({ok:false, started:false, cancelled:true, ticket});
                    resolve({ok:true, cancelled:true, ticket});
                    pump();
                    return;
                }
            }
            // Only the interactive search box supersedes its own pending work.
            if (key === 'search' && params?.interactive) {
                for (let i = waiting.length - 1; i >= 0; i--) {
                    const prior = waiting[i];
                    if (prior.key === 'project') break;
                    if (prior.key === key && prior.params?.interactive) {
                        waiting.splice(i, 1);
                        prior.resolve({ok:false, superseded:true});
                        break;
                    }
                }
            }
            // Starts still wait for run work. Status and stop share their ordering
            // through the response body, without consuming the control channel.
            const lanes = [key];
            if (sourceWrites.has(method)) lanes.push('source-write');
            if (method === 'wb_designer_preview' || (key === 'run' && method === 'wb_designer_preview_stop')) {
                lanes.push('preview');
            }
            Object.assign(job, {lanes, resolve, reject});
            if (signal) {
                job.cancel = () => {
                    const index = waiting.indexOf(job);
                    if (index >= 0) waiting.splice(index, 1);
                    reject(signal.reason);
                    job.release?.();
                };
                signal.addEventListener('abort', job.cancel, {once:true});
            }
            if (job.key === 'project') {
                let insertAt = 0;
                while (insertAt < waiting.length && (waiting[insertAt].key === 'project' || waiting[insertAt].lanes.includes('source-write'))) insertAt++;
                waiting.splice(insertAt, 0, job);
            } else {
                waiting.push(job);
            }
            pump();
        });
        return job.promise;
    }

    const zan = {
        invoke: function (method, params = {}, options) {
            // Only explicit read-back cancellation is local to the bridge.
            // A write always owns its lanes through its complete response.
            const signal = method === 'wb_read_file' ? options?.signal : undefined;
            if (signal?.aborted) return Promise.reject(signal.reason);
            if (global.location.hostname === '127.0.0.1' && !uiMethods.has(method)) {
                return background(method, params, signal);
            }
            let cancel;
            const request = new Promise((resolve, reject) => {
                const id = rpcSeq++;
                pendingRequests.set(id, [resolve, reject]);
                if (signal) {
                    cancel = () => {
                        if (pendingRequests.delete(id)) reject(signal.reason);
                    };
                    signal.addEventListener('abort', cancel, {once:true});
                }
                try {
                    sendNative({id, method, params}, () => {
                        pendingRequests.delete(id);
                        background(method, params, signal).then(resolve, reject);
                    });
                } catch (err) {
                    pendingRequests.delete(id);
                    reject(err);
                }
            });
            return signal ? request.finally(() => signal.removeEventListener('abort', cancel)) : request;
        },

        // 事件监听
        on: function (eventName, callback) {
            if (!eventListeners.has(eventName)) {
                eventListeners.set(eventName, []);
            }
            eventListeners.get(eventName).push(callback);
        },

        // 窗口系统级能力控制
        window: {
            minimize: function () {
                sendNative({ type: "window", action: "minimize" });
            },
            maximize: function () {
                sendNative({ type: "window", action: "maximize" });
            },
            restore: function () {
                sendNative({ type: "window", action: "restore" });
            },
            toggleMaximize: function () {
                sendNative({ type: "window", action: "toggleMaximize" });
            },
            guardClose: function (request) {
                const approve = () => sendNative({ type: "window", action: "close", approved: true });
                zan.window.close = () => request(approve);
                zan.on('window_close_requested', zan.window.close);
                sendNative({ type: "window", action: "guardClose" });
            },
            close: function () {
                sendNative({ type: "window", action: "close" });
            },
            startDrag: function () {
                sendNative({ type: "window", action: "drag" });
            },
            isMaximized: function () {
                return zan.invoke("__get_window_state").then(function (res) {
                    return !!(res && res.isMaximized);
                }).catch(function () {
                    return false;
                });
            }
        },

        // 窗口操作快捷顶层别名
        windowMinimize: function () { this.window.minimize(); },
        windowMaximize: function () { this.window.maximize(); },
        windowRestore: function () { this.window.restore(); },
        windowToggleMaximize: function () { this.window.toggleMaximize(); },
        windowClose: function () { this.window.close(); },
        startDrag: function () { this.window.startDrag(); }
    };

    // Windows host only. The editor submits one complete relative-path snapshot
    // at a time. A registered snapshot can still report an overlapping writer.
    if (global === global.top && global.location.hostname === '127.0.0.1' &&
        typeof global.chrome?.webview?.postMessage === 'function') {
        // Never echoed by the host. A delayed EvalAsync cannot transfer this
        // document's identity to a new document at the same URL.
        const page = global.crypto?.randomUUID?.().replaceAll('-', '');
        let binding, pending, previous = '', seq = 0, notified = false;
        const failure = error => ({ok:false, registered:false, conflicts:[], error});
        const postEdits = message => {
            // Do not use invoke/sendNative: neither HTTP nor another host can own this lease.
            const body = JSON.stringify({...message, page});
            if (body.length > 1048576) throw new Error('未保存文件列表过大');
            global.chrome.webview.postMessage('zan-edits\t' + body);
        };
        function requestBinding() {
            if (!binding) return global.chrome.webview.postMessage('zan-edits\thello');
            const {generation, ticket, root} = binding;
            postEdits({type:'bind', generation, ticket, root, previous});
        }
        function finishEdits(result) {
            if (!pending) return;
            clearTimeout(pending.timer);
            pending.resolve(result);
            pending = null;
        }
        function publishEdits() {
            if (!pending || pending.sent || !binding?.ready) return;
            const {root, generation, ticket} = binding;
            if (root !== pending.root) return finishEdits(failure('工程已切换，请核对未保存的文件'));
            pending.sent = true;
            try {
                postEdits({type:'update', generation, ticket, root, seq:pending.seq, paths:pending.paths});
            } catch (err) { finishEdits(failure(err.message)); }
        }
        global.__zan_editor_edits = message => {
            const {type, generation} = message;
            if (type === 'challenge') {
                const {ticket, root} = message;
                if (!Number.isSafeInteger(generation) || generation <= (binding?.generation || 0) ||
                    !/^[a-f0-9]{32}$/.test(ticket) || typeof root !== 'string' || !root) return;
                // Never re-sign an earlier generation's request, especially an empty set.
                if (binding) finishEdits(failure('窗口或工程已变化，请重新核对编辑保护'));
                binding = {generation, ticket, root, ready:false};
                try { requestBinding(); }
                catch (err) { finishEdits(failure(err.message)); }
                return;
            }
            if (!binding || generation !== binding.generation) return;
            if (type === 'ready') {
                previous = binding.ticket;
                binding.ready = true;
                if (message.retained && !notified) {
                    notified = true;
                    global.showToast?.('无法确认重载前的未保存文件，旧编辑保护将保留到退出本窗口。请核对恢复内容。', 'warning');
                }
                publishEdits();
            } else if (pending?.sent && message.seq === pending.seq) {
                const {ok, registered, conflicts, error} = message;
                finishEdits({ok, registered, conflicts, error});
            }
        };
        zan.updateEditorEdits = async (root, paths) => {
            if (pending) return failure('编辑保护正在更新');
            if (typeof root !== 'string' || !root || !Array.isArray(paths) || paths.length > 4096 ||
                paths.some(path => typeof path !== 'string' || !path)) return failure('未保存文件列表无效');
            return new Promise(resolve => {
                const timer = setTimeout(() => {
                    const result = failure('未收到原生编辑保护回执，请核对未保存的文件');
                    if (!binding) result.unsupported = true;
                    finishEdits(result);
                }, 5000);
                pending = {resolve, timer, root, paths:paths.slice(), seq:++seq, sent:false};
                if (binding?.ready) publishEdits();
                else {
                    try { requestBinding(); }
                    catch (err) { finishEdits(failure(err.message)); }
                }
            });
        };
    }

    // 监听带有 data-zan-drag 属性的区域并实现原生零延迟拖拽
    document.addEventListener("mousedown", function (e) {
        if (e.button !== 0 || e.detail >= 2) return; // 仅限鼠标左键
        const dragArea = e.target.closest("[data-zan-drag]");
        if (dragArea) {
            // 排除表单输入框、按钮等需要鼠标交互的元素
            const tag = e.target.tagName.toLowerCase();
            if (tag === "button" || tag === "input" || tag === "select" || tag === "textarea" || tag === "a" || e.target.closest("button, input, select, textarea, a, [data-no-drag]")) {
                return;
            }
            zan.window.startDrag();
        }
    });

    // 双击标题栏最大化 / 还原
    document.addEventListener("dblclick", function (e) {
        if (e.button !== 0) return;
        const dragArea = e.target.closest("[data-zan-drag]");
        if (dragArea) {
            if (e.target.closest("button, input, select, textarea, a, [data-no-drag]")) return;
            zan.window.toggleMaximize();
        }
    });

    global.zan = zan;
})(window);
