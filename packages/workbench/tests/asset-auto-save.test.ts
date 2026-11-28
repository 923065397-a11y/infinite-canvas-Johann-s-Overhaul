import assert from "node:assert/strict";
import { test } from "node:test";
import type { Asset } from "../src/stores/use-asset-store.ts";
import { findMatchingMediaAsset, findMatchingTextAsset, shouldAutoRegisterCanvasAsset } from "../src/lib/asset-utils.ts";

test("画布自动存资产开关分别控制生成结果与上传编辑", () => {
    assert.equal(shouldAutoRegisterCanvasAsset("生成", { autoSaveGeneratedAssets: false, autoSaveImportedAssets: true }), false);
    assert.equal(shouldAutoRegisterCanvasAsset("生成", { autoSaveGeneratedAssets: true, autoSaveImportedAssets: false }), true);
    assert.equal(shouldAutoRegisterCanvasAsset("生成", {}), false);

    assert.equal(shouldAutoRegisterCanvasAsset("上传", { autoSaveGeneratedAssets: false, autoSaveImportedAssets: true }), true);
    assert.equal(shouldAutoRegisterCanvasAsset("上传", { autoSaveGeneratedAssets: true, autoSaveImportedAssets: false }), false);
    assert.equal(shouldAutoRegisterCanvasAsset("画布", { autoSaveGeneratedAssets: false, autoSaveImportedAssets: false }), false);
    assert.equal(shouldAutoRegisterCanvasAsset("上传", {}), true);
});

test("媒体与文本资产按 storageKey、链接与文本内容精准去重", () => {
    const assets: Asset[] = [
        {
            id: "img-1",
            kind: "image",
            title: "分镜成图",
            coverUrl: "",
            source: "Canvas",
            folderId: "default",
            createdAt: "2026-11-28T00:00:00.000Z",
            updatedAt: "2026-11-28T00:00:00.000Z",
            data: { storageKey: "image:abc", dataUrl: "", width: 1536, height: 1024, bytes: 1000, mimeType: "image/png" },
        },
        {
            id: "img-url",
            kind: "image",
            title: "外链图",
            coverUrl: "",
            source: "Canvas",
            folderId: "default",
            createdAt: "2026-11-28T00:00:00.000Z",
            updatedAt: "2026-11-28T00:00:00.000Z",
            data: { dataUrl: "https://example.com/a.png", width: 512, height: 512, bytes: 0, mimeType: "image/png" },
        },
        {
            id: "txt-1",
            kind: "text",
            title: "风格块",
            coverUrl: "",
            source: "Canvas",
            folderId: "default",
            createdAt: "2026-11-28T00:00:00.000Z",
            updatedAt: "2026-11-28T00:00:00.000Z",
            data: { content: "sharp nib-pen manga brushwork" },
        },
    ];

    assert.equal(findMatchingMediaAsset(assets, { kind: "image", storageKey: "image:abc", url: "blob:preview" })?.id, "img-1");
    assert.equal(findMatchingMediaAsset(assets, { kind: "video", storageKey: "image:abc" }), undefined);
    assert.equal(findMatchingMediaAsset(assets, { kind: "image", storageKey: "image:other" }), undefined);
    assert.equal(findMatchingMediaAsset(assets, { kind: "image", url: "https://example.com/a.png" })?.id, "img-url");

    assert.equal(findMatchingTextAsset(assets, "sharp nib-pen manga brushwork")?.id, "txt-1");
    assert.equal(findMatchingTextAsset(assets, "different prompt"), undefined);
});
