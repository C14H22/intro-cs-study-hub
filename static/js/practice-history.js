function createPracticeHistory({ url, account, csrf, request, onStatus, onFork }) {
  // Keep unsynced changes in the browser so closing the tab cannot cancel the save.
  const prefix = "cs-study:practice:" + encodeURIComponent(account) + ":";
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)),
    value => value.toString(16).padStart(2, "0")).join("");
  const writer = newId();
  const pending = new Map();
  let timer, syncing = false;
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const record = JSON.parse(localStorage.getItem(key));
        if (record?.id && record.revision && record.snapshot?.questions?.length) {
          pending.set(key, { ...record, key, local: true });
        }
      } catch { /* A corrupt draft should not block other records. */ }
    }
  } catch { /* Server saves remain available when browser storage is disabled. */ }

  function keepLocally(record) {
    try {
      const { id, base, inFlight, revision, snapshot } = record;
      localStorage.setItem(record.key, JSON.stringify({ id, base, inFlight, revision, snapshot }));
      record.local = true;
    } catch { record.local = false; }
  }

  function schedule(delay = 400) {
    clearTimeout(timer);
    if (pending.size) timer = setTimeout(sync, delay);
  }

  async function sync() {
    if (syncing || !pending.size) return;
    syncing = true;
    let failed = false;
    for (const record of [...pending.values()]) {
      const { base, inFlight, revision, snapshot } = record;
      record.inFlight = revision;
      keepLocally(record);
      try {
        await request(url + "/" + record.id, {
          method: "PUT",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
          body: JSON.stringify({ base, inFlight, revision, snapshot }),
        });
        record.base = revision;
        record.inFlight = null;
        if (record.revision === revision) {
          pending.delete(record.key);
          try {
            if (JSON.parse(localStorage.getItem(record.key))?.revision === revision) localStorage.removeItem(record.key);
          } catch { /* A later save can still retry using the server revision. */ }
        } else {
          keepLocally(record);
        }
      } catch (error) {
        if (error.status === 409) {
          // Both tabs keep their work when they edit the same attempt.
          record.id = newId();
          record.base = record.inFlight = null;
          keepLocally(record);
          onFork(record);
        } else {
          failed = true;
        }
      }
    }
    syncing = false;
    if (failed) {
      onStatus([...pending.values()].every(record => record.local)
        ? "做题记录已保存在此浏览器，连接恢复后会自动同步。"
        : "做题记录暂未保存，请保持页面打开并检查连接。");
    } else if (![...pending.values()].some(record => !record.local)) {
      onStatus("");
    }
    schedule(failed ? 10000 : 400);
  }

  function start(id = newId(), base = null, snapshot = null) {
    return { id, base, snapshot, key: prefix + id + ":" + writer };
  }

  function save(record, snapshot) {
    record.revision = newId();
    record.snapshot = JSON.parse(JSON.stringify(snapshot));
    keepLocally(record);
    pending.set(record.key, record);
    if (!record.local) onStatus("浏览器无法保存草稿，正在尝试同步做题记录。");
    schedule();
  }

  async function load(id) {
    const draft = latestDrafts().get(id);
    if (draft) {
      if (draft.key.endsWith(":" + writer)) return draft;
      return {
        ...start(id, draft.base, JSON.parse(JSON.stringify(draft.snapshot))),
        inFlight: draft.revision,
      };
    }
    const { revision, snapshot } = await request(url + "/" + encodeURIComponent(id));
    return start(id, revision, snapshot);
  }

  function latestDrafts() {
    const drafts = new Map();
    for (const record of pending.values()) {
      if ((drafts.get(record.id)?.snapshot.updatedAt || 0) <= record.snapshot.updatedAt) {
        drafts.set(record.id, record);
      }
    }
    return drafts;
  }

  async function list() {
    let attempts = [], error = "";
    try {
      ({ attempts } = await request(url));
    } catch (failure) {
      error = failure.message;
    }
    const merged = new Map(attempts.map(summary => [summary.id, summary]));
    for (const [id, { snapshot }] of latestDrafts()) {
      merged.set(id, {
        id, title: snapshot.title, kind: snapshot.kind, complete: snapshot.complete,
        updatedAt: snapshot.updatedAt, total: snapshot.questions.length,
        answered: snapshot.answers.filter(answer => answer?.trim()).length,
      });
    }
    return { attempts: [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt), error };
  }

  window.addEventListener("online", () => schedule(0));
  schedule();
  return { start, save, load, list };
}
