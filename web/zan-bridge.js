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
    const waiting = [], busy = new Set();
    let active = 0;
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
        if (/^wb_(run_|solution_|designer_preview|publish_|build_|project_test)/.test(method)) return 'run';
        if (method.startsWith('wb_ai_assist')) return 'assist';
        if (method === 'wb_search_text' || method === 'wb_change_impact') return 'search';
        if (/^wb_(read_file|index_sources|stat_file|list_files|write_file|create_item|delete_file|rename_file|copy_file|directory_action)$/.test(method)) return 'files';
        return 'other';
    }

    async function post(method, params) {
        const base = global.location.pathname.replace(/\/index\.html.*$/, '').replace(/\/$/, '');
        const response = await fetch(base + '/api/rpc', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            signal: method==='wb_editor_recovery' && global.AbortSignal?.timeout ? global.AbortSignal.timeout(10000) : undefined,
            body: JSON.stringify({method, params})
        });
        if (!response.ok) throw new Error(response.status === 413 ? '请求超过大小限制，请减小附件或文件' : `本地服务请求失败 (${response.status})`);
        return response.json();
    }

    function pump() {
        if (busy.has('project')) return;
        for (let i = 0; i < waiting.length && active < 4;) {
            const job = waiting[i];
            // A project switch is an ordering barrier for both old and new work.
            if (job.key === 'project' && (active || i)) break;
            if (busy.has(job.key)) { i++; continue; }
            waiting.splice(i, 1);
            busy.add(job.key);
            active++;
            post(job.method, job.params).then(job.resolve, job.reject).finally(() => {
                active--;
                busy.delete(job.key);
                pump();
            });
            if (job.key === 'project') break;
        }
    }

    let controls = Promise.resolve();
    function background(method, params) {
        const key = lane(method, params);
        if (key === 'control') {
            const result = controls.then(() => post(method, params));
            controls = result.catch(() => {});
            return result;
        }
        return new Promise((resolve, reject) => {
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
            waiting.push({method, params, key, resolve, reject});
            pump();
        });
    }

    const zan = {
        invoke: function (method, params = {}) {
            if (global.location.hostname === '127.0.0.1' && !uiMethods.has(method)) {
                return background(method, params);
            }
            return new Promise((resolve, reject) => {
                const id = rpcSeq++;
                pendingRequests.set(id, [resolve, reject]);
                try {
                    sendNative({id, method, params}, () => {
                        pendingRequests.delete(id);
                        background(method, params).then(resolve, reject);
                    });
                } catch (err) {
                    pendingRequests.delete(id);
                    reject(err);
                }
            });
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
