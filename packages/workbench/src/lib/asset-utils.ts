import type { CanvasAssetInput } from "@infinite-canvas/plugin-sdk";
import type { Asset } from "@workbench/stores/use-asset-store";

export type AssetAutoSavePreferences = {
    autoSaveGeneratedAssets?: boolean;
    autoSaveImportedAssets?: boolean;
};

export type MediaAssetIdentity = {
    kind: "image" | "video" | "audio";
    storageKey?: string;
    url?: string;
};

/** 判断画布媒体登记是否应受自动存入资产偏好开关放行。 */
export function shouldAutoRegisterCanvasAsset(source: string, preferences: AssetAutoSavePreferences): boolean {
    if (source === "生成") return Boolean(preferences.autoSaveGeneratedAssets);
    return preferences.autoSaveImportedAssets ?? true;
}

/** 按存储键或链接判断媒体资产是否已存在，避免重复收藏。 */
export function sameMediaAsset(asset: Asset, input: MediaAssetIdentity): boolean {
    if (asset.kind === "text" || asset.kind !== input.kind) return false;
    if (input.storageKey) return asset.data.storageKey === input.storageKey;
    if (!input.url) return false;
    return asset.kind === "image" ? asset.data.dataUrl === input.url : asset.data.url === input.url;
}

export function findMatchingMediaAsset(assets: readonly Asset[], input: MediaAssetIdentity) {
    return assets.find((asset) => sameMediaAsset(asset, input));
}

export function findMatchingTextAsset(assets: readonly Asset[], content: string) {
    return assets.find((asset) => asset.kind === "text" && asset.data.content === content);
}

/** 本地播放/显示地址属于宿主，正文、备注和插件元数据里的同名字段属于资产。 */
export function serializeAsset(asset: Asset): Asset {
    const coverUrl = asset.coverUrl.startsWith("blob:") ? "" : asset.coverUrl;
    if (asset.kind === "image") {
        const { dataUrl, storageKey } = asset.data;
        if (dataUrl?.startsWith("blob:") || (storageKey && dataUrl?.startsWith("data:"))) return { ...asset, coverUrl, data: { ...asset.data, dataUrl: "" } };
    }
    if (asset.kind === "video" || asset.kind === "audio") {
        const { url, storageKey } = asset.data;
        if (url?.startsWith("blob:") || (storageKey && url?.startsWith("data:"))) return { ...asset, coverUrl, data: { ...asset.data, url: "" } };
    }
    return { ...asset, coverUrl };
}

export function toCanvasAssetInput(asset: Asset): CanvasAssetInput {
    if (asset.kind === "text") return { kind: "text", content: asset.data.content, title: asset.title };
    if (asset.kind === "video" || asset.kind === "audio") return { kind: asset.kind, title: asset.title, ...asset.data };
    const { dataUrl, ...data } = asset.data;
    return { kind: "image", title: asset.title, url: dataUrl, ...data };
}
