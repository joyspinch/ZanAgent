/** One acknowledged document snapshot per tab. Positions use Monaco/LSP UTF-16 offsets. */
(function (global) {
  "use strict";

  function position(text, offset) {
    let line = 0, start = 0;
    for (let i = 0; i < offset; i++) {
      if (text.charCodeAt(i) === 10) { line++; start = i + 1; }
    }
    return { line, character: offset - start };
  }

  function editBetween(before, after) {
    let start = 0, end = before.length, tail = after.length;
    while (start < end && start < tail && before[start] === after[start]) start++;
    // Keep CRLF and UTF-16 surrogate pairs intact on both sides of the edit.
    if (start && /[\r\uD800-\uDBFF]/.test(before[start - 1])) start--;
    while (end > start && tail > start && before[end - 1] === after[tail - 1]) { end--; tail--; }
    if (end < before.length && (/[\uDC00-\uDFFF]/.test(before[end]) ||
        (before[end] === "\n" && (before[end - 1] === "\r" || after[tail - 1] === "\r")))) {
      end++; tail++;
    }
    return {
      range: { start: position(before, start), end: position(before, end) },
      content: after.slice(start, tail)
    };
  }

  class DocumentSync {
    constructor(path, invoke, target = null) {
      this.path = path;
      this.invoke = invoke;
      this.target = target;
      this.closed = false;
      this.openVersion = 0;
      this.version = 0;
      this.text = null;
      this.pending = null;
      this.revision = 0;
      this.needsFull = false;
    }

    close(notify = false) {
      if (this.closed) return;
      this.closed = true;
      this.cancelWait?.();
      if (!notify || !this.target) return;
      // An unacknowledged standalone open can be fenced by its ticket alone.
      // A src document shares ticket zero, so wait for its own didOpen receipt.
      if (this.openVersion || this.target.targetSeq) this.sendClose();
      else this.closeOnOpen = true;
    }

    sendClose() {
      this.invoke("wb_lsp_close", {path:this.path, ...this.target,
        ...(this.openVersion && {openVersion:this.openVersion, documentVersion:this.version || this.openVersion})});
    }

    matches(packet) {
      return !this.target || (packet?.lspSession === this.target.lspSession &&
        packet.targetSeq === this.target.targetSeq);
    }

    // A lost slot is not a stale text snapshot. Only a fresh activation can
    // acquire another ticket. Never replay a failed delta into a new owner.
    expired(reply) {
      if (!this.closed && (reply?.staleTarget || (this.target && reply && typeof reply === 'object' &&
          ('lspSession' in reply || 'targetSeq' in reply) && !this.matches(reply)))) {
        this.close();
        this.onExpired?.();
      }
      return this.closed;
    }

    async ensure(text, incremental) {
      // Readers share a single write. A newer edit supersedes queued intermediate versions.
      this.latest = text;
      while (!this.closed && text === this.latest) {
        if (this.pending) {
          if (!await this.pending && text === this.latest) return false;
          continue;
        }
        if (!this.needsFull && text === this.text) return true;
        this.pending = this.send(text, incremental);
        let ok;
        try { ok = await this.pending; } finally { this.pending = null; }
        if (!ok) return false;
      }
      return false;
    }

    // Multiple readers can discover a stale native version at once. Only the
    // first one invalidates the snapshot. The rest join its pending full write.
    async query(method, params, text, incremental, current) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!current() || !await this.ensure(text, incremental)) return null;
        if (!current() || this.closed || this.text !== text || this.pending) return null;
        const revision = this.revision, documentVersion = this.version;
        const result = await this.invoke(method, {...params, ...this.target, documentVersion});
        if (this.expired(result) || !current() || this.latest !== text) return null;
        if (this.revision !== revision || this.pending) {
          if (result?.staleDocument && !attempt) continue;
          return null;
        }
        if (!result?.staleDocument) return this.needsFull ? null : result;
        this.needsFull = true;
      }
      return null;
    }

    async send(text, incremental) {
      const path = this.path;
      const target = this.target;
      let res;
      if (this.text === null) {
        const active = target?.targetSeq > 0;
        // The auxiliary transport warms independently of the main service.
        // Concurrent readers share this bounded wait and the original ticket.
        const waits = [80, 160, 320, 640, 1000, 1500, 2500, 4000];
        for (let i=0; ; i++) {
          text = this.latest;
          res = await this.invoke("wb_lsp_open", { path, content: text, ...target, ...(active && {active:true}) });
          if (target && res?.ok && this.matches(res) && Number.isInteger(res.version) && res.version > 0) {
            if (res.openVersion !== undefined && res.openVersion !== res.version) {
              this.close();
              return false;
            }
            this.openVersion = res.version;
            if (this.closeOnOpen) this.sendClose();
          }
          if (this.expired(res)) return false;
          if (!active || !res?.warming || !this.matches(res) || i === waits.length) break;
          await new Promise(resolve => {
            const timer = setTimeout(resolve, waits[i]);
            this.cancelWait = () => { clearTimeout(timer); resolve(); };
          });
          this.cancelWait = null;
          if (this.closed) return false;
        }
      } else {
        const scope = target && {...target, openVersion:this.openVersion};
        if (!this.needsFull && incremental && this.version) {
          const edit = editBetween(this.text, text);
          res = await this.invoke("wb_lsp_change", { path, ...scope, baseVersion: this.version, ...edit });
          if (this.expired(res)) return false;
        }
        if (!this.closed && !res?.ok) res = await this.invoke("wb_lsp_change", { path, ...scope, content: text });
      }
      if (this.expired(res) || !res?.ok || !this.matches(res) ||
          (target && (!Number.isInteger(res.version) || res.version <= 0))) {
        this.needsFull = true;
        return false;
      }
      this.revision++;
      this.needsFull = false;
      this.text = text;
      this.version = res.version || 0;
      return true;
    }
  }

  global.ZanDocumentSync = DocumentSync;
})(window);
