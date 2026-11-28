import axios from "axios";
import type { ModelListFormat } from "@infinite-canvas/shared/channels";
import { ModelExecutionError } from "@infinite-canvas/shared/model-http";
import { getModelErrorMessage } from "./execute.js";
import { buildModelApiUrl, resolveModelApiBaseUrl } from "./script.js";

export async function fetchChannelModels(baseUrl: string, apiKey: string, format: ModelListFormat, mapUrl: (url: string) => string, signal?: AbortSignal): Promise<string[]> {
    const endpoint = format === "gemini" ? `${resolveModelApiBaseUrl(baseUrl, "v1beta")}/models` : buildModelApiUrl(baseUrl, "/models");
    const url = mapUrl(endpoint);
    try {
        const response = await axios.get(url, {
            headers: format === "gemini" ? { "x-goog-api-key": apiKey, "Content-Type": "application/json" } : { Authorization: `Bearer ${apiKey}` },
            signal,
        });
        if (response.data.error) throw new axios.AxiosError("Model list failed", undefined, response.config, response.request, response);
        const names = format === "gemini" ? (response.data.models || []).map((item: { name?: string }) => item.name?.replace(/^models\//, "")) : (response.data.data || []).map((item: { id?: string }) => item.id);
        return names.filter((name: string | undefined): name is string => Boolean(name)).sort((a: string, b: string) => a.localeCompare(b));
    } catch (error) {
        signal?.throwIfAborted();
        if (axios.isCancel(error)) throw error;
        if (axios.isAxiosError(error)) {
            const status = error.response?.status;
            console.warn("[channels] model list request failed", { status, code: error.code, endpoint });
            if (status === 401 || status === 403 || error.response?.data?.error?.code === "invalid_api_key") throw new ModelExecutionError("MODEL_LIST_AUTH");
            if (status === 429) throw new ModelExecutionError("MODEL_LIST_LIMITED");
            if (!error.response) throw new ModelExecutionError(url !== endpoint ? "MODEL_PROXY" : "MODEL_LIST_CONNECTION");
            const detail = getModelErrorMessage(error.response.data);
            throw new ModelExecutionError("MODEL_LIST_FAILED", detail ? `无法获取模型列表（HTTP ${status}）：${detail}` : `无法获取模型列表（HTTP ${status}，地址：${endpoint}）`);
        }
        throw new ModelExecutionError("MODEL_LIST_FAILED");
    }
}
