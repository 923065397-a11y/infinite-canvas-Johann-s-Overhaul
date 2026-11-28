import type { CallScript } from "@infinite-canvas/shared/models";
import { createCallScriptSource } from "./template.js";

export const seedreamScripts: CallScript[] = [
    {
        id: "seedream-image",
        name: "Seedream 协议生图",
        description: "POST {root}/images/generations\n豆包 Seedream / 火山方舟；JSON 多参考图直传，支持 2K/4K 与无水印。",
        logo: "/icons/doubao.svg",
        capability: "image",
        source: createCallScriptSource("image", String.raw`const { model, prompt, images, baseUrl, options, utils } = params;
const { size, resolution, count } = options;
function normalizeSize(value, presetResolution) {
    if (!value && presetResolution) {
        return presetResolution.toUpperCase();
    }
    if (!value || value === "auto") {
        return undefined;
    }
    const match = String(value).match(/^(\d+)x(\d+)$/i);
    if (!match) {
        return value;
    }
    let width = Number(match[1]);
    let height = Number(match[2]);
    const area = width * height;
    const minPixels = 921600;
    const maxPixels = 16777216;
    if (area < minPixels) {
        const scale = Math.sqrt(minPixels / area);
        width = Math.ceil((width * scale) / 16) * 16;
        height = Math.ceil((height * scale) / 16) * 16;
    } else if (area > maxPixels) {
        const scale = Math.sqrt(maxPixels / area);
        width = Math.max(256, Math.floor((width * scale) / 16) * 16);
        height = Math.max(256, Math.floor((height * scale) / 16) * 16);
    }
    return width + "x" + height;
}
async function resolveReference(source) {
    if (source.startsWith("asset:")) {
        try {
            return await utils.toPublicUrl(source);
        } catch (error) {
            if (!/SCRIPT_STORAGE_/.test(String(error?.message || ""))) {
                throw error;
            }
            return await utils.toDataUrl(source);
        }
    }
    if (source.startsWith("data:") || /^https?:/i.test(source)) {
        return source;
    }
    return await utils.toDataUrl(source);
}
const preparedImages = await Promise.all(images.slice(0, 10).map(resolveReference));
const normalizedSize = normalizeSize(size, resolution);
const requestUrl = utils.http.url("/images/generations");
const results = await Promise.all(
    Array.from({ length: count }, async () => {
        const body = {
            model,
            prompt,
            response_format: "b64_json",
        };
        if (/volces\.com|byteplus/i.test(requestUrl) || /volces\.com|byteplus/i.test(baseUrl)) {
            body.watermark = false;
        }
        if (normalizedSize) {
            body.size = normalizedSize;
        }
        if (preparedImages.length) {
            body.image = preparedImages;
        }
        const data = await utils.http.post("/images/generations", body);
        if (data.error || (data.code !== undefined && data.code !== 0)) {
            const detail = typeof data.error === "string" ? data.error : data.error?.message || data.message;
            throw new Error(detail ? "image request failed: " + detail : "image request failed");
        }
        return (data.data || []).flatMap((item) => {
            if (item?.b64_json) {
                const b64 = item.b64_json;
                const mime = b64.startsWith("/9j/")
                    ? "image/jpeg"
                    : b64.startsWith("UklGR")
                        ? "image/webp"
                        : "image/png";
                return ["data:" + mime + ";base64," + b64];
            }
            return item?.url ? [item.url] : [];
        });
    }),
);
return results.flat();`),
    },
];
