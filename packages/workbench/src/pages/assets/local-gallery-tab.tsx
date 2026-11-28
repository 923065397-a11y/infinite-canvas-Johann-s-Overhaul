import type { StorageReference } from "@infinite-canvas/shared/resource-references";
import type { StorageEntry } from "@infinite-canvas/shared/storage-inspection";
import { Button as AssetButton } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@infinite-canvas/plugin-sdk/ui/select";
import { ListEmpty } from "@workbench/components/ui/list-empty";
import { workbenchMessageOptions } from "@workbench/components/ui/sonner";
import { findMatchingMediaAsset } from "@workbench/lib/asset-utils";
import {
    collectDeleteImpactWarnings,
    collectDeletedAssetIds,
    filterAndSortGalleryEntries,
    galleryItemTitle,
    summarizeEntryReferences,
    summarizeGalleryUsage,
    type GalleryFilter,
    type GallerySort,
} from "@workbench/lib/local-gallery-utils";
import { formatStorageBytes } from "@workbench/lib/local-storage-utils";
import {
    evictImagePreview,
    getImagePreviewRevision,
    imageBlobDimensions,
    loadImagePreview,
    previewUrlFor,
    readImageBlob,
    subscribeImagePreviews,
} from "@workbench/services/image-storage";
import { storageInspection } from "@workbench/services/storage-inspection/runtime";
import { storage } from "@workbench/services/storage/runtime";
import { flushAssetWrites, registerMediaAssetWithStatus, useAssetStore } from "@workbench/stores/use-asset-store";
import { saveAs } from "file-saver";
import { Check, CircleAlert, Download, ListChecks, LoaderCircle, MoreHorizontal, RefreshCw, Search, Star, Trash2, X } from "lucide-react";
import { Dialog, DropdownMenu } from "radix-ui";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { AssetContextMenuView, type AssetContextMenuItem } from "./asset-context-menu";
import { AssetDialog } from "./asset-dialog";

const galleryPageSize = 24;

const filterLabels: Record<GalleryFilter, string> = {
    all: "全部本地图片",
    unused: "未引用（可清理）",
    used: "使用中",
    asset: "已存为资产",
};

const sortLabels: Record<GallerySort, string> = {
    newest: "最新修改",
    largest: "体积最大",
    oldest: "最早修改",
};

type GalleryContextMenu = { x: number; y: number; entry: StorageEntry };

function formatDateTime(timestamp?: number | null) {
    if (!timestamp) return "未知时间";
    return new Date(timestamp).toLocaleString("zh-CN", { hour12: false });
}

function formatMimeLabel(mimeType: string | null) {
    if (!mimeType) return "IMAGE";
    const sub = mimeType.split("/")[1]?.split("+")[0] ?? mimeType;
    return sub.toUpperCase();
}

