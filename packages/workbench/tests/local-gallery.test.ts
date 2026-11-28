import assert from "node:assert/strict";
import { test } from "node:test";
import type { StorageReference } from "@infinite-canvas/shared/resource-references";
import type { StorageEntry } from "@infinite-canvas/shared/storage-inspection";
import type { Asset } from "../src/stores/use-asset-store.ts";
import {
    collectDeleteImpactWarnings,
    collectDeletedAssetIds,
    filterAndSortGalleryEntries,
    galleryItemTitle,
    summarizeEntryReferences,
    summarizeGalleryUsage,
} from "../src/lib/local-gallery-utils.ts";

const entries: StorageEntry[] = [
    { key: "image:aaa11111", name: "image:aaa11111", bytes: 1000, mimeType: "image/png", updatedAt: 100 },
    { key: "image:bbb22222", name: "image:bbb22222", bytes: 5000, mimeType: "image/jpeg", updatedAt: 300 },
    { key: "image:ccc33333", name: "image:ccc33333", bytes: 2500, mimeType: "image/webp", updatedAt: 200 },
];

const referencesMap: Record<string, StorageReference[]> = {
    "image:aaa11111": [
        { kind: "project", id: "proj-1", title: "分镜画布" },
        { kind: "asset", id: "asset-1", title: "女主立绘" },
    ],
    "image:bbb22222": [],
    "image:ccc33333": [{ kind: "image-record", id: "rec-1" }],
};

test("summarizeGalleryUsage 正确统计总量与未引用废图占用", () => {
    assert.deepEqual(summarizeGalleryUsage(entries, referencesMap), {
        totalCount: 3,
        totalBytes: 8500,
        unusedCount: 1,
        unusedBytes: 5000,
    });
});

test("filterAndSortGalleryEntries 支持引用状态筛选、关键字搜索与多种排序", () => {
    assert.deepEqual(
        filterAndSortGalleryEntries(entries, referencesMap, { filter: "all", sort: "newest" }).map((e) => e.key),
        ["image:bbb22222", "image:ccc33333", "image:aaa11111"],
    );
    assert.deepEqual(
        filterAndSortGalleryEntries(entries, referencesMap, { filter: "all", sort: "largest" }),
        [entries[1], entries[2], entries[0]],
    );
    assert.deepEqual(
        filterAndSortGalleryEntries(entries, referencesMap, { filter: "unused", sort: "newest" }).map((e) => e.key),
        ["image:bbb22222"],
    );
    assert.deepEqual(
        filterAndSortGalleryEntries(entries, referencesMap, { filter: "used", sort: "oldest" }).map((e) => e.key),
        ["image:aaa11111", "image:ccc33333"],
    );
    assert.deepEqual(
        filterAndSortGalleryEntries(entries, referencesMap, { filter: "asset", sort: "newest" }).map((e) => e.key),
        ["image:aaa11111"],
    );
    assert.deepEqual(
        filterAndSortGalleryEntries(entries, referencesMap, { filter: "all", sort: "newest", keyword: "分镜画布" }).map((e) => e.key),
        ["image:aaa11111"],
    );
});

test("galleryItemTitle 与 summarizeEntryReferences 输出准确可读", () => {
    assert.equal(galleryItemTitle(entries[0], referencesMap["image:aaa11111"]), "女主立绘");
    assert.equal(galleryItemTitle(entries[1], []), "本地图片 · bbb22222");

    assert.deepEqual(summarizeEntryReferences([]), { label: "未引用", detailLines: [] });
    assert.equal(summarizeEntryReferences(referencesMap["image:aaa11111"]).label, "画布 ×1 · 资产");
    assert.equal(summarizeEntryReferences(referencesMap["image:ccc33333"]).label, "记录 ×1");
});

test("永久删除影响评估与失效资产同步收集", () => {
    const impact = collectDeleteImpactWarnings(["image:aaa11111", "image:bbb22222"], referencesMap);
    assert.equal(impact.referencedKeyCount, 1);
    assert.deepEqual(impact.labels, ["画布「分镜画布」", "我的资产「女主立绘」"]);

    const assets: Asset[] = [
        {
            id: "asset-1",
            kind: "image",
            title: "女主立绘",
            coverUrl: "",
            source: "Canvas",
            folderId: "default",
            createdAt: "2026-11-28T00:00:00.000Z",
            updatedAt: "2026-11-28T00:00:00.000Z",
            data: { storageKey: "image:aaa11111", width: 512, height: 512, bytes: 1000, mimeType: "image/png" },
        },
        {
            id: "asset-other",
            kind: "image",
            title: "其他资产",
            coverUrl: "",
            source: "Canvas",
            folderId: "default",
            createdAt: "2026-11-28T00:00:00.000Z",
            updatedAt: "2026-11-28T00:00:00.000Z",
            data: { storageKey: "image:keep", width: 512, height: 512, bytes: 1000, mimeType: "image/png" },
        },
    ];
    assert.deepEqual(collectDeletedAssetIds(["image:aaa11111", "image:bbb22222"], referencesMap, assets), ["asset-1"]);
});
