import { archiveThreadSchema, chatImageKeys } from "./chat.js";
import { canvasDocumentSchema, pluginStandaloneWorkSchema, type CanvasNodeData } from "./canvas/schema/canvas.js";
import { canvasNodeMedia } from "./canvas/ops/archive-resources.js";
import { extensionIdSchema } from "./plugins.js";
import { StorageError } from "./storage-data.js";
import { pluginSyncSnapshotSchema, pluginSyncStoragePrefix } from "./sync-data.js";
import { assetResources, assetLibrarySchema, generationResources, portableGenerationRecord } from "./sync-records.js";
import { archiveResourceId, archiveResourceSchema, archiveResources, type ArchiveResource } from "./work-archive.js";

export type StorageReference = {
    kind: "project" | "work" | "chat" | "asset" | "image-record" | "video-record" | "audio-record" | "plugin-data";
    id: string;
    title?: string;
    owner?: string;
    domain?: string;
    projectId?: string;
};

export function projectMediaResources(doc: { readonly nodes: readonly CanvasNodeData[] }) {
    const candidates = canvasNodeMedia(doc.nodes);
    return [...new Map(candidates.map(resource => [archiveResourceId(resource), resource])).values()];
}

export function referenceCollections(resource: ArchiveResource): string[] {
    if (!archiveResourceSchema.safeParse(resource).success) throw new StorageError("STORAGE_INVALID");
    if (resource.collection === "plugin-files") return ["projects", "works", "plugin:" + resource.owner];
    if (resource.collection === "media") return ["projects", "library", "videoRecords", "audioRecords"];
    return ["projects", "chats", "library", "imageRecords", "videoRecords"];
}

function visitCollectionResourceReferences(
    collection: string,
    key: string,
    value: unknown,
    resourceCollection: ArchiveResource["collection"],
    ownerFilter: string | undefined,
    emit: (resourceKey: string, reference: StorageReference) => void,
) {
    const matchesTarget = (ref: ArchiveResource) =>
        ref.collection === resourceCollection && (!ownerFilter || ("owner" in ref && ref.owner === ownerFilter));

    try {
        switch (collection) {
            case "projects": {
                const document = canvasDocumentSchema.parse(value);
                if (!key || key !== document.id) throw new StorageError("STORAGE_INVALID");
                const reference: StorageReference = { kind: "project", id: key, title: document.title };
                for (const ref of archiveResources({ kind: "canvas", document, threads: [] }).values()) {
                    if (matchesTarget(ref)) emit(ref.key, reference);
                }
                return;
            }
            case "works": {
                const work = pluginStandaloneWorkSchema.parse(value);
                if (key !== work.workId) throw new StorageError("STORAGE_INVALID");
                const reference: StorageReference = { kind: "work", id: key, owner: work.owner, title: work.title };
                for (const ref of archiveResources({ kind: "work", work }).values()) {
                    if (matchesTarget(ref)) emit(ref.key, reference);
                }
                return;
            }
            case "chats": {
                const thread = archiveThreadSchema.parse(value);
                if (key !== thread.id) throw new StorageError("STORAGE_INVALID");
                if (resourceCollection !== "images") return;
                const reference: StorageReference = { kind: "chat", id: key, projectId: thread.projectId, title: thread.title };
                for (const imageKey of chatImageKeys(thread)) emit(imageKey, reference);
                return;
            }
            case "library": {
                if (key !== "state") return;
                const { assets } = assetLibrarySchema.parse(value).state;
                if (new Set(assets.map((asset) => asset.id)).size !== assets.length) throw new StorageError("STORAGE_INVALID");
                for (const asset of assets) {
                    const matchedKeys = new Set<string>();
                    for (const ref of assetResources(asset)) {
                        if (matchesTarget(ref)) matchedKeys.add(ref.key);
                    }
                    const reference: StorageReference = { kind: "asset", id: asset.id, title: asset.title };
                    for (const resourceKey of matchedKeys) emit(resourceKey, reference);
                }
                return;
            }
            case "imageRecords":
            case "videoRecords":
            case "audioRecords": {
                const kind = collection === "imageRecords" ? "image" : collection === "videoRecords" ? "video" : "audio";
                const record = portableGenerationRecord(kind, value);
                if (key !== record.id) throw new StorageError("STORAGE_INVALID");
                const matchedKeys = new Set<string>();
                for (const ref of generationResources(kind, record)) {
                    if (matchesTarget(ref)) matchedKeys.add(ref.key);
                }
                const reference: StorageReference = { kind: `${kind}-record`, id: key };
                for (const resourceKey of matchedKeys) emit(resourceKey, reference);
                return;
            }
            default: {
                if (resourceCollection !== "plugin-files" || !ownerFilter || !key.startsWith(pluginSyncStoragePrefix)) return;
                const domain = key.slice(pluginSyncStoragePrefix.length);
                if (!domain.startsWith(ownerFilter + ":") || !extensionIdSchema.safeParse(domain).success) throw new StorageError("STORAGE_INVALID");
                const snapshot = pluginSyncSnapshotSchema.parse(value);
                for (const record of snapshot.records) {
                    const matchedKeys = new Set(record.files.map((file) => file.key));
                    const reference: StorageReference = { kind: "plugin-data", id: record.id, owner: ownerFilter, domain };
                    for (const fileKey of matchedKeys) emit(fileKey, reference);
                }
                return;
            }
        }
    } catch {
        throw new StorageError("STORAGE_INVALID");
    }
}

/** 只列出当前持久记录声明的引用。空列表不能证明文件可删，损坏的相关记录必须报告读取失败。 */
export function collectStorageReferences(resource: ArchiveResource, collection: string, key: string, value: unknown): StorageReference[] {
    if (!referenceCollections(resource).includes(collection) || value === null) return [];
    const references: StorageReference[] = [];
    const ownerFilter = resource.collection === "plugin-files" ? resource.owner : undefined;
    visitCollectionResourceReferences(collection, key, value, resource.collection, ownerFilter, (resourceKey, reference) => {
        if (resourceKey === resource.key) references.push(reference);
    });
    return references;
}

/** 一次扫描单条持久记录，把其中引用到的 images/media 资源按 key 聚合到映射表中。 */
export function collectResourceReferenceMap(
    collection: string,
    key: string,
    value: unknown,
    resourceCollection: "images" | "media",
    target: Map<string, StorageReference[]>,
): void {
    if (!referenceCollections({ collection: resourceCollection, key: "_" }).includes(collection) || value === null) return;
    visitCollectionResourceReferences(collection, key, value, resourceCollection, undefined, (resourceKey, reference) => {
        const list = target.get(resourceKey);
        if (list) list.push(reference);
        else target.set(resourceKey, [reference]);
    });
}

/** 深度收集 JSON 值中的所有字符串，用于判断素材原件是否仍被任何记录引用。 */
export function collectStringValues(value: unknown, into = new Set<string>()) {
    if (typeof value === "string") into.add(value);
    else if (value !== null && typeof value === "object") for (const item of Object.values(value)) collectStringValues(item, into);
    return into;
}