export function LocalGalleryTab({ tabSwitcher }: { tabSwitcher: ReactNode }) {
    const deleteDescriptionId = useId();
    const assets = useAssetStore((state) => state.assets);
    const [entries, setEntries] = useState<StorageEntry[]>([]);
    const [referencesMap, setReferencesMap] = useState<Record<string, StorageReference[]>>({});
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");
    const [keyword, setKeyword] = useState("");
    const [filter, setFilter] = useState<GalleryFilter>("all");
    const [sort, setSort] = useState<GallerySort>("newest");
    const [visibleCount, setVisibleCount] = useState(galleryPageSize);
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [previewEntry, setPreviewEntry] = useState<StorageEntry | null>(null);
    const [deleteTargets, setDeleteTargets] = useState<StorageEntry[] | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [savingKey, setSavingKey] = useState<string | null>(null);
    const [contextMenu, setContextMenu] = useState<GalleryContextMenu | null>(null);
    const loadMoreRef = useRef<HTMLDivElement>(null);
    const pageControllerRef = useRef<AbortController | null>(null);
    const refreshControllerRef = useRef<AbortController | null>(null);

    const refresh = useCallback(async () => {
        refreshControllerRef.current?.abort();
        const controller = new AbortController();
        refreshControllerRef.current = controller;
        setLoading(true);
        setLoadError("");
        try {
            await flushAssetWrites();
            if (controller.signal.aborted) return;
            const [nextEntries, nextReferences] = await Promise.all([
                storageInspection.entries("images"),
                storageInspection.allReferences("images", controller.signal),
            ]);
            if (controller.signal.aborted) return;
            setEntries(nextEntries);
            setReferencesMap(nextReferences);
            const availableKeys = new Set(nextEntries.map((item) => item.key));
            setSelected((previous) => {
                const next = new Set([...previous].filter((key) => availableKeys.has(key)));
                return next.size === previous.size ? previous : next;
            });
            setPreviewEntry((current) => current ? nextEntries.find((item) => item.key === current.key) ?? null : null);
        } catch (error) {
            if (controller.signal.aborted) return;
            console.error("[gallery] load entries", error);
            setLoadError("读取本地图片列表失败，请点击刷新重试。");
        } finally {
            if (refreshControllerRef.current === controller) refreshControllerRef.current = null;
            if (!controller.signal.aborted) setLoading(false);
        }
    }, []);

    useLayoutEffect(() => {
        const controller = new AbortController();
        pageControllerRef.current = controller;
        void refresh();
        return () => {
            controller.abort();
            refreshControllerRef.current?.abort();
            if (pageControllerRef.current === controller) pageControllerRef.current = null;
        };
    }, [refresh]);

    // 将内存态 useAssetStore 的变更实时合并进「资产」引用，避免刚取消收藏时状态滞后。
    const mergedReferencesMap = useMemo(() => {
        const assetsByKey = new Map<string, StorageReference[]>();
        for (const asset of assets) {
            if (asset.kind !== "image" || !asset.data.storageKey) continue;
            const ref: StorageReference = { kind: "asset", id: asset.id, title: asset.title };
            const list = assetsByKey.get(asset.data.storageKey);
            if (list) list.push(ref);
            else assetsByKey.set(asset.data.storageKey, [ref]);
        }
        const merged: Record<string, StorageReference[]> = {};
        for (const entry of entries) {
            const nonAsset = (referencesMap[entry.key] ?? []).filter((ref) => ref.kind !== "asset");
            const currentAssets = assetsByKey.get(entry.key) ?? [];
            merged[entry.key] = [...nonAsset, ...currentAssets];
        }
        return merged;
    }, [assets, entries, referencesMap]);

    const summary = useMemo(() => summarizeGalleryUsage(entries, mergedReferencesMap), [entries, mergedReferencesMap]);

    const filteredEntries = useMemo(
        () => filterAndSortGalleryEntries(entries, mergedReferencesMap, { filter, sort, keyword }),
        [entries, mergedReferencesMap, filter, sort, keyword],
    );

    const visibleEntries = useMemo(() => filteredEntries.slice(0, visibleCount), [filteredEntries, visibleCount]);
    const hasMoreEntries = visibleCount < filteredEntries.length;

    useEffect(() => {
        for (const entry of visibleEntries) void loadImagePreview(entry.key);
    }, [visibleEntries]);

    useEffect(() => {
        const target = loadMoreRef.current;
        if (!target || !hasMoreEntries) return;
        const observer = new IntersectionObserver((items) => {
            if (items.some((item) => item.isIntersecting)) setVisibleCount((count) => count + galleryPageSize);
        }, { rootMargin: "240px" });
        observer.observe(target);
        return () => observer.disconnect();
    }, [hasMoreEntries, visibleCount]);

    const selectedEntries = useMemo(() => entries.filter((entry) => selected.has(entry.key)), [entries, selected]);
    const selectedBytes = useMemo(() => selectedEntries.reduce((sum, entry) => sum + entry.bytes, 0), [selectedEntries]);
    const unusedEntries = useMemo(
        () => filteredEntries.filter((entry) => (mergedReferencesMap[entry.key]?.length ?? 0) === 0),
        [filteredEntries, mergedReferencesMap],
    );
    const allFilteredSelected = filteredEntries.length > 0 && filteredEntries.every((entry) => selected.has(entry.key));

    const toggleSelected = (key: string) => setSelected((previous) => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });

    const stopSelecting = () => {
        setSelecting(false);
        setSelected(new Set());
    };

    const selectAllUnused = () => {
        if (!unusedEntries.length) {
            toast.info("当前列表中没有未引用的废图", workbenchMessageOptions.info);
            return;
        }
        setSelecting(true);
        setSelected(new Set(unusedEntries.map((entry) => entry.key)));
    };

    const toggleSelectAll = () => setSelected((previous) => {
        const next = new Set(previous);
        if (allFilteredSelected) for (const entry of filteredEntries) next.delete(entry.key);
        else for (const entry of filteredEntries) next.add(entry.key);
        return next;
    });

    const downloadEntry = async (entry: StorageEntry) => {
        const signal = pageControllerRef.current?.signal;
        if (!signal || signal.aborted) return;
        try {
            const blob = await readImageBlob(entry.key, undefined, { signal });
            signal.throwIfAborted();
            const ext = (blob.type || entry.mimeType || "image/png").split("/")[1]?.split("+")[0] || "png";
            const refs = mergedReferencesMap[entry.key] ?? [];
            saveAs(blob, `${galleryItemTitle(entry, refs)}.${ext}`);
        } catch (error) {
            if (signal.aborted) return;
            console.error("[gallery] download", entry.key, error);
            toast.error("读取原图失败，请稍后重试。", workbenchMessageOptions.error);
        }
    };

    const saveEntryToAssets = async (entry: StorageEntry) => {
        const signal = pageControllerRef.current?.signal;
        if (!signal || signal.aborted || savingKey) return;
        const currentAssets = useAssetStore.getState().assets;
        if (findMatchingMediaAsset(currentAssets, { kind: "image", storageKey: entry.key })) {
            toast.info("该图片已在「我的资产」中", workbenchMessageOptions.info);
            return;
        }
        setSavingKey(entry.key);
        try {
            const blob = await readImageBlob(entry.key, undefined, { signal });
            const dimensions = await imageBlobDimensions(blob, signal);
            signal.throwIfAborted();
            const refs = mergedReferencesMap[entry.key] ?? [];
            const result = await registerMediaAssetWithStatus({
                kind: "image",
                storageKey: entry.key,
                width: dimensions.width,
                height: dimensions.height,
                bytes: blob.size || entry.bytes,
                mimeType: blob.type || entry.mimeType || "image/png",
                title: galleryItemTitle(entry, refs),
                source: "本地图库",
            });
            if (signal.aborted) return;
            if (!result.id) {
                toast.error("加入资产失败，请重试。", workbenchMessageOptions.error);
                return;
            }
            toast.success(result.created ? "已存入「我的资产」" : "该图片已在「我的资产」中", workbenchMessageOptions.success);
        } catch (error) {
            if (signal.aborted) return;
            console.error("[gallery] save to assets", entry.key, error);
            toast.error("存入我的资产失败，请稍后重试。", workbenchMessageOptions.error);
        } finally {
            if (!signal.aborted) setSavingKey(null);
        }
    };

    const confirmPermanentDelete = async () => {
        const signal = pageControllerRef.current?.signal;
        if (!deleteTargets?.length || deleting || !signal || signal.aborted) return;
        setDeleting(true);
        const deletedEntries: StorageEntry[] = [];
        let failedCount = 0;
        try {
            for (const entry of deleteTargets) {
                try {
                    await storage.images.removeItem(entry.key);
                    await storage.previews.removeItem(entry.key).catch(() => undefined);
                    evictImagePreview(entry.key);
                    deletedEntries.push(entry);
                } catch (error) {
                    console.error("[gallery] permanent delete", entry.key, error);
                    failedCount += 1;
                }
            }
            if (!deletedEntries.length) {
                toast.error("永久删除失败，请检查本地存储状态后重试。", workbenchMessageOptions.error);
                return;
            }
            const deletedKeys = new Set(deletedEntries.map((entry) => entry.key));
            const deletedAssetIds = collectDeletedAssetIds(deletedKeys, mergedReferencesMap, useAssetStore.getState().assets);
            if (deletedAssetIds.length) {
                const assetStore = useAssetStore.getState();
                for (const id of deletedAssetIds) assetStore.removeAsset(id);
                await flushAssetWrites().catch((error) => {
                    console.error("[gallery] cleanup linked assets failed", error);
                });
            }
            if (signal.aborted) return;
            setEntries((previous) => previous.filter((item) => !deletedKeys.has(item.key)));
            setReferencesMap((previous) => {
                const next = { ...previous };
                for (const key of deletedKeys) delete next[key];
                return next;
            });
            setSelected((previous) => {
                const next = new Set(previous);
                for (const key of deletedKeys) next.delete(key);
                return next;
            });
            setPreviewEntry((current) => current && deletedKeys.has(current.key) ? null : current);
            setDeleteTargets(null);
            if (!selecting || deletedKeys.size === selected.size) stopSelecting();

            const freedBytes = deletedEntries.reduce((sum, entry) => sum + entry.bytes, 0);
            if (failedCount > 0) {
                toast.warning(`已永久删除 ${deletedEntries.length} 张（释放 ${formatStorageBytes(freedBytes)}），${failedCount} 张删除失败`, workbenchMessageOptions.warning);
            } else {
                toast.success(`已永久删除 ${deletedEntries.length} 张本地图片，释放 ${formatStorageBytes(freedBytes)}`, workbenchMessageOptions.success);
            }
        } finally {
            if (!signal.aborted) setDeleting(false);
        }
    };

    const entryMenuItems = (entry: StorageEntry): AssetContextMenuItem[] => {
        const refs = mergedReferencesMap[entry.key] ?? [];
        const inAssets = refs.some((ref) => ref.kind === "asset");
        return [
            { label: "查看原图", run: () => setPreviewEntry(entry) },
            { label: "下载原图", run: () => void downloadEntry(entry) },
            { label: inAssets ? "已在我的资产中" : "存入我的资产", disabled: inAssets || savingKey === entry.key, run: () => void saveEntryToAssets(entry) },
            { separator: true },
            { label: "永久删除", run: () => setDeleteTargets([entry]), danger: true },
        ];
    };

    const openContextMenu = (event: ReactMouseEvent, entry: StorageEntry) => {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({
            entry,
            x: Math.max(8, Math.min(event.clientX, window.innerWidth - 200)),
            y: Math.max(8, Math.min(event.clientY, window.innerHeight - 240)),
        });
    };

    const deleteImpact = useMemo(
        () => deleteTargets ? collectDeleteImpactWarnings(deleteTargets.map((entry) => entry.key), mergedReferencesMap) : { referencedKeyCount: 0, labels: [] },
        [deleteTargets, mergedReferencesMap],
    );
    const deleteTotalBytes = useMemo(
        () => deleteTargets ? deleteTargets.reduce((sum, entry) => sum + entry.bytes, 0) : 0,
        [deleteTargets],
    );

    return (
        <div className="mx-auto w-full max-w-[1600px]">
            <header className="asset-toolbar">
                {tabSwitcher}

                <label className="asset-toolbar-search">
                    <Search aria-hidden className="size-4 shrink-0 text-(--asset-secondary)" />
                    <Input value={keyword} placeholder="搜索名称、标识或关联画布" aria-label="搜索本地图片"
                        onChange={(event) => { setKeyword(event.target.value); setVisibleCount(galleryPageSize); }} />
                    {keyword && <button type="button" aria-label="清空搜索" className="asset-clear"
                        onClick={() => { setKeyword(""); setVisibleCount(galleryPageSize); }}><X aria-hidden className="size-3.5" /></button>}
                </label>

                <Select value={filter} onValueChange={(value) => { setFilter(value as GalleryFilter); setVisibleCount(galleryPageSize); }}>
                    <SelectTrigger className="asset-toolbar-select" aria-label="引用状态筛选"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        {(Object.keys(filterLabels) as GalleryFilter[]).map((option) => (
                            <SelectItem key={option} value={option}>{filterLabels[option]}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                <Select value={sort} onValueChange={(value) => { setSort(value as GallerySort); setVisibleCount(galleryPageSize); }}>
                    <SelectTrigger className="asset-toolbar-select" aria-label="排序方式"><SelectValue /></SelectTrigger>
                    <SelectContent>
                        {(Object.keys(sortLabels) as GallerySort[]).map((option) => (
                            <SelectItem key={option} value={option}>{sortLabels[option]}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>

                <div className="asset-toolbar-actions">
                    <AssetButton type="button" variant="outline" className="asset-toolbar-button" aria-pressed={selecting}
                        onClick={() => selecting ? stopSelecting() : setSelecting(true)}>
                        <ListChecks aria-hidden className="size-4" />批量选择
                    </AssetButton>
                    {summary.unusedCount > 0 && (
                        <AssetButton type="button" variant="outline" className="asset-toolbar-button" onClick={selectAllUnused}>
                            <Trash2 aria-hidden className="size-4" />选中未引用 ({summary.unusedCount})
                        </AssetButton>
                    )}
                    <AssetButton type="button" variant="outline" className="asset-toolbar-button" aria-busy={loading} disabled={loading}
                        onClick={() => void refresh()}>
                        <RefreshCw aria-hidden className={`size-4 ${loading ? "animate-spin" : ""}`} />刷新
                    </AssetButton>
                </div>
            </header>

            <div className="asset-gallery-summary">
                <span>
                    本地共 <strong>{summary.totalCount}</strong> 张原图（{formatStorageBytes(summary.totalBytes)}）
                    {summary.unusedCount > 0 ? <> · 未引用废图 <strong>{summary.unusedCount}</strong> 张（可释放 {formatStorageBytes(summary.unusedBytes)}）</> : " · 当前无未引用废图"}
                </span>
                <span className="text-(--asset-secondary)">此处删除将直接抹除本地存储原图与缩略图，无法通过画布撤销</span>
            </div>

            {selecting ? (
                <div className="asset-batch-bar">
                    <span className="text-sm">已选 {selectedEntries.length} 张（共 {formatStorageBytes(selectedBytes)}）</span>
                    <AssetButton type="button" variant="outline" size="sm" className="asset-delete" disabled={!selectedEntries.length}
                        onClick={() => setDeleteTargets(selectedEntries)}>
                        <Trash2 className="size-3.5" />永久删除
                    </AssetButton>
                    <AssetButton type="button" variant="outline" size="sm" disabled={!unusedEntries.length} onClick={selectAllUnused}>
                        全选未引用 ({unusedEntries.length})
                    </AssetButton>
                    <AssetButton type="button" variant="outline" size="sm" disabled={!filteredEntries.length} onClick={toggleSelectAll}>
                        {allFilteredSelected ? "取消全选" : "全选当前"}
                    </AssetButton>
                    <button type="button" className="asset-breadcrumb ml-auto" onClick={stopSelecting}>取消</button>
                </div>
            ) : null}

            {loadError ? (
                <div role="alert" className="mt-5 flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-600 dark:text-red-400">
                    <CircleAlert aria-hidden className="size-4 shrink-0" />
                    <span>{loadError}</span>
                </div>
            ) : null}

            <div className="mt-5 flex flex-col gap-5">
                {loading && !entries.length ? (
                    <div role="status" className="flex min-h-64 flex-col items-center justify-center gap-2 text-sm text-(--asset-secondary)">
                        <LoaderCircle aria-hidden className="size-5 animate-spin" />正在扫描本地图片…
                    </div>
                ) : visibleEntries.length ? (
                    <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
                        {visibleEntries.map((entry) => (
                            <GalleryCard
                                key={entry.key}
                                entry={entry}
                                references={mergedReferencesMap[entry.key] ?? []}
                                selecting={selecting}
                                selected={selected.has(entry.key)}
                                onSelect={() => toggleSelected(entry.key)}
                                onOpen={() => setPreviewEntry(entry)}
                                menuItems={entryMenuItems(entry)}
                                onContextMenu={(event) => openContextMenu(event, entry)}
                            />
                        ))}
                    </div>
                ) : (
                    <ListEmpty className="py-24" text={keyword.trim() ? "没有找到匹配的本地图片" : filter === "unused" ? "当前没有未引用的本地图片" : "本地存储中还没有图片"} />
                )}

                {filteredEntries.length ? (
                    <p className="text-center text-[13px] text-stone-500 dark:text-stone-400">
                        {hasMoreEntries ? `共 ${filteredEntries.length} 张图片` : `已显示全部 ${filteredEntries.length} 张图片`}
                    </p>
                ) : null}

                {hasMoreEntries ? <div ref={loadMoreRef} aria-hidden className="h-8" /> : null}
            </div>

            {contextMenu && (
                <AssetContextMenuView x={contextMenu.x} y={contextMenu.y} items={entryMenuItems(contextMenu.entry)} onClose={() => setContextMenu(null)} />
            )}

            <GalleryDetailDialog
                entry={previewEntry}
                references={previewEntry ? mergedReferencesMap[previewEntry.key] ?? [] : []}
                saving={Boolean(previewEntry && savingKey === previewEntry.key)}
                onClose={() => setPreviewEntry(null)}
                onDownload={downloadEntry}
                onSaveToAssets={saveEntryToAssets}
                onDelete={(entry) => setDeleteTargets([entry])}
            />

            <AssetDialog
                title={deleteTargets?.length === 1 ? "永久删除本地图片" : "批量永久删除本地图片"}
                open={Boolean(deleteTargets?.length)}
                width={520}
                descriptionId={deleteDescriptionId}
                onDismiss={() => { if (!deleting) setDeleteTargets(null); }}
                action={
                    <AssetButton type="button" variant="destructive" aria-label="永久删除" aria-busy={deleting} onClick={() => void confirmPermanentDelete()}>
                        {deleting && <LoaderCircle aria-hidden className="size-4 animate-spin" />}永久删除
                    </AssetButton>
                }
            >
                <div id={deleteDescriptionId} className="space-y-3 text-sm leading-6">
                    <p>
                        确定永久删除选中的 <strong>{deleteTargets?.length ?? 0}</strong> 张本地图片吗（共 {formatStorageBytes(deleteTotalBytes)}）？
                        此操作会直接从本地硬盘移除原图与缩略图，无法通过画布撤销恢复。
                    </p>
                    {deleteImpact.referencedKeyCount > 0 ? (
                        <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs leading-5 text-red-600 dark:text-red-400">
                            <p className="font-medium">
                                注意：其中 {deleteImpact.referencedKeyCount} 张图片正在被画布、资产或记录引用；永久删除后对应节点将无法加载图片，关联的「我的资产」条目也会一并移除：
                            </p>
                            <p className="mt-1 break-words">
                                {deleteImpact.labels.slice(0, 6).join("、")}
                                {deleteImpact.labels.length > 6 ? ` 等共 ${deleteImpact.labels.length} 处` : ""}
                            </p>
                        </div>
                    ) : null}
                </div>
            </AssetDialog>
        </div>
    );
}

function GalleryCard({
    entry,
    references,
    selecting,
    selected,
    onSelect,
    onOpen,
    menuItems,
    onContextMenu,
}: {
    entry: StorageEntry;
    references: readonly StorageReference[];
    selecting: boolean;
    selected: boolean;
    onSelect: () => void;
    onOpen: () => void;
    menuItems: AssetContextMenuItem[];
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
    useSyncExternalStore(subscribeImagePreviews, getImagePreviewRevision);
    const [failedCover, setFailedCover] = useState<string>();
    const cover = previewUrlFor(entry.key);
    const title = galleryItemTitle(entry, references);
    const refSummary = summarizeEntryReferences(references);
    const activate = selecting ? onSelect : onOpen;

    const badge = selecting ? (
        <button type="button" className={`asset-select-badge${selected ? " is-selected" : ""}`}
            aria-label={selected ? "取消选择" : "选择图片"} aria-pressed={selected}
            onClick={(event) => { event.stopPropagation(); onSelect(); }}>
            {selected && <Check aria-hidden className="size-3.5" />}
        </button>
    ) : null;

    const menu = selecting ? null : (
        <div className="asset-card-more-wrap">
            <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild>
                    <button type="button" className="asset-card-more" aria-label={`${title} 操作`}><MoreHorizontal aria-hidden className="size-4" /></button>
                </DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                    <DropdownMenu.Content align="end" sideOffset={4} className="asset-folder-menu">
                        {menuItems.map((item, index) => "separator" in item
                            ? <DropdownMenu.Separator key={`separator-${index}`} className="asset-folder-menu-separator" />
                            : <DropdownMenu.Item key={item.label} disabled={item.disabled}
                                className={`asset-folder-menu-item${item.danger ? " asset-folder-menu-danger" : ""}`}
                                onSelect={() => { if (!item.disabled) item.run(); }}>
                                {item.label}
                            </DropdownMenu.Item>)}
                    </DropdownMenu.Content>
                </DropdownMenu.Portal>
            </DropdownMenu.Root>
        </div>
    );

    return (
        <article className={`asset-card relative overflow-hidden${selected ? " is-selected" : ""}`} data-gallery-card onContextMenu={onContextMenu}>
            {badge}{menu}
            <button type="button" aria-label={title} aria-pressed={selecting ? selected : undefined} className="asset-card-cover block cursor-pointer text-left" onClick={activate}>
                {cover && cover !== failedCover ? (
                    <img src={cover} alt={title} onError={() => setFailedCover(cover)} className="aspect-[4/3] w-full object-cover" />
                ) : (
                    <div className="flex aspect-[4/3] items-center justify-center bg-stone-100 p-5 text-center text-sm text-stone-500 dark:bg-stone-900 dark:text-stone-400">
                        加载缩略图…
                    </div>
                )}
            </button>
            <button type="button" className="block w-full cursor-pointer text-left" onClick={activate}>
                <div className="space-y-1.5 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                        <h2 className="line-clamp-1 min-w-0 flex-1 text-sm font-semibold text-stone-950 dark:text-stone-100">{title}</h2>
                        <span className="asset-tag shrink-0">{formatMimeLabel(entry.mimeType)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="asset-tag">{formatStorageBytes(entry.bytes)}</span>
                        <span className={`asset-tag ${references.length === 0 ? "asset-tag-unused" : "asset-tag-used"}`}
                            title={refSummary.detailLines.length ? refSummary.detailLines.join("\n") : "当前未被任何画布、资产、对话或生成记录引用"}>
                            {refSummary.label}
                        </span>
                    </div>
                </div>
            </button>
        </article>
    );
}

function GalleryDetailDialog({
    entry,
    references,
    saving,
    onClose,
    onDownload,
    onSaveToAssets,
    onDelete,
}: {
    entry: StorageEntry | null;
    references: readonly StorageReference[];
    saving: boolean;
    onClose: () => void;
    onDownload: (entry: StorageEntry) => void;
    onSaveToAssets: (entry: StorageEntry) => void;
    onDelete: (entry: StorageEntry) => void;
}) {
    const [originalUrl, setOriginalUrl] = useState<string>();
    const [originalError, setOriginalError] = useState(false);
    const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);

    useEffect(() => {
        if (!entry) {
            setOriginalUrl(undefined);
            setOriginalError(false);
            setDimensions(null);
            return;
        }
        const controller = new AbortController();
        let active = true;
        let url: string | undefined;
        setOriginalUrl(undefined);
        setOriginalError(false);
        setDimensions(null);
        readImageBlob(entry.key, undefined, { signal: controller.signal }).then((blob) => {
            if (!active) return;
            url = URL.createObjectURL(blob);
            setOriginalUrl(url);
        }).catch((error) => {
            if (active && !controller.signal.aborted) {
                console.error("[gallery] read original", error);
                setOriginalError(true);
            }
        });
        return () => {
            active = false;
            controller.abort();
            if (url) URL.revokeObjectURL(url);
        };
    }, [entry]);

    const title = entry ? galleryItemTitle(entry, references) : "";
    const refSummary = summarizeEntryReferences(references);
    const inAssets = references.some((ref) => ref.kind === "asset");
    const meta = entry ? [
        dimensions ? `${dimensions.width} × ${dimensions.height}` : null,
        formatStorageBytes(entry.bytes),
        entry.mimeType ?? "image",
        formatDateTime(entry.updatedAt),
    ].filter(Boolean).join(" · ") : "";

    return (
        <Dialog.Root open={Boolean(entry)} onOpenChange={(open) => { if (!open) onClose(); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-[1000] bg-black/45" />
                <Dialog.Content aria-describedby={undefined}
                    className="asset-detail workbench-dialog fixed top-1/2 left-1/2 z-[1000] w-[calc(100%-24px)] max-w-[780px] -translate-x-1/2 -translate-y-1/2 rounded-lg bg-(--workbench-elevated-panel) p-5 text-(--workbench-elevated-text) outline-none">
                    <Dialog.Close aria-label="关闭" className="absolute right-3 top-3 grid size-8 place-items-center rounded text-current/50 hover:bg-muted hover:text-current">
                        <X aria-hidden className="size-5" />
                    </Dialog.Close>
                    {entry ? (
                        <div className="flex h-[min(560px,74vh)] flex-col gap-3">
                            <Dialog.Title className="shrink-0 pr-8 text-base font-semibold">{title}</Dialog.Title>
                            <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-lg border border-stone-200 bg-stone-950 dark:border-stone-800">
                                {originalUrl ? (
                                    <img src={originalUrl} alt={title}
                                        onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
                                        className="mx-auto block max-h-full max-w-full object-contain" />
                                ) : originalError ? (
                                    <div className="grid min-h-48 place-items-center text-sm text-stone-400">暂时无法读取原图</div>
                                ) : (
                                    <div className="grid min-h-48 place-items-center text-sm text-stone-400">正在读取原图…</div>
                                )}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-(--asset-secondary)">
                                <span>{meta}</span>
                                <span className={`asset-tag ${references.length === 0 ? "asset-tag-unused" : "asset-tag-used"}`}>{refSummary.label}</span>
                                {refSummary.detailLines.length ? (
                                    <span className="truncate max-w-full" title={refSummary.detailLines.join("、")}>
                                        引用：{refSummary.detailLines.join("、")}
                                    </span>
                                ) : null}
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                <AssetButton type="button" size="sm" variant="outline" onClick={() => onDownload(entry)}>
                                    <Download className="size-4" />下载原图
                                </AssetButton>
                                <AssetButton type="button" size="sm" variant="outline" disabled={inAssets || saving} onClick={() => onSaveToAssets(entry)}>
                                    {saving ? <LoaderCircle className="size-4 animate-spin" /> : <Star className="size-4" />}
                                    {inAssets ? "已在我的资产中" : "存入我的资产"}
                                </AssetButton>
                                <AssetButton type="button" size="sm" variant="destructive" className="ml-auto" onClick={() => onDelete(entry)}>
                                    <Trash2 className="size-4" />永久删除
                                </AssetButton>
                            </div>
                        </div>
                    ) : null}
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}
