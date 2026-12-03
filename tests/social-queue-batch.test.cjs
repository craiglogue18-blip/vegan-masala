const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

function loadQueue(items) {
  let saved = JSON.stringify(items);
  const source = fs.readFileSync("src/lib/social/core/queue.ts", "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const fakeFs = {
    mkdirSync() {},
    existsSync: () => true,
    readFileSync: () => saved,
    writeFileSync: (_, next) => { saved = next; },
  };
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    require: name => name === "node:fs" ? fakeFs : require(name),
    process: { cwd: () => "/test", env: {} },
  });
  return { ...exports, read: () => JSON.parse(saved) };
}

const future = "2090-04-01T18:30:00.000Z";
const past = "2020-04-01T18:30:00.000Z";

test("bulk approval only updates matching queued posts and requires overdue confirmation", async () => {
  const items = [
    { id: "ready", status: "queued", scheduledFor: future, requiresApproval: true, caption: "Keep this" },
    { id: "overdue", status: "queued", scheduledFor: past, requiresApproval: true },
    { id: "posted", status: "posted", scheduledFor: future, requiresApproval: true },
    { id: "rescheduled", status: "queued", scheduledFor: future, requiresApproval: true },
  ];
  const queue = loadQueue(items);
  const targets = items.map(({ id, scheduledFor }) => ({ id, scheduledFor: id === "rescheduled" ? past : scheduledFor }));

  assert.deepEqual(Array.from(await queue.updateQueuedBatch(targets, "approve", false)), ["ready"]);
  assert.deepEqual(queue.read(), [{ ...items[0], requiresApproval: false }, ...items.slice(1)]);
  assert.deepEqual(Array.from(await queue.updateQueuedBatch(targets, "approve", true)), ["overdue"]);
});

test("bulk removal preserves posted and rescheduled items and prevents a stale publish claim", async () => {
  const remove = { id: "remove", status: "queued", scheduledFor: future, requiresApproval: false };
  const posted = { id: "posted", status: "posted", scheduledFor: future };
  const moved = { id: "moved", status: "queued", scheduledFor: future };
  const queue = loadQueue([remove, posted, moved]);
  const targets = [remove, posted, { ...moved, scheduledFor: past }];

  assert.deepEqual(Array.from(await queue.updateQueuedBatch(targets, "remove", false)), ["remove"]);
  assert.deepEqual(queue.read(), [posted, moved]);
  assert.equal(await queue.claimQueueItemForPublishing(remove), null);
});

test("failed posts can be removed or returned to approval without publishing overdue retries", async () => {
  const failed = { id: "retry", status: "failed", scheduledFor: past, requiresApproval: false,
    error: "Previous attempt failed", attemptCount: 3, attemptedAt: past };
  const remove = { id: "remove-failed", status: "failed", scheduledFor: past };
  const queue = loadQueue([failed, remove]);
  assert.deepEqual(Array.from(await queue.updateQueuedBatch([failed], "retry", false)), ["retry"]);
  assert.deepEqual(queue.read()[0], {
    id: "retry", status: "queued", scheduledFor: past, requiresApproval: true, attemptCount: 0,
  });
  assert.deepEqual(Array.from(await queue.dueQueueItems()), []);
  assert.deepEqual(Array.from(await queue.updateQueuedBatch([failed, remove], "remove", false)), ["remove-failed"]);
  assert.equal(queue.read().length, 1);
});

test("posted entries can be hidden and restored without removing the publishing record", async () => {
  const posted = { id: "posted", status: "posted", scheduledFor: past,
    publishedUrl: "https://example.test/post", postedAt: past };
  const queue = loadQueue([posted]);
  assert.deepEqual(Array.from(await queue.updateQueuedBatch([posted], "hide", false)), ["posted"]);
  assert.deepEqual(queue.read(), [{ ...posted, hiddenFromHistory: true }]);
  assert.deepEqual(Array.from(await queue.updateQueuedBatch([posted], "remove", false)), []);
  assert.deepEqual(Array.from(await queue.updateQueuedBatch([posted], "restore", false)), ["posted"]);
  assert.deepEqual(queue.read(), [posted]);
});
