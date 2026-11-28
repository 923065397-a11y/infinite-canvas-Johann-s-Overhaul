import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinCallScripts } from "@infinite-canvas/model-runtime/call-scripts/builtin";
import { buildModelApiUrl, resolveModelApiBaseUrl } from "@infinite-canvas/model-runtime/script";
import { defaultCallScriptId, guessCapability, resolveModelIcon } from "../src/lib/model-utils.ts";

test("版本后缀路径解析兼容火山方舟 /api/v3、/v3、/v4 与裸域名", () => {
    assert.equal(resolveModelApiBaseUrl("https://ark.cn-beijing.volces.com/api/v3"), "https://ark.cn-beijing.volces.com/api/v3");
    assert.equal(resolveModelApiBaseUrl("https://ark.cn-beijing.volces.com/api/v3///"), "https://ark.cn-beijing.volces.com/api/v3");
    assert.equal(resolveModelApiBaseUrl("https://ark.cn-beijing.volces.com"), "https://ark.cn-beijing.volces.com/api/v3");
    assert.equal(buildModelApiUrl("https://ark.cn-beijing.volces.com/api/v3", "/models"), "https://ark.cn-beijing.volces.com/api/v3/models");
    assert.equal(buildModelApiUrl("https://ark.cn-beijing.volces.com/api/v3", "/chat/completions"), "https://ark.cn-beijing.volces.com/api/v3/chat/completions");
    assert.equal(buildModelApiUrl("https://ark.cn-beijing.volces.com/api/v3", "/responses"), "https://ark.cn-beijing.volces.com/api/v3/responses");
    assert.equal(buildModelApiUrl("https://ark.cn-beijing.volces.com/api/v3", "/images/generations"), "https://ark.cn-beijing.volces.com/api/v3/images/generations");

    assert.equal(buildModelApiUrl("https://proxy.example/v3", "/models"), "https://proxy.example/v3/models");
    assert.equal(buildModelApiUrl("https://open.bigmodel.cn/api/paas/v4", "/chat/completions"), "https://open.bigmodel.cn/api/paas/v4/chat/completions");
    assert.equal(buildModelApiUrl("https://v3.example.com", "/models"), "https://v3.example.com/v1/models");
    assert.equal(buildModelApiUrl("https://api.openai.com", "/models"), "https://api.openai.com/v1/models");
    assert.equal(buildModelApiUrl("https://api.openai.com/v1/", "/models"), "https://api.openai.com/v1/models");

    assert.equal(resolveModelApiBaseUrl("https://generativelanguage.googleapis.com", "v1beta"), "https://generativelanguage.googleapis.com/v1beta");
    assert.equal(resolveModelApiBaseUrl("https://generativelanguage.googleapis.com/v1beta/", "v1beta"), "https://generativelanguage.googleapis.com/v1beta");
});

test("Seedream 与 Seedance 模型自动路由与图标识别", () => {
    assert.equal(guessCapability("doubao-seedream-5-0-260128"), "image");
    assert.equal(defaultCallScriptId("doubao-seedream-5-0-260128", "image"), "seedream-image");
    assert.equal(guessCapability("doubao-seedance-1-5-pro"), "video");
    assert.equal(defaultCallScriptId("doubao-seedance-1-5-pro", "video"), "seedance-video");
    assert.equal(resolveModelIcon("doubao-seedream-4-5"), "/icons/doubao.svg");
});

test("Seedream 与 Seedance 在火山方舟 /api/v3 与 /v3 地址下生成正确端点", async () => {
    const seedream = builtinCallScripts.find((item) => item.id === "seedream-image")!;
    const seedance = builtinCallScripts.find((item) => item.id === "seedance-video")!;
    const seedreamMain = new Function(seedream.source + "\nreturn main;")();
    const seedanceMain = new Function(seedance.source + "\nreturn main;")();

    const captured: { url: string; data?: unknown }[] = [];
    const makeUtils = (baseUrl: string) => ({
        http: {
            url: (path: string) => buildModelApiUrl(baseUrl, path),
            post: async (path: string, data: unknown) => {
                const url = buildModelApiUrl(baseUrl, path);
                captured.push({ url, data });
                return { data: [{ url: "https://cdn.example/out.png" }] };
            },
            get: async (path: string) => ({ url: buildModelApiUrl(baseUrl, path) }),
        },
        request: async (req: { url: string; data?: unknown }) => {
            captured.push({ url: req.url, data: req.data });
            return { id: "task-ark-1" };
        },
        toDataUrl: async () => "data:image/png;base64,AA==",
        toPublicUrl: async (source: string) => source,
    });

    await seedreamMain({
        capability: "image",
        model: "doubao-seedream-5-0-260128",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        apiKey: "ark-key",
        prompt: "测试",
        images: [],
        options: { size: "2048x2048", count: 1 },
        utils: makeUtils("https://ark.cn-beijing.volces.com/api/v3"),
    });
    assert.equal(captured[0].url, "https://ark.cn-beijing.volces.com/api/v3/images/generations");
    assert.equal((captured[0].data as { watermark?: boolean }).watermark, false);

    await seedanceMain({
        capability: "video",
        model: "doubao-seedance-1-0-pro",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3/",
        apiKey: "ark-key",
        prompt: "测试视频",
        images: [],
        videos: [],
        audios: [],
        options: { mode: "frames", seconds: "5", resolution: "720p", ratio: "16:9", generateAudio: true, watermark: false },
        utils: makeUtils("https://ark.cn-beijing.volces.com/api/v3/"),
    });
    assert.equal(captured[1].url, "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks");

    await seedanceMain({
        capability: "video",
        model: "doubao-seedance-1-0-pro",
        baseUrl: "https://proxy.example/v3",
        apiKey: "ark-key",
        prompt: "测试视频",
        images: [],
        videos: [],
        audios: [],
        options: { mode: "frames", seconds: "5", resolution: "720p", ratio: "16:9", generateAudio: true, watermark: false },
        utils: makeUtils("https://proxy.example/v3"),
    });
    assert.equal(captured[2].url, "https://proxy.example/v3/contents/generations/tasks");
});
