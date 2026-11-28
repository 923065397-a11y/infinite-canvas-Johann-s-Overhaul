import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import { FsStorage } from "./fs-storage.js";

function sampleProject(id: string, title: string, storageKey: string) {
    const now = "2026-11-28T00:00:00.000Z";
    return {
        schemaVersion: 1,
        id,
        title,
        createdAt: now,
        updatedAt: now,
        nodes: [
            {
                id: "node-1",
                type: "image",
                title: "图片",
                position: { x: 0, y: 0 },
                width: 160,
                height: 240,
                metadata: { status: "success", storageKey },
            },
        ],
        connections: [],
    };
}

test("FsStorage 支持批量引用查询、永久删除与仅保留进行中任务引用的清理", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "ic-fs-storage-"));
    const storage = await FsStorage.open(dir);
    try {
        await storage.saveAsset("images", "image:keep-project", Readable.from(Buffer.from("proj-img")), "image/png", "test");
        await storage.saveAsset("images", "image:completed-orphan", Readable.from(Buffer.from("done-img")), "image/png", "test");
        await storage.saveAsset("previews", "image:completed-orphan", Readable.from(Buffer.from("done-prev")), "image/webp", "test");
        await storage.saveAsset("images", "image:running-task", Readable.from(Buffer.from("run-img")), "image/png", "test");
        await storage.saveAsset("images", "image:manual-delete", Readable.from(Buffer.from("del-img")), "image/png", "test");

        await storage.save("projects", "proj-1", sampleProject("proj-1", "测试画布", "image:keep-project"), "test");
        await storage.save("task", "task-completed", {
            fingerprint: "fp-done",
            snapshot: {
                taskId: "task-completed",
                action: "image",
                status: "completed",
                model: "test-model",
                createdAt: 1,
                updatedAt: 2,
                revision: "rev-1",
                result: [{ collection: "images", key: "image:completed-orphan", mimeType: "image/png" }],
            },
        }, "test");
        await storage.save("task", "task-running", {
            fingerprint: "fp-run",
            snapshot: {
                taskId: "task-running",
                action: "image",
                status: "running",
                model: "test-model",
                createdAt: 1,
                updatedAt: 2,
                revision: "rev-2",
                result: [{ collection: "images", key: "image:running-task", mimeType: "image/png" }],
            },
        }, "test");

        const entries = await storage.inspectEntries("images");
        assert.equal(entries.length, 4);
        assert.ok(entries.every((entry) => typeof entry.updatedAt === "number" && entry.updatedAt > 0));

        const refMap = await storage.inspectResourceReferences("images");
        assert.deepEqual(refMap["image:keep-project"], [{ kind: "project", id: "proj-1", title: "测试画布" }]);
        assert.equal(refMap["image:completed-orphan"], undefined);

        // 真永久删除指定文件，即使有预览或记录也会立刻从本地移除。
        await storage.removeAsset("images", "image:manual-delete", "test");
        assert.equal(await storage.openAsset("images", "image:manual-delete"), null);

        // cleanup() 会释放已被画布删除且仅存在于已完结任务日志中的废图及缩略图，同时保留进行中任务与活跃画布引用。
        const cleaned = await storage.cleanup();
        assert.equal(cleaned.files, 2);
        assert.equal(await storage.openAsset("images", "image:completed-orphan"), null);
        assert.equal(await storage.openAsset("previews", "image:completed-orphan"), null);

        const keptProj = await storage.openAsset("images", "image:keep-project");
        assert.ok(keptProj);
        await keptProj.handle.close();

        const keptRunning = await storage.openAsset("images", "image:running-task");
        assert.ok(keptRunning);
        await keptRunning.handle.close();
    } finally {
        await storage.close();
        await rm(dir, { recursive: true, force: true });
    }
});
