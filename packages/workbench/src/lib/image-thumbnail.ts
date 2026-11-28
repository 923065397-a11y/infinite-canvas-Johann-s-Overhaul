export const CANVAS_IMAGE_PREVIEW_MAX_EDGE = 768;

export function getThumbnailDimensions(width: number, height: number, maxEdge = CANVAS_IMAGE_PREVIEW_MAX_EDGE) {
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function createImageThumbnail(blob: Blob, maxEdge = CANVAS_IMAGE_PREVIEW_MAX_EDGE) {
    const bitmap = await createImageBitmap(blob);
    const { width, height } = getThumbnailDimensions(bitmap.width, bitmap.height, maxEdge);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
        bitmap.close();
        return undefined;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return new Promise<Blob | undefined>((resolve) => canvas.toBlob((result) => resolve(result || undefined), "image/webp", 0.86));
}

const SEEDREAM_REF_MAX_EDGE = 1024;
const SEEDREAM_REF_MAX_BYTES = 180_000;
const SEEDREAM_REF_JPEG_QUALITY = 0.82;

export function isSeedreamModelCall(call?: { model?: string; scriptId?: string; script?: string }) {
    if (!call) return false;
    return /seedream/i.test(call.model ?? "") || /seedream/i.test(call.scriptId ?? "") || /compressInBrowser/i.test(call.script ?? "");
}

function imageHasTransparency(context: CanvasRenderingContext2D, width: number, height: number) {
    const { data } = context.getImageData(0, 0, width, height);
    for (let index = 3; index < data.length; index += 4) {
        if (data[index] < 255) return true;
    }
    return false;
}

/** Shrink/transcode oversized reference images (Seedream) without mutating stored originals or alpha masks. */
export async function compressReferenceImageBlob(
    blob: Blob,
    options?: { maxEdge?: number; maxBytes?: number; quality?: number; signal?: AbortSignal },
): Promise<Blob> {
    options?.signal?.throwIfAborted();
    if (typeof createImageBitmap !== "function" || typeof document === "undefined") return blob;
    const maxEdge = options?.maxEdge ?? SEEDREAM_REF_MAX_EDGE;
    const maxBytes = options?.maxBytes ?? SEEDREAM_REF_MAX_BYTES;
    const quality = options?.quality ?? SEEDREAM_REF_JPEG_QUALITY;
    const isStandard = blob.type === "image/jpeg" || blob.type === "image/png";
    let bitmap: ImageBitmap | undefined;
    try {
        bitmap = await createImageBitmap(blob);
        options?.signal?.throwIfAborted();
        const longEdge = Math.max(bitmap.width || 1, bitmap.height || 1);
        if (isStandard && blob.size <= maxBytes && longEdge <= maxEdge) return blob;
        const scale = Math.min(1, maxEdge / longEdge);
        const width = Math.max(1, Math.round((bitmap.width || 1) * scale));
        const height = Math.max(1, Math.round((bitmap.height || 1) * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return blob;
        context.drawImage(bitmap, 0, 0, width, height);
        bitmap.close();
        bitmap = undefined;
        const hasAlpha = blob.type !== "image/jpeg" && imageHasTransparency(context, width, height);
        if (!hasAlpha) {
            context.globalCompositeOperation = "destination-over";
            context.fillStyle = "#ffffff";
            context.fillRect(0, 0, width, height);
        }
        const mimeType = hasAlpha ? "image/png" : "image/jpeg";
        const compressed = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, hasAlpha ? undefined : quality));
        options?.signal?.throwIfAborted();
        if (!compressed || !compressed.size) return blob;
        if (isStandard && longEdge <= maxEdge && compressed.size >= blob.size) return blob;
        return compressed;
    } catch (error) {
        if (options?.signal?.aborted) throw error;
        return blob;
    } finally {
        bitmap?.close();
    }
}
