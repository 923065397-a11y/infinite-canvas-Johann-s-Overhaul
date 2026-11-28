import type { StorageReference } from "@infinite-canvas/shared/resource-references";
import type { StorageEntry } from "@infinite-canvas/shared/storage-inspection";
import type { Asset } from "@workbench/stores/use-asset-store";

export type GalleryFilter = "all" | "unused" | "used" | "asset";
export type GallerySort = "newest" | "largest" | "oldest";

export type GalleryUsageSummary = {
    totalCount: number;
    totalBytes: number;
    unusedCount: number;
    unusedBytes: number;
};

export type GalleryReferenceSummary = {
    label: string;
    detailLines: string[];
};

const shortKeyLength = 8;

/** 从条目与引用中提取便于阅读的卡片标题。 */
export function galleryItemTitle(entry: Pick<StorageEntry, "key" | "name">, references: readonly StorageReference[]): string {
    const assetRef = references.find((ref) => ref.kind === "asset" && ref.title?.trim());
    if (assetRef?.title) return assetRef.title.trim();
    if (entry.name && entry.name !== entry.key) return entry.name;
    const raw = entry.key.startsWith("image:") ? entry.key.slice("image:".length) : entry.key;
    return `本地图片 · ${raw.slice(0, shortKeyLength)}`;
}

/** 汇总图库总量与未引用废图统计。 */
export function summarizeGalleryUsage(
    entries: readonly StorageEntry[],
    referencesMap: Readonly<Record<string, readonly StorageReference[]>>,
): GalleryUsageSummary {
    let totalBytes = 0;
    let unusedCount = 0;
    let unusedBytes = 0;
    for (const entry of entries) {
        totalBytes += entry.bytes;
        if ((referencesMap[entry.key]?.length ?? 0) === 0) {
            unusedCount += 1;
            unusedBytes += entry.bytes;
        }
    }
    return { totalCount: entries.length, totalBytes, unusedCount, unusedBytes };
}

/** 筛选并排序本地图片条目，保持排序稳定可预测。 */
export function filterAndSortGalleryEntries(
    entries: readonly StorageEntry[],
    referencesMap: Readonly<Record<string, readonly StorageReference[]>>,
    options: { filter: GalleryFilter; sort: GallerySort; keyword?: string },
): StorageEntry[] {
    const query = options.keyword?.trim().toLowerCase() ?? "";
    const filtered = entries.filter((entry) => {
        const refs = referencesMap[entry.key] ?? [];
        if (options.filter === "unused" && refs.length > 0) return false;
        if (options.filter === "used" && refs.length === 0) return false;
        if (options.filter === "asset" && !refs.some((ref) => ref.kind === "asset")) return false;
        if (!query) return true;
        const haystack = [
            entry.key,
            entry.name,
            entry.mimeType ?? "",
            ...refs.map((ref) => `${ref.title ?? ""} ${ref.id}`),
        ].join(" ").toLowerCase();
        return haystack.includes(query);
    });
    return [...filtered].sort((a, b) => {
        if (options.sort === "largest") {
            if (b.bytes !== a.bytes) return b.bytes - a.bytes;
            return (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.key.localeCompare(b.key);
        }
        if (options.sort === "oldest") {
            return (a.updatedAt ?? 0) - (b.updatedAt ?? 0) || a.key.localeCompare(b.key);
        }
        return (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.key.localeCompare(b.key);
    });
}

function formatSingleReference(ref: StorageReference): string {
    switch (ref.kind) {
        case "project":
            return `画布「${ref.title || ref.id}」`;
        case "asset":
            return `我的资产「${ref.title || ref.id}」`;
        case "chat":
            return `对话「${ref.title || ref.id}」`;
        case "work":
            return `作品「${ref.title || ref.id}」`;
        case "image-record":
            return `生图记录 (${ref.id.slice(0, shortKeyLength)})`;
        case "video-record":
            return `视频记录 (${ref.id.slice(0, shortKeyLength)})`;
        case "audio-record":
            return `音频记录 (${ref.id.slice(0, shortKeyLength)})`;
        case "plugin-data":
            return `插件数据 (${ref.domain || ref.owner || ref.id})`;
    }
}

/** 归纳单张图片的引用状态标签与可读详情列表。 */
export function summarizeEntryReferences(references: readonly StorageReference[]): GalleryReferenceSummary {
    if (!references.length) return { label: "未引用", detailLines: [] };
    const projectCount = references.filter((ref) => ref.kind === "project").length;
    const assetCount = references.filter((ref) => ref.kind === "asset").length;
    const detailLines = Array.from(new Set(references.map(formatSingleReference)));
    if (projectCount > 0 && assetCount > 0) {
        return { label: `画布 ×${projectCount} · 资产`, detailLines };
    }
    if (projectCount > 0) return { label: `画布 ×${projectCount}`, detailLines };
    if (assetCount > 0) return { label: references.length > assetCount ? `资产 · 引用 ${references.length}` : "已入资产", detailLines };
    return { label: `记录 ×${references.length}`, detailLines };
}

/** 找出随磁盘原图永久删除后需要同步移除的失效「我的资产」条目 ID。 */
export function collectDeletedAssetIds(
    deletedKeys: Iterable<string>,
    referencesMap: Readonly<Record<string, readonly StorageReference[]>>,
    assets: readonly Asset[],
): string[] {
    const keySet = new Set(deletedKeys);
    const ids = new Set<string>();
    for (const key of keySet) {
        for (const ref of referencesMap[key] ?? []) {
            if (ref.kind === "asset") ids.add(ref.id);
        }
    }
    for (const asset of assets) {
        if (asset.kind === "image" && asset.data.storageKey && keySet.has(asset.data.storageKey)) {
            ids.add(asset.id);
        }
    }
    return [...ids];
}

/** 从引用集合里抽出带去重标题的受影响画布与资产摘要，供删除确认框提示。 */
export function collectDeleteImpactWarnings(
    keys: readonly string[],
    referencesMap: Readonly<Record<string, readonly StorageReference[]>>,
): { referencedKeyCount: number; labels: string[] } {
    let referencedKeyCount = 0;
    const labels = new Set<string>();
    for (const key of keys) {
        const refs = referencesMap[key] ?? [];
        if (!refs.length) continue;
        referencedKeyCount += 1;
        for (const ref of refs) labels.add(formatSingleReference(ref));
    }
    return { referencedKeyCount, labels: [...labels] };
}
