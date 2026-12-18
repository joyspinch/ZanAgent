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
    constructor(path, invoke) {
      this.path = path;
      this.invoke = invoke;
      this.closed = false;
      this.version = 0;
      this.text = null;
      this.pending = null;
      this.revision = 0;
      this.needsFull = false;
    }

    async ensure(text, incremental) {
      // Readers share a single write. A newer edit supersedes queued intermediate versions.
      this.latest = text;
      while (!this.closed && text === this.latest) {
        if (this.pending) { await this.pending; continue; }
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
        const result = await this.invoke(method, {...params, documentVersion});
        if (!current() || this.closed || this.latest !== text) return null;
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
      let res;
      if (this.text === null) {
        res = await this.invoke("wb_lsp_open", { path, content: text });
      } else {
        if (!this.needsFull && incremental && this.version) {
          const edit = editBetween(this.text, text);
          res = await this.invoke("wb_lsp_change", { path, baseVersion: this.version, ...edit });
        }
        if (!this.closed && !res?.ok) res = await this.invoke("wb_lsp_change", { path, content: text });
      }
      if (this.closed || !res?.ok) {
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
